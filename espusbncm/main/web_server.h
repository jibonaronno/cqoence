/*
 * HTTP server: static files from LittleFS and the /ws WebSocket that carries
 * the JSON debug protocol between the Web IDE and the ST runtime.
 */

#pragma once

#include <stddef.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Receives one complete text message from a WebSocket client. Called on the
 * HTTP server task; the data is only valid during the call.
 * Return ESP_OK if accepted; any error is reported back to the sender.
 */
typedef esp_err_t (*web_server_ws_receiver_t)(const char *data, size_t len);

/**
 * Start the HTTP server on core 0.
 *
 * @param base_path   directory served at "/" (e.g. "/littlefs")
 * @param on_message  receiver for /ws text messages (may be NULL)
 */
esp_err_t web_server_start(const char *base_path, web_server_ws_receiver_t on_message);

/**
 * Queue a text message for every connected /ws client. Safe to call from any
 * task; blocks briefly when the send queue is full and drops the message if
 * it stays full. Messages are dropped while the server is not running.
 */
void web_server_broadcast(const char *data, size_t len);

#ifdef __cplusplus
}
#endif
