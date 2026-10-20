/*
 * Additional native bindings exposed as globalThis.hal.
 */

#pragma once

#include "jerryscript.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Registers the globalThis.hal object in the current realm. */
void js_hal_bindings_register(jerry_value_t global);

#ifdef __cplusplus
}
#endif
