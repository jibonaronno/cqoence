// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_port.h: the C interface between the CQ core and a port.
 *
 * A PORT is the code that makes CQOENCE run on one microcontroller family
 * (ports/esp32s3, ports/posix, ...). Its author implements the cq_port_*
 * functions below in plain C with the vendor's drivers, and never touches
 * JerryScript, the ST engine or the IDE protocol: the CQ core turns these
 * functions into the JavaScript API (globalThis.cq) once, for every target.
 *
 *   ST program / VM          only sees %I, %Q, function blocks
 *   CQ core (sdk/core)       board table, scan I/O, bindings, JS task
 *   ---------------------    this file
 *   port (sdk/ports/<mcu>)   pins, ADC, UART, flash, clock, transport
 *
 * Rules for every function:
 *  - It returns quickly. Nothing here may wait for a peripheral: the scan
 *    cycle calls the I/O functions, and a slow call lengthens the cycle.
 *    Slow work (UART traffic, flash erase, continuous ADC) belongs in a port
 *    task that keeps the latest data ready.
 *  - It is called from the PLC task (the task that runs JerryScript) unless
 *    its comment says otherwise. The core never calls the port from two
 *    tasks at the same time, except cq_port_millis (any task) and
 *    cq_port_transport_send (PLC task only, but concurrently with the port's
 *    own receive path).
 *  - Channels and peripherals are passed as rows of the board table
 *    (cq_types.h): the port reads the pin and options from the row.
 *  - Errors are cq_err_t (cq_err.h). Optional groups a port does not offer
 *    return CQ_ENOTSUP and are left out of cq_port_caps().
 *
 * The ABI version changes only when this file changes incompatibly; the
 * board table records the version it was generated for and the core refuses
 * a mismatch at start-up.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cq_err.h"
#include "cq_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define CQ_PORT_ABI 1

/* ============================================================ capabilities */

/* Optional groups a port offers, returned by cq_port_caps(). */
#define CQ_CAP_AI           (1u << 0)   /* cq_port_ai_read */
#define CQ_CAP_AO           (1u << 1)   /* cq_port_ao_write */
#define CQ_CAP_DI_FILTER    (1u << 2)   /* the port applies cq_channel_t.filter_ms */
#define CQ_CAP_FS           (1u << 3)   /* cq_port_fs_*: programs and the power-up program */
#define CQ_CAP_NVRAM        (1u << 4)   /* cq_port_nvram_*: RETAIN / PERSISTENT variables */
#define CQ_CAP_UART         (1u << 5)   /* cq_port_uart_* */
#define CQ_CAP_RESTART      (1u << 6)   /* cq_port_restart */
#define CQ_CAP_POWER_FAIL   (1u << 7)   /* the port calls cq_core_power_fail() on a supply drop */

uint32_t cq_port_caps(void);

/* ======================================================== required: system */

typedef struct {
    const char *port;           /* "esp32s3": must equal cq_board.port */
    const char *chip;           /* "ESP32-S3", "STM32H723", "RP2350", "Linux x86_64" */
    char        chip_id[24];    /* unique id as hex text (e.g. from the MAC or the UID), "" if none */
    uint32_t    cpu_mhz;
    uint32_t    psram_bytes;    /* external RAM, 0 if none */
    uint32_t    flash_bytes;
} cq_port_info_t;

/*
 * Called once by cq_core_start(), before any other port function except
 * cq_port_heap_alloc. Sets up clocks, pins (direction, pull, drive) and buses
 * from the board table. Must leave every output channel at its `safe` value.
 */
cq_err_t cq_port_init(const cq_board_t *board);

cq_err_t cq_port_info(cq_port_info_t *info);

/* Monotonic milliseconds since start-up; never goes back, never wraps in
 * practice. Any task may call it. */
uint64_t cq_port_millis(void);

/*
 * Memory for the JavaScript heap and engine context (about 1 MB with the
 * default heap; up to several MB). On MCUs this must come from PSRAM.
 * Called before cq_port_init. NULL if not enough memory.
 */
void *cq_port_heap_alloc(size_t bytes);
void  cq_port_heap_free(void *block);

/* ===================================================== required: transport */

/*
 * The link to the IDE: USB-NCM + WebSocket, Ethernet, Wi-Fi, or a serial line.
 * A message is one whole JSON text (the protocol of engine-js/protocol.js).
 * On a byte stream (UART, USB CDC) the port frames messages, one per line.
 *
 * cq_port_transport_start: start the link; from then on the port calls
 * cq_core_receive() for every message that arrives (from its own task).
 *
 * cq_port_transport_send: send one message to every connected IDE. Called
 * from the PLC task; copy the data and return, do not wait for the network.
 * CQ_EAGAIN if the outgoing buffer is full (the core drops or retries).
 */
cq_err_t cq_port_transport_start(void);
cq_err_t cq_port_transport_send(const char *text, size_t len);

/* ================================================= required: digital I/O */

/*
 * Called by the core for every DI / DO row of the board table, once per
 * scan (inputs before the program, outputs after it). Return the electrical
 * level: the core applies CQ_CH_INVERT itself.
 */
cq_err_t cq_port_di_read(const cq_channel_t *ch, bool *level);
cq_err_t cq_port_do_write(const cq_channel_t *ch, bool level);

/* ===================================================== required: watchdog */

/*
 * cq_port_wdt_start: arm a hardware watchdog that resets the chip if it is
 * not fed for timeout_ms. The core feeds it after every scan and while idle.
 * After the reset, cq_port_init drives the outputs safe again.
 */
cq_err_t cq_port_wdt_start(uint32_t timeout_ms);
cq_err_t cq_port_wdt_feed(void);

/* ===================================================== optional: analog I/O */

/* Raw counts, inside [ch->raw_min, ch->raw_max]. CQ_CAP_AI / CQ_CAP_AO. */
cq_err_t cq_port_ai_read(const cq_channel_t *ch, int32_t *raw);
cq_err_t cq_port_ao_write(const cq_channel_t *ch, int32_t raw);

/* ======================================================= optional: storage */

/*
 * A small file store for PLC programs (platform/STORAGE.md). CQ_CAP_FS.
 * Names are already checked by the engine: ^[A-Za-z0-9_-]{1,32}(\.[A-Za-z0-9]{1,8}){1,2}$
 * Files are at most 256 KB. rename must replace `to` and should be atomic
 * (LittleFS is); the engine saves as write(name.tmp) + rename(name.tmp, name).
 */
typedef void (*cq_fs_list_fn)(void *ctx, const char *name, uint32_t size);

cq_err_t cq_port_fs_list(cq_fs_list_fn fn, void *ctx);
cq_err_t cq_port_fs_size(const char *name, uint32_t *size);
/* Reads the whole file into buf (capacity cap); *len receives its length. */
cq_err_t cq_port_fs_read(const char *name, char *buf, uint32_t cap, uint32_t *len);
cq_err_t cq_port_fs_write(const char *name, const char *data, uint32_t len);
cq_err_t cq_port_fs_rename(const char *from, const char *to);
cq_err_t cq_port_fs_remove(const char *name);
cq_err_t cq_port_fs_info(uint32_t *total_bytes, uint32_t *used_bytes);

/* ========================================================= optional: NVRAM */

/*
 * Memory that survives power loss, for RETAIN and PERSISTENT variables
 * (IEC 61131-3 Ed.2 2.4.2). CQ_CAP_NVRAM. At least 4 KB.
 * Data is durable when cq_port_nvram_write returns. The core writes only on
 * STOP, on a slow cyclic save and on cq_core_power_fail(), never every scan,
 * so flash-backed NVRAM does not wear out.
 */
uint32_t cq_port_nvram_size(void);
cq_err_t cq_port_nvram_read(uint32_t offset, void *buf, uint32_t len);
cq_err_t cq_port_nvram_write(uint32_t offset, const void *buf, uint32_t len);

/* ========================================================== optional: UART */

typedef struct {
    uint32_t baud;              /* 0 = the board's default_baud */
    uint8_t  data_bits;         /* 7 or 8 */
    uint8_t  parity;            /* 0 none, 1 odd, 2 even */
    uint8_t  stop_bits;         /* 1 or 2 */
    uint8_t  reserved;
} cq_uart_config_t;

typedef struct {
    uint32_t tx_pending;        /* bytes queued, not yet sent */
    uint32_t rx_available;      /* bytes received, not yet read */
    uint32_t errors;            /* framing / parity / overrun count since open */
} cq_uart_status_t;

/*
 * Non-blocking UART for the peripheral function blocks (FB_UART_PORT).
 * CQ_CAP_UART. The port owns a TX queue and an RX ring buffer per open UART,
 * served by its own task or interrupt.
 *  write: queue up to len bytes; *accepted says how many fit (may be 0).
 *  read:  take up to cap bytes from the ring; *got may be 0 (not an error).
 */
cq_err_t cq_port_uart_open(const cq_periph_t *p, const cq_uart_config_t *cfg);
cq_err_t cq_port_uart_close(const cq_periph_t *p);
cq_err_t cq_port_uart_write(const cq_periph_t *p, const uint8_t *data, uint32_t len,
                            uint32_t *accepted);
cq_err_t cq_port_uart_read(const cq_periph_t *p, uint8_t *buf, uint32_t cap, uint32_t *got);
cq_err_t cq_port_uart_status(const cq_periph_t *p, cq_uart_status_t *status);

/* ======================================================= optional: restart */

/* Software reset of the whole device (IDE "Restart device"). CQ_CAP_RESTART.
 * Does not return on success. */
cq_err_t cq_port_restart(void);

/* ========================================== provided by the core, for ports */

/*
 * cq_core_start: the port's entry point (app_main, main) calls this once.
 * It checks the board table against the port, allocates the JS heap, calls
 * cq_port_init, drives all outputs safe, loads the engine, starts the PLC
 * task, the watchdog and the transport. Returns only on a start-up error.
 */
cq_err_t cq_core_start(const cq_board_t *board);

/* One message from the IDE. Any task may call it; the text is copied.
 * Not from an interrupt handler. */
void cq_core_receive(const char *text, size_t len);

/* Supply is dropping: save RETAIN data now (CQ_CAP_POWER_FAIL). Call it
 * from a task, not from the interrupt itself. */
void cq_core_power_fail(void);

#ifdef __cplusplus
}
#endif
