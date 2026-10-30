// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * Functions shared by the files of the CQ core (sdk/core). Not part of the
 * port ABI: ports use cq_port.h only.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cq_port.h"

#ifdef __cplusplus
extern "C" {
#endif

/* JavaScript heap of the engine, in KB (a port may set it with -D). */
#ifndef CQ_CORE_HEAP_KB
#define CQ_CORE_HEAP_KB 2048
#endif

/* Hardware watchdog timeout; the core feeds it after every scan and while idle. */
#ifndef CQ_CORE_WDT_MS
#define CQ_CORE_WDT_MS 5000
#endif

/* Stack of the PLC task (JerryScript recursion lives here). */
#ifndef CQ_CORE_PLC_STACK
#define CQ_CORE_PLC_STACK (64 * 1024)
#endif

/* Core log line (stderr / the console): "cq: <text>". */
void cq_core_log(const char *fmt, ...);

/* cq_io.c: the board table around every scan. */
void cq_io_init(const cq_board_t *board, bool emulator);
void cq_io_scan_in(uint8_t *image_i, size_t len);
void cq_io_scan_out(const uint8_t *image_q, size_t len);
void cq_io_safe(void);
/* Raw value of the n-th analog input row (AI<n>) from the last cq_io_scan_in. */
cq_err_t cq_io_ai_value(uint16_t n, int32_t *raw);

/* cq_periph.c: the cq.periph object (FB_ADC_READ, FB_UART_PORT). */
void cq_periph_register(const cq_board_t *board, void *cq_object);
void cq_periph_close_all(void);

/* cq_netcfg.c: cq.netcfg (the NVRAM copy of the network settings), cq.restart. */
void cq_netcfg_register(void *cq_object);

/* cq_bindings.c: CESU-8 -> UTF-8 in place; returns the new length. */
size_t cq_cesu8_to_utf8(unsigned char *s, size_t n);

/* cq_bindings.c: builds the global `cq` object and print(). */
void cq_bindings_register(const cq_board_t *board, const cq_port_info_t *info);

/* cq_jerry_port.c: the engine's heap size in bytes, once the engine started. */
size_t cq_jerry_heap_bytes(void);

#ifdef __cplusplus
}
#endif
