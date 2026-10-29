// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * Native functions exposed to JavaScript (see js_bindings.h).
 */

#include "js_bindings.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "jerryscript.h"
#include "js_hal_bindings.h"

static js_bindings_send_fn s_send;

// CESU-8 -> UTF-8 in place (the output is never longer): only characters
// outside the BMP differ, written by CESU-8 as two 3-byte surrogates.
static size_t cesu8_to_utf8(unsigned char *s, size_t n)
{
    size_t out = 0;
    for (size_t i = 0; i < n;) {
        if (i + 5 < n && s[i] == 0xED && (s[i + 1] & 0xF0) == 0xA0 && s[i + 3] == 0xED && (s[i + 4] & 0xF0) == 0xB0) {
            uint32_t hi = 0xD000u | ((uint32_t)(s[i + 1] & 0x3F) << 6) | (s[i + 2] & 0x3F);
            uint32_t lo = 0xD000u | ((uint32_t)(s[i + 4] & 0x3F) << 6) | (s[i + 5] & 0x3F);
            uint32_t cp = 0x10000u + ((hi - 0xD800u) << 10) + (lo - 0xDC00u);
            s[out++] = (unsigned char)(0xF0 | (cp >> 18));
            s[out++] = (unsigned char)(0x80 | ((cp >> 12) & 0x3F));
            s[out++] = (unsigned char)(0x80 | ((cp >> 6) & 0x3F));
            s[out++] = (unsigned char)(0x80 | (cp & 0x3F));
            i += 6;
        } else {
            s[out++] = s[i++];
        }
    }
    return out;
}

// Copies a string value to a new UTF-8 buffer (PSRAM preferred). Caller frees.
// Copied as CESU-8 and converted here: JerryScript 3.0.0's own UTF-8 copy
// returns its size cast to one byte, so a non-ASCII string over 255 bytes
// (an event with a non-English comment, a file) came out cut to size % 256.
static char *string_to_utf8(jerry_value_t value, jerry_size_t *out_size)
{
    jerry_size_t size = jerry_string_size(value, JERRY_ENCODING_CESU8);
    char *buffer = heap_caps_malloc_prefer(size + 1, 2, MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    if (buffer != NULL) {
        size = jerry_string_to_buffer(value, JERRY_ENCODING_CESU8, (jerry_char_t *)buffer, size);
        size = (jerry_size_t)cesu8_to_utf8((unsigned char *)buffer, size);
        buffer[size] = '\0';
        *out_size = size;
    }
    return buffer;
}

static jerry_value_t print_handler(const jerry_call_info_t *call_info, const jerry_value_t args[],
                                   const jerry_length_t args_count)
{
    (void)call_info;
    for (jerry_length_t i = 0; i < args_count; i++) {
        jerry_value_t text = jerry_value_to_string(args[i]);
        if (jerry_value_is_exception(text)) {
            return text;
        }
        jerry_size_t size = 0;
        char *buffer = string_to_utf8(text, &size);
        jerry_value_free(text);
        if (buffer == NULL) {
            return jerry_throw_sz(JERRY_ERROR_RANGE, "Out of memory");
        }
        if (i > 0) {
            fputc(' ', stdout);
        }
        fwrite(buffer, 1, size, stdout);
        free(buffer);
    }
    fputc('\n', stdout);
    return jerry_undefined();
}

static jerry_value_t millis_handler(const jerry_call_info_t *call_info, const jerry_value_t args[],
                                    const jerry_length_t args_count)
{
    (void)call_info;
    (void)args;
    (void)args_count;
    return jerry_number((double)esp_timer_get_time() / 1000.0);
}

static jerry_value_t send_handler(const jerry_call_info_t *call_info, const jerry_value_t args[],
                                  const jerry_length_t args_count)
{
    (void)call_info;
    if (args_count < 1 || !jerry_value_is_string(args[0])) {
        return jerry_throw_sz(JERRY_ERROR_TYPE, "net.send expects a string");
    }
    jerry_size_t size = 0;
    char *buffer = string_to_utf8(args[0], &size);
    if (buffer == NULL) {
        return jerry_throw_sz(JERRY_ERROR_RANGE, "Out of memory");
    }
    if (s_send != NULL) {
        s_send(buffer, size);
    }
    free(buffer);
    return jerry_undefined();
}

static void set_property(jerry_value_t object, const char *name, jerry_value_t value)
{
    jerry_value_free(jerry_object_set_sz(object, name, value));
    jerry_value_free(value);
}

void js_bindings_register(js_bindings_send_fn send)
{
    s_send = send;
    jerry_value_t global = jerry_current_realm();

    set_property(global, "print", jerry_function_external(print_handler));

    jerry_value_t sys = jerry_object();
    set_property(sys, "millis", jerry_function_external(millis_handler));
    set_property(global, "sys", sys);

    jerry_value_t net = jerry_object();
    set_property(net, "send", jerry_function_external(send_handler));
    set_property(global, "net", net);

    js_hal_bindings_register(global);

    jerry_value_free(global);
}
