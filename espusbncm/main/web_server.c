// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * HTTP server: static files from LittleFS and the /ws WebSocket bridge.
 *
 * Incoming /ws text frames go to the registered receiver (the JS runtime
 * inbox). Outgoing messages are queued by web_server_broadcast() and sent by
 * a dedicated task, so the JS task never waits on a socket.
 */

#include "web_server.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "device_settings.h"
#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "sdkconfig.h"

static const char *TAG = "web_server";

#define FILE_BUFFER_SIZE 4096         // on the heap (PSRAM), not the server task's stack
// The server task's stack: a file request runs the handler (path buffer)
// and LittleFS (deep calls) on it; ESP-IDF's default of 4 KB is too tight.
#define SERVER_STACK_SIZE 8192
#define MAX_BASE_PATH_LEN 16
// The IDE page loads about 30 files at once: use every socket lwIP allows
// (the server keeps 3 for itself), so a script is not closed mid-load to
// make room (lru_purge). sdkconfig.defaults raises CONFIG_LWIP_MAX_SOCKETS.
#define MAX_CLIENTS (CONFIG_LWIP_MAX_SOCKETS - 3)
#define NET_CORE 0
#define OUTBOX_LENGTH 32
#define OUTBOX_WAIT_MS 100
#define SENDER_STACK_SIZE 3072
#define SENDER_PRIORITY 4

typedef struct {
    size_t len;
    uint8_t data[];
} ws_message_t;

static httpd_handle_t s_server;
static web_server_ws_receiver_t s_on_message;
static QueueHandle_t s_outbox;
static char s_base_path[MAX_BASE_PATH_LEN];

static esp_err_t settings_get_handler(httpd_req_t *request)
{
    char response[256];
    int len = snprintf(response, sizeof(response),
                       "{\"ipAddress\":\"%s\",\"subnet\":\"%s\",\"gateway\":\"%s\","
                       "\"modbusRole\":\"%s\",\"modbusSlaveId\":\"%s\"}",
                       device_settings_get_ip_address(),
                       device_settings_get_subnet(),
                       device_settings_get_gateway(),
                       device_settings_get_modbus_role(),
                       device_settings_get_modbus_slave_id_string());
    if (len < 0 || (size_t)len >= sizeof(response)) {
        return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Response too large");
    }

    httpd_resp_set_type(request, "application/json");
    return httpd_resp_send(request, response, len);
}

static const char *get_content_type(const char *path)
{
    const char *extension = strrchr(path, '.');
    if (extension != NULL && strcmp(extension, ".html") == 0) {
        return "text/html";
    }
    if (extension != NULL && strcmp(extension, ".css") == 0) {
        return "text/css";
    }
    if (extension != NULL && strcmp(extension, ".js") == 0) {
        return "application/javascript";
    }
    if (extension != NULL && strcmp(extension, ".png") == 0) {
        return "image/png";
    }
    if (extension != NULL && (strcmp(extension, ".jpg") == 0 || strcmp(extension, ".jpeg") == 0)) {
        return "image/jpeg";
    }
    return "application/octet-stream";
}

static esp_err_t static_file_get_handler(httpd_req_t *request)
{
    if (strstr(request->uri, "..") != NULL) {
        return httpd_resp_send_err(request, HTTPD_400_BAD_REQUEST, "Invalid path");
    }

    size_t uri_len = strcspn(request->uri, "?#");
    // Directory URLs ("/", "/ide/") serve the index.html inside them.
    const char *index = uri_len > 0 && request->uri[uri_len - 1] == '/' ? "index.html" : "";
    char path[CONFIG_HTTPD_MAX_URI_LEN + MAX_BASE_PATH_LEN + sizeof("index.html")];
    int path_len = snprintf(path, sizeof(path), "%s%.*s%s", s_base_path, (int)uri_len, request->uri, index);
    if (path_len < 0 || (size_t)path_len >= sizeof(path)) {
        return httpd_resp_send_err(request, HTTPD_414_URI_TOO_LONG, "Path is too long");
    }

    FILE *file = fopen(path, "rb");
    if (file == NULL) {
        return httpd_resp_send_err(request, HTTPD_404_NOT_FOUND, "File not found");
    }

    char *buffer = heap_caps_malloc_prefer(FILE_BUFFER_SIZE, 2, MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    if (buffer == NULL) {
        fclose(file);
        return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Out of memory");
    }
    httpd_resp_set_type(request, get_content_type(path));
    size_t bytes_read;
    esp_err_t ret = ESP_OK;
    while ((bytes_read = fread(buffer, 1, FILE_BUFFER_SIZE, file)) > 0) {
        ret = httpd_resp_send_chunk(request, buffer, bytes_read);
        if (ret != ESP_OK) {
            break;
        }
    }
    if (ferror(file)) {
        ret = ESP_FAIL;
    }
    fclose(file);
    free(buffer);

    if (ret == ESP_OK) {
        ret = httpd_resp_send_chunk(request, NULL, 0);
    }
    return ret;
}

// Errors use the protocol's command-error form so the IDE logs them without
// changing its run state.
static void ws_reply_error(httpd_req_t *request, const char *message)
{
    char text[128];
    int len = snprintf(text, sizeof(text), "{\"evt\":\"error\",\"cmd\":\"device\",\"msg\":\"%s\"}", message);
    httpd_ws_frame_t frame = {
        .final = true,
        .type = HTTPD_WS_TYPE_TEXT,
        .payload = (uint8_t *)text,
        .len = (size_t)len,
    };
    httpd_ws_send_frame(request, &frame);
}

static esp_err_t ws_handler(httpd_req_t *request)
{
    if (request->method == HTTP_GET) {
        ESP_LOGI(TAG, "WebSocket client connected (fd=%d)", httpd_req_to_sockfd(request));
        return ESP_OK;
    }

    httpd_ws_frame_t frame = { 0 };
    ESP_RETURN_ON_ERROR(httpd_ws_recv_frame(request, &frame, 0), TAG, "Failed to read WebSocket frame length");

    if (frame.type != HTTPD_WS_TYPE_TEXT) {
        return ESP_OK;
    }
    if (frame.len > CONFIG_ST_WS_MAX_FRAME_LEN) {
        ESP_LOGW(TAG, "WebSocket frame too large: %u bytes", (unsigned)frame.len);
        ws_reply_error(request, "Message too large");
        return ESP_ERR_INVALID_SIZE;
    }

    char *payload = heap_caps_malloc_prefer(frame.len + 1, 2, MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    if (payload == NULL) {
        ws_reply_error(request, "Device out of memory");
        return ESP_ERR_NO_MEM;
    }
    frame.payload = (uint8_t *)payload;
    esp_err_t ret = frame.len > 0 ? httpd_ws_recv_frame(request, &frame, frame.len) : ESP_OK;
    if (ret != ESP_OK) {
        free(payload);
        ESP_LOGE(TAG, "Failed to read WebSocket payload: %s", esp_err_to_name(ret));
        return ret;
    }
    payload[frame.len] = '\0';

    ret = s_on_message != NULL ? s_on_message(payload, frame.len) : ESP_ERR_INVALID_STATE;
    free(payload);
    if (ret == ESP_ERR_NO_MEM) {
        ws_reply_error(request, "Device out of memory, command dropped");
    } else if (ret != ESP_OK) {
        ws_reply_error(request, "Runtime busy, command dropped");
    }
    return ESP_OK;
}

static void ws_sender_task(void *arg)
{
    (void)arg;
    for (;;) {
        ws_message_t *message;
        if (xQueueReceive(s_outbox, &message, portMAX_DELAY) != pdTRUE) {
            continue;
        }

        int fds[MAX_CLIENTS];
        size_t count = MAX_CLIENTS;
        if (httpd_get_client_list(s_server, &count, fds) == ESP_OK) {
            httpd_ws_frame_t frame = {
                .final = true,
                .type = HTTPD_WS_TYPE_TEXT,
                .payload = message->data,
                .len = message->len,
            };
            for (size_t i = 0; i < count; i++) {
                if (httpd_ws_get_fd_info(s_server, fds[i]) == HTTPD_WS_CLIENT_WEBSOCKET) {
                    esp_err_t ret = httpd_ws_send_data(s_server, fds[i], &frame);
                    if (ret != ESP_OK) {
                        ESP_LOGD(TAG, "Send to fd=%d failed: %s", fds[i], esp_err_to_name(ret));
                    }
                }
            }
        }
        free(message);
    }
}

void web_server_broadcast(const char *data, size_t len)
{
    if (s_outbox == NULL) {
        return;
    }
    ws_message_t *message = heap_caps_malloc_prefer(sizeof(ws_message_t) + len, 2,
                                                    MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    if (message == NULL) {
        ESP_LOGW(TAG, "Out of memory, dropped a %u byte message", (unsigned)len);
        return;
    }
    message->len = len;
    memcpy(message->data, data, len);
    if (xQueueSend(s_outbox, &message, pdMS_TO_TICKS(OUTBOX_WAIT_MS)) != pdTRUE) {
        ESP_LOGW(TAG, "Send queue full, dropped a %u byte message", (unsigned)len);
        free(message);
    }
}

esp_err_t web_server_start(const char *base_path, web_server_ws_receiver_t on_message)
{
    ESP_RETURN_ON_FALSE(strlen(base_path) < sizeof(s_base_path), ESP_ERR_INVALID_ARG, TAG, "Base path too long");
    strcpy(s_base_path, base_path);
    s_on_message = on_message;

    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.uri_match_fn = httpd_uri_match_wildcard;
    config.core_id = NET_CORE;
    config.stack_size = SERVER_STACK_SIZE;
    config.max_open_sockets = MAX_CLIENTS;
    config.lru_purge_enable = true;
    ESP_RETURN_ON_ERROR(httpd_start(&s_server, &config), TAG, "Failed to start HTTP server");

    // Must be registered before the "/*" wildcard, which would otherwise match "/ws".
    const httpd_uri_t websocket = {
        .uri = "/ws",
        .method = HTTP_GET,
        .handler = ws_handler,
        .is_websocket = true,
    };
    ESP_RETURN_ON_ERROR(httpd_register_uri_handler(s_server, &websocket), TAG, "Failed to register WebSocket handler");

    const httpd_uri_t settings = {
        .uri = "/api/settings",
        .method = HTTP_GET,
        .handler = settings_get_handler,
    };
    ESP_RETURN_ON_ERROR(httpd_register_uri_handler(s_server, &settings), TAG, "Failed to register settings handler");

    const httpd_uri_t static_files = {
        .uri = "/*",
        .method = HTTP_GET,
        .handler = static_file_get_handler,
    };
    ESP_RETURN_ON_ERROR(httpd_register_uri_handler(s_server, &static_files), TAG, "Failed to register file handler");

    s_outbox = xQueueCreate(OUTBOX_LENGTH, sizeof(ws_message_t *));
    ESP_RETURN_ON_FALSE(s_outbox != NULL, ESP_ERR_NO_MEM, TAG, "Failed to create send queue");
    if (xTaskCreatePinnedToCore(ws_sender_task, "ws_send", SENDER_STACK_SIZE, NULL, SENDER_PRIORITY,
                                NULL, NET_CORE) != pdPASS) {
        QueueHandle_t outbox = s_outbox;
        s_outbox = NULL;
        vQueueDelete(outbox);
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}
