/*
 * ESP-IDF port of the JerryScript engine (jerryscript-port.h).
 *
 * The engine is built with JERRY_EXTERNAL_CONTEXT: its context and heap are
 * one block reserved by jerry_port_esp_alloc_context() before jerry_init()
 * and released by jerry_cleanup().
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Reserve the engine context and a heap of CONFIG_JERRYSCRIPT_HEAP_SIZE_KB,
 * in PSRAM when available, otherwise in internal RAM. Call before every
 * jerry_init(); jerry_cleanup() frees the block.
 *
 * @param[out] in_psram  optional, set to true if the block is in PSRAM
 * @return ESP_OK, or ESP_ERR_NO_MEM (the engine must not be initialised)
 */
esp_err_t jerry_port_esp_alloc_context(bool *in_psram);

/** Heap size in bytes that the engine will use (valid after a successful alloc). */
size_t jerry_port_esp_heap_size(void);

#ifdef __cplusplus
}
#endif
