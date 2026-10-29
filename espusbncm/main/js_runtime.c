// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * JavaScript runtime task (core 1).
 *
 * Owns the JerryScript context: loads the ST engine bundle (global STEngine),
 * the SDK bundle next to it (cq-sdk.js: the SDK's function blocks) and the
 * embedded host.js, then loops:
 *   - incoming IDE commands from the inbox queue -> host.handle(text)
 *   - host.tick() drives the scan cycle in instruction-budget slices
 * Outgoing protocol events leave through net.send() -> config.send.
 */

#include "js_runtime.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#include "jerry_port_esp.h"
#include "jerryscript-port.h"
#include "jerryscript.h"
#include "js_bindings.h"

static const char *TAG = "js_runtime";

#define JS_CORE 1
#define JS_PRIORITY 4
#define INBOX_LENGTH 16
// Long JavaScript work (a scan cycle, bundle load, compiling a large program)
// still yields this often so the idle task on core 1 (task watchdog) runs.
#define BUSY_YIELD_MS 20
// The VM calls the halt handler every this many backward jumps.
#define HALT_CHECK_INTERVAL 1000
#define ERROR_TEXT_LEN 200

extern const char host_js_start[] asm("_binary_host_js_start");

typedef struct {
    size_t len;
    char data[];
} js_message_t;

// Values returned by host.tick() (see js/host.js).
typedef enum {
    HOST_IDLE = 0,
    HOST_WAITING = 1,
    HOST_BUSY = 2,
} host_mode_t;

static QueueHandle_t s_inbox;
static js_runtime_config_t s_config;
static jerry_value_t s_handle_fn;
static jerry_value_t s_tick_fn;
static TickType_t s_last_yield;

static void yield_if_due(void)
{
    if (xTaskGetTickCount() - s_last_yield >= pdMS_TO_TICKS(BUSY_YIELD_MS)) {
        vTaskDelay(1);
        s_last_yield = xTaskGetTickCount();
    }
}

static jerry_value_t halt_check(void *user_p)
{
    (void)user_p;
    yield_if_due();
    return jerry_undefined();
}

static void engine_init(void)
{
    jerry_init(JERRY_INIT_EMPTY);
    jerry_halt_handler(HALT_CHECK_INTERVAL, halt_check, NULL);
    s_last_yield = xTaskGetTickCount();
}

static void send_out(const char *data, size_t len)
{
#if CONFIG_ST_RUNTIME_SELFTEST
    ESP_LOGI(TAG, "-> %.*s%s", (int)(len > 240 ? 240 : len), data, len > 240 ? " ..." : "");
#endif
    if (s_config.send != NULL) {
        s_config.send(data, len);
    }
}

static void send_device_error(const char *message)
{
    char text[ERROR_TEXT_LEN];
    int len = snprintf(text, sizeof(text), "{\"evt\":\"error\",\"cmd\":\"device\",\"msg\":\"%s\"}", message);
    send_out(text, (size_t)len);
}

static void log_exception(const char *where, jerry_value_t exception)
{
    jerry_value_t error = jerry_exception_value(exception, false);
    jerry_value_t text = jerry_value_to_string(error);
    char message[ERROR_TEXT_LEN] = "(no message)";
    if (jerry_value_is_string(text)) {
        jerry_size_t len = jerry_string_to_buffer(text, JERRY_ENCODING_UTF8, (jerry_char_t *)message,
                                                  sizeof(message) - 1);
        message[len] = '\0';
    }
    ESP_LOGE(TAG, "%s: %s", where, message);
    jerry_value_free(text);
    jerry_value_free(error);
}

static void log_heap(const char *when)
{
    jerry_heap_stats_t stats = { 0 };
    if (jerry_heap_stats(&stats)) {
        ESP_LOGI(TAG, "JS heap %s: %u of %u bytes used, peak %u", when, (unsigned)stats.allocated_bytes,
                 (unsigned)stats.size, (unsigned)stats.peak_allocated_bytes);
    }
}

static bool run_script(const char *name, const jerry_char_t *source, size_t size)
{
    jerry_parse_options_t options = {
        .options = JERRY_PARSE_HAS_SOURCE_NAME,
        .source_name = jerry_string_sz(name),
    };
    jerry_value_t result = jerry_parse(source, size, &options);
    jerry_value_free(options.source_name);
    if (!jerry_value_is_exception(result)) {
        jerry_value_t script = result;
        result = jerry_run(script);
        jerry_value_free(script);
    }

    bool ok = !jerry_value_is_exception(result);
    if (!ok) {
        log_exception(name, result);
    }
    jerry_value_free(result);
    return ok;
}

static bool run_file(const char *path)
{
    jerry_size_t size = 0;
    jerry_char_t *source = jerry_port_source_read(path, &size);
    if (source == NULL) {
        ESP_LOGE(TAG, "Cannot read %s", path);
        return false;
    }

    const char *name = strrchr(path, '/');
    int64_t start = esp_timer_get_time();
    bool ok = run_script(name != NULL ? name + 1 : path, source, size);
    jerry_port_source_free(source);
    ESP_LOGI(TAG, "%s (%u bytes) %s in %lld ms", path, (unsigned)size, ok ? "ran" : "failed",
             (long long)((esp_timer_get_time() - start) / 1000));
    return ok;
}

// cq-sdk.js sits next to the engine bundle (both are staged to /ide/). It
// registers the SDK's function blocks (sdk/js/fb) with the engine. Missing
// file: the engine still runs, without those blocks.
#define SDK_BUNDLE_NAME "cq-sdk.js"

static bool run_sdk_bundle(const char *bundle_path)
{
    char path[160];
    const char *slash = strrchr(bundle_path, '/');
    size_t dir = slash != NULL ? (size_t)(slash - bundle_path) + 1 : 0;
    if (dir + sizeof(SDK_BUNDLE_NAME) > sizeof(path)) {
        ESP_LOGE(TAG, "Bundle path too long for %s", SDK_BUNDLE_NAME);
        return false;
    }
    memcpy(path, bundle_path, dir);
    memcpy(path + dir, SDK_BUNDLE_NAME, sizeof(SDK_BUNDLE_NAME));
    if (!run_file(path)) {
        ESP_LOGW(TAG, "%s not loaded: SDK function blocks unavailable", path);
        return false;
    }
    return true;
}

static jerry_value_t host_function(jerry_value_t host, const char *name)
{
    jerry_value_t function = jerry_object_get_sz(host, name);
    if (!jerry_value_is_function(function)) {
        ESP_LOGE(TAG, "host.%s is not a function", name);
        jerry_value_free(function);
        return jerry_undefined();
    }
    return function;
}

static bool engine_start(void)
{
    bool in_psram = false;
    if (jerry_port_esp_alloc_context(&in_psram) != ESP_OK) {
        return false;
    }
    engine_init();
    ESP_LOGI(TAG, "JerryScript heap: %u KB in %s", (unsigned)(jerry_port_esp_heap_size() / 1024),
             in_psram ? "PSRAM" : "internal RAM");
    js_bindings_register(send_out);

    if (!run_file(s_config.bundle_path)) {
        jerry_cleanup();
        return false;
    }
    run_sdk_bundle(s_config.bundle_path);
    if (!run_script("host.js", (const jerry_char_t *)host_js_start, strlen(host_js_start))) {
        jerry_cleanup();
        return false;
    }

    jerry_value_t global = jerry_current_realm();
    jerry_value_t host = jerry_object_get_sz(global, "host");
    s_handle_fn = host_function(host, "handle");
    s_tick_fn = host_function(host, "tick");
    jerry_value_free(host);
    jerry_value_free(global);
    if (!jerry_value_is_function(s_handle_fn) || !jerry_value_is_function(s_tick_fn)) {
        jerry_value_free(s_handle_fn);
        jerry_value_free(s_tick_fn);
        jerry_cleanup();
        return false;
    }

    jerry_heap_gc(JERRY_GC_PRESSURE_HIGH);
    log_heap("after start");
    return true;
}

static void deliver(const js_message_t *message)
{
    if (!jerry_validate_string((const jerry_char_t *)message->data, (jerry_size_t)message->len,
                               JERRY_ENCODING_UTF8)) {
        send_device_error("Message is not valid UTF-8");
        return;
    }
    jerry_value_t text = jerry_string((const jerry_char_t *)message->data, (jerry_size_t)message->len,
                                      JERRY_ENCODING_UTF8);
    jerry_value_t this_value = jerry_undefined();
    jerry_value_t result = jerry_call(s_handle_fn, this_value, &text, 1);
    if (jerry_value_is_exception(result)) {
        log_exception("host.handle", result);
    }
    jerry_value_free(result);
    jerry_value_free(this_value);
    jerry_value_free(text);
}

static host_mode_t tick(void)
{
    jerry_value_t this_value = jerry_undefined();
    jerry_value_t result = jerry_call(s_tick_fn, this_value, NULL, 0);
    host_mode_t mode = HOST_IDLE;
    if (jerry_value_is_exception(result)) {
        log_exception("host.tick", result);
    } else if (jerry_value_is_number(result)) {
        mode = (host_mode_t)(int)jerry_value_as_number(result);
    }
    jerry_value_free(result);
    jerry_value_free(this_value);
    return mode;
}

#if CONFIG_ST_RUNTIME_SELFTEST

#define SELFTEST_DIR "/littlefs/selftest/"
#define SELFTEST_RUN_MS 1000

// Engine test suites (jsengine/st-engine/dist/*.bundle.js), each in a fresh engine.
static void run_test_bundles(void)
{
    static const char *const bundles[] = { "smoke.bundle.js", "common.bundle.js", "image.bundle.js" };
    const int count = sizeof(bundles) / sizeof(bundles[0]);
    int passed = 0;
    for (int i = 0; i < count; i++) {
        char path[64];
        snprintf(path, sizeof(path), SELFTEST_DIR "%s", bundles[i]);
        if (jerry_port_esp_alloc_context(NULL) != ESP_OK) {
            break;
        }
        engine_init();
        js_bindings_register(NULL);
        bool ok = run_file(path);
        log_heap(bundles[i]);
        jerry_cleanup();
        ESP_LOGI(TAG, "Self-test %s: %s", bundles[i], ok ? "PASS" : "FAIL");
        passed += ok ? 1 : 0;
    }
    ESP_LOGI(TAG, "Self-test: %d of %d bundles passed", passed, count);
}

// Protocol round trip through the inbox: compile, run ~1 s, read variables, stop.
static const char *const k_start_commands[] = {
    "{\"cmd\":\"load\",\"src\":\"PROGRAM Main\\nVAR n : INT; t : TON; q : BOOL; END_VAR\\n"
    "n := n + 1;\\nt(IN := TRUE, PT := T#300ms);\\nq := t.Q;\\nEND_PROGRAM\\n\"}",
    "{\"cmd\":\"run\"}",
};
static const char *const k_finish_commands[] = {
    "{\"cmd\":\"vars\"}",
    "{\"cmd\":\"stop\"}",
    "{\"cmd\":\"bogus\"}",
};
static int64_t s_selftest_finish_at;

static void post_all(const char *const *commands, size_t count)
{
    for (size_t i = 0; i < count; i++) {
        js_runtime_post(commands[i], strlen(commands[i]));
    }
}

static void selftest_protocol_begin(void)
{
    post_all(k_start_commands, sizeof(k_start_commands) / sizeof(k_start_commands[0]));
    s_selftest_finish_at = esp_timer_get_time() + SELFTEST_RUN_MS * 1000LL;
}

static TickType_t selftest_protocol_poll(TickType_t wait)
{
    if (s_selftest_finish_at == 0) {
        return wait;
    }
    if (esp_timer_get_time() >= s_selftest_finish_at) {
        s_selftest_finish_at = 0;
        post_all(k_finish_commands, sizeof(k_finish_commands) / sizeof(k_finish_commands[0]));
        return 0;
    }
    return wait > pdMS_TO_TICKS(10) ? pdMS_TO_TICKS(10) : wait;
}

#endif /* CONFIG_ST_RUNTIME_SELFTEST */

static void js_task(void *arg)
{
    (void)arg;
#if CONFIG_ST_RUNTIME_SELFTEST
    run_test_bundles();
#endif

    bool ready = engine_start();
    if (ready) {
        ESP_LOGI(TAG, "ST runtime ready on core %d", xPortGetCoreID());
    } else {
        ESP_LOGE(TAG, "ST runtime not available; IDE commands will be answered with an error");
    }
#if CONFIG_ST_RUNTIME_SELFTEST
    if (ready) {
        selftest_protocol_begin();
    }
#endif

    host_mode_t mode = HOST_IDLE;
    for (;;) {
        TickType_t wait = mode == HOST_BUSY ? 0 : mode == HOST_WAITING ? 1 : portMAX_DELAY;
#if CONFIG_ST_RUNTIME_SELFTEST
        wait = selftest_protocol_poll(wait);
#endif
        js_message_t *message;
        while (xQueueReceive(s_inbox, &message, wait) == pdTRUE) {
            if (ready) {
                deliver(message);
            } else {
                send_device_error("ST runtime not available, see the device log");
            }
            free(message);
            wait = 0;
        }
        if (!ready) {
            continue;
        }

        mode = tick();
        if (mode == HOST_BUSY) {
            yield_if_due();
        } else {
            s_last_yield = xTaskGetTickCount();
        }
    }
}

esp_err_t js_runtime_post(const char *data, size_t len)
{
    if (s_inbox == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    js_message_t *message = heap_caps_malloc_prefer(sizeof(js_message_t) + len + 1, 2,
                                                    MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    if (message == NULL) {
        return ESP_ERR_NO_MEM;
    }
    message->len = len;
    memcpy(message->data, data, len);
    message->data[len] = '\0';
    if (xQueueSend(s_inbox, &message, 0) != pdTRUE) {
        free(message);
        return ESP_ERR_TIMEOUT;
    }
    return ESP_OK;
}

esp_err_t js_runtime_start(const js_runtime_config_t *config)
{
    ESP_RETURN_ON_FALSE(config != NULL && config->bundle_path != NULL, ESP_ERR_INVALID_ARG, TAG, "Invalid config");
    ESP_RETURN_ON_FALSE(s_inbox == NULL, ESP_ERR_INVALID_STATE, TAG, "Already started");
    s_config = *config;

    s_inbox = xQueueCreate(INBOX_LENGTH, sizeof(js_message_t *));
    ESP_RETURN_ON_FALSE(s_inbox != NULL, ESP_ERR_NO_MEM, TAG, "Failed to create inbox");
    if (xTaskCreatePinnedToCore(js_task, "js_runtime", CONFIG_ST_JS_TASK_STACK_SIZE, NULL, JS_PRIORITY,
                                NULL, JS_CORE) != pdPASS) {
        QueueHandle_t inbox = s_inbox;
        s_inbox = NULL;
        vQueueDelete(inbox);
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}
