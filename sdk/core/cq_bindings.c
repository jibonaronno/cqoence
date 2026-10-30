// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The global `cq` object (ABI 1), built from cq_port.h for every target, and
 * print(). sdk/js/platform.js is the only JavaScript that uses it:
 *
 *   cq.abi, cq.caps         CQ_PORT_ABI, cq_port_caps()
 *   cq.millis()             cq_port_millis()
 *   cq.send(text)           cq_port_transport_send()
 *   cq.info()               cq_port_info() as an object
 *   cq.board                the board table's JSON (its IDE profile), parsed
 *   cq.io.scanIn(bytes)     cq_io_scan_in() on the %I Uint8Array
 *   cq.io.scanOut(bytes)    cq_io_scan_out() from the %Q Uint8Array
 *   cq.io.safe()            cq_io_safe()
 *   cq.fs.*                 the storage adapter of platform/STORAGE.md (CQ_CAP_FS)
 *   cq.periph.*             peripherals for the SDK's function blocks (cq_periph.c)
 *   cq.netcfg.load / save   the NVRAM copy of the network settings (cq_netcfg.c)
 *   cq.restart()            cq_port_restart(), outputs safe first (CQ_CAP_RESTART)
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "jerryscript.h"

static cq_port_info_t s_info;

static void set(jerry_value_t object, const char *name, jerry_value_t value)
{
    jerry_value_free(jerry_object_set_sz(object, name, value));
    jerry_value_free(value);
}

static void set_fn(jerry_value_t object, const char *name, jerry_external_handler_t handler)
{
    set(object, name, jerry_function_external(handler));
}

/*
 * CESU-8 -> UTF-8 in place (the output is never longer). Only characters
 * outside the BMP differ: CESU-8 writes them as two 3-byte surrogates.
 */
size_t cq_cesu8_to_utf8(unsigned char *s, size_t n)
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

/*
 * UTF-8 copy of a string value (malloc, NUL-terminated); NULL if not a string.
 * Copied as CESU-8 and converted here: JerryScript 3.0.0's own UTF-8 copy
 * (lit_convert_cesu8_string_to_utf8_string) returns its size cast to one
 * byte, so a non-ASCII string over 255 bytes came out cut to size % 256.
 */
static char *utf8(jerry_value_t value, jerry_size_t *size_out)
{
    if (!jerry_value_is_string(value)) {
        return NULL;
    }
    jerry_size_t size = jerry_string_size(value, JERRY_ENCODING_CESU8);
    char *buffer = malloc(size + 1);
    if (buffer != NULL) {
        size = jerry_string_to_buffer(value, JERRY_ENCODING_CESU8, (jerry_char_t *)buffer, size);
        size = (jerry_size_t)cq_cesu8_to_utf8((unsigned char *)buffer, size);
        buffer[size] = '\0';
        if (size_out != NULL) {
            *size_out = size;
        }
    }
    return buffer;
}

/* Bytes of a Uint8Array argument, or NULL. */
static uint8_t *bytes_of(jerry_value_t value, jerry_size_t *len)
{
    if (!jerry_value_is_typedarray(value)) {
        return NULL;
    }
    jerry_size_t offset = 0;
    jerry_value_t buffer = jerry_typedarray_buffer(value, &offset, len);
    uint8_t *data = jerry_value_is_exception(buffer) ? NULL : jerry_arraybuffer_data(buffer);
    jerry_value_free(buffer);
    return data == NULL ? NULL : data + offset;
}

/* ------------------------------------------------------------------ basics */

static jerry_value_t print_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    for (jerry_length_t i = 0; i < argc; i++) {
        jerry_value_t text = jerry_value_to_string(args[i]);
        char *s = utf8(text, NULL);
        jerry_value_free(text);
        if (s != NULL) {
            fputs(i > 0 ? " " : "", stdout);
            fputs(s, stdout);
            free(s);
        }
    }
    fputc('\n', stdout);
    fflush(stdout);
    return jerry_undefined();
}

static jerry_value_t millis_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    return jerry_number((double)cq_port_millis());
}

static jerry_value_t send_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    jerry_size_t size = 0;
    char *text = argc > 0 ? utf8(args[0], &size) : NULL;
    if (text == NULL) {
        return jerry_throw_sz(JERRY_ERROR_TYPE, "cq.send expects a string");
    }
    cq_err_t err = cq_port_transport_send(text, size);
    free(text);
    return jerry_boolean(err == CQ_OK);
}

static jerry_value_t info_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    jerry_value_t o = jerry_object();
    set(o, "port", jerry_string_sz(s_info.port != NULL ? s_info.port : ""));
    set(o, "chip", jerry_string_sz(s_info.chip != NULL ? s_info.chip : ""));
    set(o, "chipId", jerry_string_sz(s_info.chip_id));
    set(o, "cpuMhz", jerry_number(s_info.cpu_mhz));
    set(o, "psramBytes", jerry_number(s_info.psram_bytes));
    set(o, "flashBytes", jerry_number(s_info.flash_bytes));
    set(o, "heapBytes", jerry_number((double)cq_jerry_heap_bytes()));
    set(o, "emulator", jerry_boolean(s_info.emulator != 0));
    set(o, "resetReason", jerry_string_sz(s_info.reset_reason != NULL ? s_info.reset_reason : ""));
    set(o, "abi", jerry_number(CQ_PORT_ABI));
    return o;
}

/* --------------------------------------------------------------------- io */

static jerry_value_t scan_in_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    jerry_size_t len = 0;
    uint8_t *image = argc > 0 ? bytes_of(args[0], &len) : NULL;
    if (image == NULL) {
        return jerry_throw_sz(JERRY_ERROR_TYPE, "cq.io.scanIn expects the %I Uint8Array");
    }
    cq_io_scan_in(image, len);
    return jerry_undefined();
}

static jerry_value_t scan_out_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    jerry_size_t len = 0;
    const uint8_t *image = argc > 0 ? bytes_of(args[0], &len) : NULL;
    if (image == NULL) {
        return jerry_throw_sz(JERRY_ERROR_TYPE, "cq.io.scanOut expects the %Q Uint8Array");
    }
    cq_io_scan_out(image, len);
    return jerry_undefined();
}

static jerry_value_t safe_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    cq_io_safe();
    return jerry_undefined();
}

/* --------------------------------------------------------------------- fs */

/* Error object with .code as in platform/STORAGE.md, or null for CQ_OK. */
static jerry_value_t fs_error(cq_err_t err, const char *what)
{
    if (err == CQ_OK) {
        return jerry_null();
    }
    const char *code = err == CQ_ENOENT ? "ENOENT" : err == CQ_ENOSPC ? "ENOSPC" : err == CQ_EINVAL ? "EINVAL" : "EIO";
    char message[96];
    snprintf(message, sizeof(message), "%s: %s", what, cq_err_name(err));
    jerry_value_t e = jerry_error_sz(JERRY_ERROR_COMMON, message);
    set(e, "code", jerry_string_sz(code));
    return e;
}

/* done(err, value): calls the callback, frees both arguments. */
static jerry_value_t done(jerry_value_t fn, jerry_value_t err, jerry_value_t value)
{
    jerry_value_t argv[2] = { err, value };
    if (jerry_value_is_function(fn)) {
        jerry_value_t this_value = jerry_undefined();
        jerry_value_t result = jerry_call(fn, this_value, argv, 2);
        jerry_value_free(this_value);
        jerry_value_free(argv[0]);
        jerry_value_free(argv[1]);
        return result;                  /* an exception from the callback goes on */
    }
    jerry_value_free(argv[0]);
    jerry_value_free(argv[1]);
    return jerry_throw_sz(JERRY_ERROR_TYPE, "missing callback");
}

static jerry_value_t last_fn(const jerry_value_t args[], jerry_length_t argc)
{
    return argc > 0 ? args[argc - 1] : jerry_undefined();
}

typedef struct {
    jerry_value_t array;
    uint32_t count;
} list_ctx_t;

static void list_one(void *ctx, const char *name, uint32_t size)
{
    list_ctx_t *list = ctx;
    jerry_value_t o = jerry_object();
    set(o, "name", jerry_string_sz(name));
    set(o, "size", jerry_number(size));
    jerry_value_free(jerry_object_set_index(list->array, list->count++, o));
    jerry_value_free(o);
}

static jerry_value_t fs_list_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    list_ctx_t list = { jerry_array(0), 0 };
    cq_err_t err = cq_port_fs_list(list_one, &list);
    if (err != CQ_OK) {
        jerry_value_free(list.array);
        return done(last_fn(args, argc), fs_error(err, "list"), jerry_undefined());
    }
    return done(last_fn(args, argc), jerry_null(), list.array);
}

static jerry_value_t fs_read_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    char *name = argc > 1 ? utf8(args[0], NULL) : NULL;
    if (name == NULL) {
        return done(last_fn(args, argc), fs_error(CQ_EINVAL, "read"), jerry_undefined());
    }
    uint32_t size = 0;
    cq_err_t err = cq_port_fs_size(name, &size);
    char *text = err == CQ_OK ? malloc((size_t)size + 1) : NULL;
    if (err == CQ_OK && text == NULL) {
        err = CQ_ENOMEM;
    }
    uint32_t len = 0;
    if (err == CQ_OK) {
        err = cq_port_fs_read(name, text, size, &len);
    }
    free(name);
    if (err == CQ_OK && !jerry_validate_string((const jerry_char_t *)text, len, JERRY_ENCODING_UTF8)) {
        err = CQ_EIO;
    }
    jerry_value_t value = err == CQ_OK ? jerry_string((const jerry_char_t *)text, len, JERRY_ENCODING_UTF8)
                                       : jerry_undefined();
    free(text);
    return done(last_fn(args, argc), fs_error(err, "read"), value);
}

static jerry_value_t fs_write_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    jerry_size_t size = 0;
    char *name = argc > 2 ? utf8(args[0], NULL) : NULL;
    char *text = argc > 2 ? utf8(args[1], &size) : NULL;
    cq_err_t err = name != NULL && text != NULL ? cq_port_fs_write(name, text, size) : CQ_EINVAL;
    free(name);
    free(text);
    return done(last_fn(args, argc), fs_error(err, "write"), jerry_undefined());
}

static jerry_value_t fs_rename_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    char *from = argc > 2 ? utf8(args[0], NULL) : NULL;
    char *to = argc > 2 ? utf8(args[1], NULL) : NULL;
    cq_err_t err = from != NULL && to != NULL ? cq_port_fs_rename(from, to) : CQ_EINVAL;
    free(from);
    free(to);
    return done(last_fn(args, argc), fs_error(err, "rename"), jerry_undefined());
}

static jerry_value_t fs_remove_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    char *name = argc > 1 ? utf8(args[0], NULL) : NULL;
    cq_err_t err = name != NULL ? cq_port_fs_remove(name) : CQ_EINVAL;
    free(name);
    return done(last_fn(args, argc), fs_error(err, "remove"), jerry_undefined());
}

static jerry_value_t fs_info_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    uint32_t total = 0;
    uint32_t used = 0;
    cq_err_t err = cq_port_fs_info(&total, &used);
    jerry_value_t value = jerry_undefined();
    if (err == CQ_OK) {
        value = jerry_object();
        set(value, "total", jerry_number(total));
        set(value, "used", jerry_number(used));
    }
    return done(last_fn(args, argc), fs_error(err, "info"), value);
}

/* ----------------------------------------------------------------- object */

void cq_bindings_register(const cq_board_t *board, const cq_port_info_t *info)
{
    s_info = *info;
    jerry_value_t global = jerry_current_realm();
    set_fn(global, "print", print_fn);

    jerry_value_t cq = jerry_object();
    set(cq, "abi", jerry_number(CQ_PORT_ABI));
    set(cq, "caps", jerry_number(cq_port_caps()));
    set_fn(cq, "millis", millis_fn);
    set_fn(cq, "send", send_fn);
    set_fn(cq, "info", info_fn);

    if (board->json != NULL) {
        jerry_value_t parsed = jerry_json_parse((const jerry_char_t *)board->json, (jerry_size_t)strlen(board->json));
        if (jerry_value_is_exception(parsed)) {
            cq_core_log("the board table's JSON does not parse");
            jerry_value_free(parsed);
        } else {
            set(cq, "board", parsed);
        }
    }

    jerry_value_t io = jerry_object();
    set_fn(io, "scanIn", scan_in_fn);
    set_fn(io, "scanOut", scan_out_fn);
    set_fn(io, "safe", safe_fn);
    set(cq, "io", io);

    if (cq_port_caps() & CQ_CAP_FS) {
        jerry_value_t fs = jerry_object();
        set_fn(fs, "list", fs_list_fn);
        set_fn(fs, "read", fs_read_fn);
        set_fn(fs, "write", fs_write_fn);
        set_fn(fs, "rename", fs_rename_fn);
        set_fn(fs, "remove", fs_remove_fn);
        set_fn(fs, "info", fs_info_fn);
        set(cq, "fs", fs);
    }

    cq_periph_register(board, &cq);
    cq_netcfg_register(&cq);

    set(global, "cq", cq);
    jerry_value_free(global);
}
