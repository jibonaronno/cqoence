/*
 * Native functions exposed to JavaScript. This is the only C <-> JS surface
 * the engine bundle and host.js rely on:
 *
 *   print(...values)   write values to the console (same as the jerry CLI)
 *   sys.millis()       monotonic time in milliseconds (fractional)
 *   net.send(text)     send one protocol message to the connected IDE(s)
 *   hal.chipId()       returns { ok, err, chipId } from device eFuse MAC
 */

#pragma once

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Delivers one outgoing UTF-8 message; the data is only valid during the call. */
typedef void (*js_bindings_send_fn)(const char *data, size_t len);

/** Register the natives in the current realm. Call after jerry_init(). */
void js_bindings_register(js_bindings_send_fn send);

#ifdef __cplusplus
}
#endif
