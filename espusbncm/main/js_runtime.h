/*
 * JavaScript runtime: a FreeRTOS task on core 1 that owns the JerryScript
 * engine, runs the ST engine bundle and exchanges protocol messages with the
 * network side through queues.
 */

#pragma once

#include <stddef.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Delivers one outgoing message (UTF-8 JSON); the data is only valid during the call. */
typedef void (*js_runtime_send_fn)(const char *data, size_t len);

typedef struct {
    const char *bundle_path;   /*!< engine bundle on a mounted filesystem (must stay valid) */
    js_runtime_send_fn send;   /*!< outgoing messages (events) to the IDE */
} js_runtime_config_t;

/** Create the inbox and start the runtime task. The engine loads asynchronously. */
esp_err_t js_runtime_start(const js_runtime_config_t *config);

/**
 * Queue one incoming message (a JSON command) for the runtime. Copies the
 * data; safe to call from any task.
 *
 * @return ESP_OK, ESP_ERR_NO_MEM, ESP_ERR_TIMEOUT (inbox full) or
 *         ESP_ERR_INVALID_STATE (runtime not started)
 */
esp_err_t js_runtime_post(const char *data, size_t len);

#ifdef __cplusplus
}
#endif
