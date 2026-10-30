// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The cq.periph object for the SDK's peripheral function blocks
 * (FB_ADC_READ, FB_UART_PORT; sdk/js/periph.js holds the scan lease):
 *
 *   cq.periph.list()                    [{ name, kind, available, reason }]: the board's UARTs and
 *                                       RGB LEDs (cq_port_periph_unavailable) and analog inputs
 *   cq.periph.adcRead(n)                raw value of AI<n> from the last scan, or -error
 *   cq.periph.uartOpen(name, baud, dataBits, parity, stopBits)   error code
 *   cq.periph.uartClose(name)           error code
 *   cq.periph.uartWrite(name, text)     error code; CQ_EAGAIN when the queue cannot take it all
 *   cq.periph.uartRead(name, max)       text, one character per byte (codes 0..255)
 *   cq.periph.uartStatus(name)          { open, txPending, err }: err 3 (CQ_EIO) once after
 *                                       new framing / parity / overrun errors
 *   cq.periph.rgbWrite(name, r, g, b)   every LED of an RGB LED line to this colour; error code
 *                                       (CQ_EBUSY while the previous colour is still being sent)
 *
 * Nothing here waits: the port queues and serves the UARTs in its own task.
 */

#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "jerryscript.h"

#define RX_CHUNK 1024u

typedef struct {
    bool open;
    uint32_t errors;            /* cq_uart_status_t.errors already reported */
} uart_state_t;

static const cq_board_t *s_board;
static uart_state_t *s_uart;    /* one per periph row */

static void set(jerry_value_t object, const char *name, jerry_value_t value)
{
    jerry_value_free(jerry_object_set_sz(object, name, value));
    jerry_value_free(value);
}

static int32_t int_arg(const jerry_value_t args[], jerry_length_t argc, jerry_length_t i, int32_t fallback)
{
    return i < argc && jerry_value_is_number(args[i]) ? (int32_t)jerry_value_as_number(args[i]) : fallback;
}

/* The row of `kind` named by args[0], or NULL. */
static const cq_periph_t *periph_arg(const jerry_value_t args[], jerry_length_t argc, uint8_t kind)
{
    if (argc < 1 || !jerry_value_is_string(args[0]) || s_board == NULL) {
        return NULL;
    }
    char name[24];
    jerry_size_t n = jerry_string_to_buffer(args[0], JERRY_ENCODING_CESU8, (jerry_char_t *)name, sizeof(name) - 1);
    name[n] = '\0';
    for (uint16_t i = 0; i < s_board->periph_count; i++) {
        const cq_periph_t *p = &s_board->periphs[i];
        if (p->kind == kind && p->name != NULL && strcmp(p->name, name) == 0) {
            return p;
        }
    }
    return NULL;
}

static const cq_periph_t *uart_arg(const jerry_value_t args[], jerry_length_t argc)
{
    return periph_arg(args, argc, CQ_PERIPH_UART);
}

static jerry_value_t result(cq_err_t err)
{
    return jerry_number((double)err);
}

/* ------------------------------------------------------------------ list */

static jerry_value_t entry(const char *name, const char *kind, const char *reason)
{
    jerry_value_t o = jerry_object();
    set(o, "name", jerry_string_sz(name));
    set(o, "kind", jerry_string_sz(kind));
    set(o, "available", jerry_boolean(reason == NULL));
    set(o, "reason", jerry_string_sz(reason != NULL ? reason : ""));
    return o;
}

static jerry_value_t list_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    jerry_value_t array = jerry_array(0);
    uint32_t n = 0;
    for (uint16_t i = 0; s_board != NULL && i < s_board->periph_count; i++) {
        const cq_periph_t *p = &s_board->periphs[i];
        const char *reason;
        const char *kind;
        if (p->kind == CQ_PERIPH_UART) {
            kind = "uart";
            reason = (cq_port_caps() & CQ_CAP_UART) ? cq_port_periph_unavailable(p) : "this firmware has no UART support";
        } else if (p->kind == CQ_PERIPH_RGBLED) {
            kind = "rgbled";
            reason = (cq_port_caps() & CQ_CAP_RGBLED) ? cq_port_periph_unavailable(p) : "this firmware has no RGB LED support";
        } else {
            continue;
        }
        jerry_value_t e = entry(p->name, kind, reason);
        jerry_value_free(jerry_object_set_index(array, n++, e));
        jerry_value_free(e);
    }
    for (uint16_t i = 0; s_board != NULL && i < s_board->channel_count; i++) {
        const cq_channel_t *c = &s_board->channels[i];
        if (c->kind == CQ_CH_AI) {
            jerry_value_t e = entry(c->name, "adc", NULL);
            jerry_value_free(jerry_object_set_index(array, n++, e));
            jerry_value_free(e);
        }
    }
    return array;
}

/* ------------------------------------------------------------------- adc */

static jerry_value_t adc_read_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    int32_t n = int_arg(args, argc, 0, -1);
    if (n < 0 || n > 0xFFFF) {
        return jerry_number(-(double)CQ_EINVAL);
    }
    int32_t raw = 0;
    cq_err_t err = cq_io_ai_value((uint16_t)n, &raw);
    return jerry_number(err == CQ_OK ? (double)raw : -(double)err);
}

/* ------------------------------------------------------------------ uart */

static jerry_value_t uart_open_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = uart_arg(args, argc);
    if (p == NULL) {
        return result(CQ_EINVAL);
    }
    if (!(cq_port_caps() & CQ_CAP_UART) || cq_port_periph_unavailable(p) != NULL) {
        return result(CQ_ENOTSUP);
    }
    char parity[4] = "N";
    if (argc > 3 && jerry_value_is_string(args[3])) {
        jerry_size_t n = jerry_string_to_buffer(args[3], JERRY_ENCODING_CESU8, (jerry_char_t *)parity, 3);
        parity[n] = '\0';
    }
    cq_uart_config_t cfg = { 0 };
    cfg.baud = (uint32_t)int_arg(args, argc, 1, 0);
    cfg.data_bits = (uint8_t)int_arg(args, argc, 2, 8);
    cfg.parity = parity[0] == 'O' ? 1 : parity[0] == 'E' ? 2 : 0;
    cfg.stop_bits = (uint8_t)int_arg(args, argc, 4, 1);
    cfg.mode = (p->flags & CQ_PERIPH_RS485) ? CQ_UART_RS485 : CQ_UART_RS232;
    if ((cfg.data_bits != 7 && cfg.data_bits != 8) || (cfg.stop_bits != 1 && cfg.stop_bits != 2)) {
        return result(CQ_EINVAL);
    }
    uart_state_t *st = &s_uart[p->index];
    if (st->open) {
        cq_port_uart_close(p);
        st->open = false;
    }
    cq_err_t err = cq_port_uart_open(p, &cfg);
    if (err == CQ_OK) {
        st->open = true;
        cq_uart_status_t status = { 0 };
        st->errors = cq_port_uart_status(p, &status) == CQ_OK ? status.errors : 0;
    }
    return result(err);
}

static jerry_value_t uart_close_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = uart_arg(args, argc);
    if (p == NULL) {
        return result(CQ_EINVAL);
    }
    if (!s_uart[p->index].open) {
        return result(CQ_OK);
    }
    s_uart[p->index].open = false;
    return result(cq_port_uart_close(p));
}

/* Text -> bytes: one byte per character 0..255 (others become '?'). The
 * string is copied as CESU-8, so these characters take one or two bytes. */
static uint8_t *text_bytes(jerry_value_t value, uint32_t *len)
{
    jerry_size_t size = jerry_string_size(value, JERRY_ENCODING_CESU8);
    uint8_t *raw = malloc(size + 1);
    if (raw == NULL) {
        return NULL;
    }
    size = jerry_string_to_buffer(value, JERRY_ENCODING_CESU8, raw, size);
    uint32_t out = 0;
    for (jerry_size_t i = 0; i < size;) {
        uint8_t b = raw[i];
        if (b < 0x80) {
            raw[out++] = b;
            i++;
        } else if ((b & 0xE0) == 0xC0 && i + 1 < size) {
            uint32_t cp = ((uint32_t)(b & 0x1F) << 6) | (raw[i + 1] & 0x3F);
            raw[out++] = cp <= 0xFF ? (uint8_t)cp : '?';
            i += 2;
        } else {
            raw[out++] = '?';
            i += (b & 0xF0) == 0xE0 ? 3 : 1;
        }
    }
    *len = out;
    return raw;
}

static jerry_value_t uart_write_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = uart_arg(args, argc);
    if (p == NULL || argc < 2 || !jerry_value_is_string(args[1])) {
        return result(CQ_EINVAL);
    }
    if (!s_uart[p->index].open) {
        return result(CQ_ENOTCONN);
    }
    uint32_t len = 0;
    uint8_t *data = text_bytes(args[1], &len);
    if (data == NULL) {
        return result(CQ_ENOMEM);
    }
    uint32_t accepted = 0;
    cq_err_t err = len > 0 ? cq_port_uart_write(p, data, len, &accepted) : CQ_OK;
    free(data);
    if (err == CQ_OK && accepted < len) {
        err = CQ_EAGAIN;              /* part of the text did not fit in the queue */
    }
    return result(err);
}

static jerry_value_t uart_read_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = uart_arg(args, argc);
    if (p == NULL || !s_uart[p->index].open) {
        return jerry_string_sz("");
    }
    int32_t max = int_arg(args, argc, 1, (int32_t)RX_CHUNK);
    uint32_t cap = max > 0 && (uint32_t)max < RX_CHUNK ? (uint32_t)max : RX_CHUNK;
    uint8_t bytes[RX_CHUNK];
    uint32_t got = 0;
    if (cq_port_uart_read(p, bytes, cap, &got) != CQ_OK || got == 0) {
        return jerry_string_sz("");
    }
    /* Bytes 0x80..0xFF become the two-byte UTF-8 of U+0080..U+00FF. */
    uint8_t text[2 * RX_CHUNK];
    uint32_t n = 0;
    for (uint32_t i = 0; i < got; i++) {
        if (bytes[i] < 0x80) {
            text[n++] = bytes[i];
        } else {
            text[n++] = (uint8_t)(0xC0 | (bytes[i] >> 6));
            text[n++] = (uint8_t)(0x80 | (bytes[i] & 0x3F));
        }
    }
    return jerry_string(text, n, JERRY_ENCODING_UTF8);
}

static jerry_value_t uart_status_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = uart_arg(args, argc);
    jerry_value_t o = jerry_object();
    bool open = p != NULL && s_uart[p->index].open;
    cq_uart_status_t status = { 0 };
    cq_err_t err = open ? cq_port_uart_status(p, &status) : CQ_OK;
    int32_t reported = 0;
    if (open && err == CQ_OK && status.errors != s_uart[p->index].errors) {
        s_uart[p->index].errors = status.errors;
        reported = CQ_EIO;
    } else if (err != CQ_OK) {
        reported = err;
    }
    set(o, "open", jerry_boolean(open));
    set(o, "txPending", jerry_number(status.tx_pending));
    set(o, "err", jerry_number(reported));
    return o;
}

/* --------------------------------------------------------------- rgb led */

/* rgbWrite(name, r, g, b): every LED of the line to this colour (0..255 each). */
static jerry_value_t rgb_write_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    const cq_periph_t *p = periph_arg(args, argc, CQ_PERIPH_RGBLED);
    if (p == NULL) {
        return result(CQ_EINVAL);
    }
    if (!(cq_port_caps() & CQ_CAP_RGBLED) || cq_port_periph_unavailable(p) != NULL) {
        return result(CQ_ENOTSUP);
    }
    uint32_t count = p->address ? p->address : 1u;
    if (count > 256u) {
        count = 256u;
    }
    uint8_t grb[3 * 256];
    for (uint32_t i = 0; i < count; i++) {
        int32_t r = int_arg(args, argc, 1, 0);
        int32_t g = int_arg(args, argc, 2, 0);
        int32_t b = int_arg(args, argc, 3, 0);
        grb[3 * i] = (uint8_t)(g < 0 ? 0 : g > 255 ? 255 : g);
        grb[3 * i + 1] = (uint8_t)(r < 0 ? 0 : r > 255 ? 255 : r);
        grb[3 * i + 2] = (uint8_t)(b < 0 ? 0 : b > 255 ? 255 : b);
    }
    return result(cq_port_rgbled_write(p, grb, count));
}

/* ---------------------------------------------------------------- object */

void cq_periph_register(const cq_board_t *board, void *cq_object)
{
    s_board = board;
    free(s_uart);
    s_uart = calloc(board->periph_count ? board->periph_count : 1, sizeof(uart_state_t));
    jerry_value_t cq = *(jerry_value_t *)cq_object;
    jerry_value_t periph = jerry_object();
    set(periph, "list", jerry_function_external(list_fn));
    set(periph, "adcRead", jerry_function_external(adc_read_fn));
    set(periph, "uartOpen", jerry_function_external(uart_open_fn));
    set(periph, "uartClose", jerry_function_external(uart_close_fn));
    set(periph, "uartWrite", jerry_function_external(uart_write_fn));
    set(periph, "uartRead", jerry_function_external(uart_read_fn));
    set(periph, "uartStatus", jerry_function_external(uart_status_fn));
    set(periph, "rgbWrite", jerry_function_external(rgb_write_fn));
    set(cq, "periph", periph);
}

/* Every UART a program opened is closed (power fail, a restart of the core). */
void cq_periph_close_all(void)
{
    for (uint16_t i = 0; s_board != NULL && s_uart != NULL && i < s_board->periph_count; i++) {
        if (s_uart[i].open) {
            s_uart[i].open = false;
            cq_port_uart_close(&s_board->periphs[i]);
        }
    }
}
