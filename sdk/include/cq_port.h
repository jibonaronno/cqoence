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
 *    Exception: functions marked [service] (SPI, I2C) may wait up to their
 *    timeout. Only the SDK's service tasks call them, never the scan.
 *  - It is called from the PLC task (the task that runs JerryScript) unless
 *    its comment says otherwise. Communication functions (UART, CAN, SPI,
 *    I2C) are called from the protocol service tasks of sdk/services
 *    (Modbus, CANopen, ...); the SDK calls one peripheral from one task at a
 *    time. cq_port_millis, cq_port_rtc_get and cq_port_random may be called
 *    from any task. cq_port_transport_send is called from the PLC task only,
 *    concurrently with the port's own receive path.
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
#define CQ_CAP_UART_RS485   (1u << 8)   /* cq_uart_config_t.mode = CQ_UART_RS485 (DE/RE driven by the port) */
#define CQ_CAP_CAN          (1u << 9)   /* cq_port_can_*: classic CAN 2.0A / 2.0B */
#define CQ_CAP_CAN_FD       (1u << 10)  /* CAN FD frames (up to 64 data bytes, bit-rate switch) */
#define CQ_CAP_NET          (1u << 11)  /* cq_port_net_*: IP interfaces; sockets through cq_net.h */
#define CQ_CAP_RTC          (1u << 12)  /* cq_port_rtc_*: calendar time (UTC) */
#define CQ_CAP_RTC_BATTERY  (1u << 13)  /* the RTC keeps time without power (battery or supercap) */
#define CQ_CAP_RANDOM       (1u << 14)  /* cq_port_random from a hardware entropy source */
#define CQ_CAP_SPI          (1u << 15)  /* cq_port_spi_* */
#define CQ_CAP_I2C          (1u << 16)  /* cq_port_i2c_* */
#define CQ_CAP_RGBLED       (1u << 17)  /* cq_port_rgbled_write (WS2812-type LEDs) */

uint32_t cq_port_caps(void);

/* ======================================================== required: system */

typedef struct {
    const char *port;           /* "esp32s3": must equal cq_board.port */
    const char *chip;           /* "ESP32-S3", "STM32H723", "RP2350", "Linux x86_64" */
    char        chip_id[24];    /* unique id as hex text (e.g. from the MAC or the UID), "" if none */
    uint32_t    cpu_mhz;
    uint32_t    psram_bytes;    /* external RAM, 0 if none */
    uint32_t    flash_bytes;
    uint8_t     emulator;       /* 1: a simulator (the PC port) that runs any board table: the core
                                   then skips the board/port match and hands every channel, also
                                   those on I/O expanders, to the port */
    const char *reset_reason;   /* why the device last started: "power-on", "software", "watchdog",
                                   "panic", "brownout", "external", ... (shown in the IDE, so a
                                   crash can be seen without a serial console) */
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
 * Called by the PLC task when the engine starts. NULL if not enough memory.
 */
void *cq_port_heap_alloc(size_t bytes);
void  cq_port_heap_free(void *block);

/*
 * The three scripts the PLC task runs, by name: "st-runtime.js" (the engine),
 * "cq-sdk.js" (the SDK bundle) and "host.js" (sdk/js/host.js). The port
 * returns the whole text, from flash, a file system or linked into the
 * image; *text must stay valid until cq_port_script_free(*text). Called from
 * the PLC task at start-up. CQ_ENOENT if a script is missing.
 */
cq_err_t cq_port_script_load(const char *name, const char **text, size_t *len);
void     cq_port_script_free(const char *text);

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
 * Called by the core for every DI / DO row of the board table with
 * expander 0 (an on-chip pin), once per scan (inputs before the program, outputs after
 * it). Return the electrical level: the core applies CQ_CH_INVERT itself.
 * Rows on an I/O expander never reach the port: the SDK's expander driver
 * refreshes them in an I/O task between scans, through cq_port_i2c / spi.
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
/* The last CQ_NETCFG_BYTES of NVRAM belong to the core: the copy of the
 * network settings (cq_core_netcfg_get). RETAIN data uses the rest. */
#define CQ_NETCFG_BYTES 512u
cq_err_t cq_port_nvram_read(uint32_t offset, void *buf, uint32_t len);
cq_err_t cq_port_nvram_write(uint32_t offset, const void *buf, uint32_t len);

/* ========================================================== optional: UART */

typedef enum {
    CQ_UART_RS232 = 0,          /* full duplex (also TTL, RS-422) */
    CQ_UART_RS485 = 1           /* half duplex: the port drives the DE/RE pin (pin slot 2)
                                   around every transmission. CQ_CAP_UART_RS485 */
} cq_uart_mode_t;

typedef struct {
    uint32_t baud;              /* 0 = the board's default_rate */
    uint8_t  data_bits;         /* 7 or 8 */
    uint8_t  parity;            /* 0 none, 1 odd, 2 even */
    uint8_t  stop_bits;         /* 1 or 2 */
    uint8_t  mode;              /* cq_uart_mode_t */
    uint16_t idle_tenths;       /* end-of-frame gap in tenths of a character time: 35 = the
                                   3.5-character gap of Modbus RTU; 0 = no frame detection */
    uint16_t reserved;
} cq_uart_config_t;

typedef struct {
    uint32_t tx_pending;        /* bytes queued, not yet sent */
    uint32_t rx_available;      /* bytes received, not yet read */
    uint32_t errors;            /* framing / parity / overrun count since open */
    uint32_t rx_frames;         /* count of idle gaps (idle_tenths) seen after received data:
                                   a change means "a frame has ended" (Modbus RTU) */
} cq_uart_status_t;

/*
 * Non-blocking UART for the peripheral function blocks (FB_UART_PORT) and
 * the serial protocols (Modbus RTU, DNP3 serial). CQ_CAP_UART.
 * The port owns a TX queue and an RX ring buffer per open UART, served by
 * its own task or interrupt.
 *  write: queue up to len bytes; *accepted says how many fit (may be 0).
 *  read:  take up to cap bytes from the ring; *got may be 0 (not an error).
 */
cq_err_t cq_port_uart_open(const cq_periph_t *p, const cq_uart_config_t *cfg);
cq_err_t cq_port_uart_close(const cq_periph_t *p);
cq_err_t cq_port_uart_write(const cq_periph_t *p, const uint8_t *data, uint32_t len,
                            uint32_t *accepted);
cq_err_t cq_port_uart_read(const cq_periph_t *p, uint8_t *buf, uint32_t cap, uint32_t *got);
cq_err_t cq_port_uart_status(const cq_periph_t *p, cq_uart_status_t *status);

/*
 * Why a program cannot use peripheral p now, or NULL when it can. The IDE
 * shows the text (cq.periph.list(), the `info` answer), e.g. "disabled in
 * firmware (menuconfig CQ_UART0_PLC)" for a UART kept for the console
 * (CQ_PERIPH_CONSOLE). Every port defines it; one without CQ_CAP_UART
 * returns a reason for every UART row.
 */
const char *cq_port_periph_unavailable(const cq_periph_t *p);

/* ======================================================= optional: RGB LEDs */

/*
 * WS2812-type RGB LEDs on one data pin (a CQ_PERIPH_RGBLED row; `address`
 * is the number of LEDs). grb holds 3 bytes per LED in the wire order G, R,
 * B. Never waits: the port starts the transfer (e.g. the ESP32-S3's RMT) and
 * returns; CQ_EBUSY when the previous one has not finished yet (the caller
 * sends again later). CQ_CAP_RGBLED.
 */
cq_err_t cq_port_rgbled_write(const cq_periph_t *p, const uint8_t *grb, uint32_t count);

/* =========================================================== optional: CAN */

#define CQ_CAN_EXT      0x01u   /* 29-bit identifier (CAN 2.0B); else 11-bit */
#define CQ_CAN_RTR      0x02u   /* remote frame */
#define CQ_CAN_FD       0x04u   /* CAN FD frame (CQ_CAP_CAN_FD) */
#define CQ_CAN_BRS      0x08u   /* CAN FD: data phase at data_bitrate */

typedef struct {
    uint32_t id;                /* 11 or 29 bits */
    uint8_t  flags;             /* CQ_CAN_* */
    uint8_t  len;               /* data bytes: 0..8, CAN FD 0..64 */
    uint16_t reserved;
    uint64_t stamp_us;          /* receive time, cq_port_millis() * 1000 or finer; 0 on send */
    uint8_t  data[64];
} cq_can_frame_t;

typedef enum {
    CQ_CAN_NORMAL      = 0,
    CQ_CAN_LISTEN_ONLY = 1,     /* never sends, not even ACK (bus monitoring) */
    CQ_CAN_LOOPBACK    = 2      /* frames come back to the receiver (tests) */
} cq_can_mode_t;

typedef struct {
    uint32_t bitrate;           /* 0 = the board's default_rate, e.g. 250000 or 500000 */
    uint32_t data_bitrate;      /* CAN FD data phase; 0 = classic CAN only */
    uint8_t  mode;              /* cq_can_mode_t */
    uint8_t  reserved[3];
} cq_can_config_t;

typedef enum {
    CQ_CAN_ACTIVE  = 0,
    CQ_CAN_PASSIVE = 1,         /* error counters >= 128 */
    CQ_CAN_BUS_OFF = 2          /* stopped sending; needs cq_port_can_recover */
} cq_can_state_t;

typedef struct {
    uint8_t  state;             /* cq_can_state_t */
    uint8_t  tx_errors;         /* TEC (saturated at 255) */
    uint8_t  rx_errors;         /* REC */
    uint8_t  reserved;
    uint32_t tx_pending;        /* frames queued, not yet sent */
    uint32_t rx_available;      /* frames received, not yet read */
    uint32_t rx_overruns;       /* frames lost because the ring was full */
} cq_can_status_t;

/*
 * Non-blocking CAN for CANopen, raw CAN function blocks and J1939-style
 * protocols. CQ_CAP_CAN. A chip without a CAN controller (RP2350) implements
 * this group with an external controller (e.g. on SPI); the stacks above do
 * not see the difference.
 *  send: CQ_EAGAIN if the TX queue is full.
 *  recv: CQ_EAGAIN if no frame is waiting.
 *  filter: accept frames with (id & mask) == (filter_id & mask); `slot`
 *          0..n-1, CQ_ERANGE past the controller's last filter; no filter
 *          set = accept all.
 */
cq_err_t cq_port_can_open(const cq_periph_t *p, const cq_can_config_t *cfg);
cq_err_t cq_port_can_close(const cq_periph_t *p);
cq_err_t cq_port_can_send(const cq_periph_t *p, const cq_can_frame_t *frame);
cq_err_t cq_port_can_recv(const cq_periph_t *p, cq_can_frame_t *frame);
cq_err_t cq_port_can_filter(const cq_periph_t *p, uint8_t slot, uint32_t filter_id, uint32_t mask,
                            bool extended);
cq_err_t cq_port_can_status(const cq_periph_t *p, cq_can_status_t *status);
cq_err_t cq_port_can_recover(const cq_periph_t *p);

/* ======================================================= optional: SPI, I2C */

/*
 * Bus access for external chips (CAN controllers, SPI Ethernet, RTC, I/O
 * expanders, sensors). [service]: these may wait up to timeout_ms and are
 * called from service tasks only, never from the scan. CQ_CAP_SPI /
 * CQ_CAP_I2C.
 *  SPI: full duplex; tx or rx may be NULL. The port drives CS (pin slot 3).
 *  I2C: 7-bit address; write tx_len bytes, then (repeated start) read rx_len.
 */
cq_err_t cq_port_spi_open(const cq_periph_t *p, uint32_t clock_hz, uint8_t spi_mode);
cq_err_t cq_port_spi_close(const cq_periph_t *p);
cq_err_t cq_port_spi_transfer(const cq_periph_t *p, const uint8_t *tx, uint8_t *rx, uint32_t len,
                              uint32_t timeout_ms);

cq_err_t cq_port_i2c_open(const cq_periph_t *p, uint32_t clock_hz);
cq_err_t cq_port_i2c_close(const cq_periph_t *p);
cq_err_t cq_port_i2c_transfer(const cq_periph_t *p, uint8_t addr, const uint8_t *tx, uint32_t tx_len,
                              uint8_t *rx, uint32_t rx_len, uint32_t timeout_ms);

/* ======================================================= optional: network */

/*
 * IP interfaces: Ethernet (on-chip MAC or SPI chip such as the W5500),
 * Wi-Fi, USB-NCM. CQ_CAP_NET. The port brings the interfaces up; sockets
 * are then used through cq_net.h, which the SDK implements once on the BSD
 * socket API (lwIP on the MCUs, the kernel on Linux).
 * Interfaces are numbered 0..n-1: the CQ_PERIPH_NET rows of the board table, in order.
 */
typedef struct {
    char     name[8];           /* "ETH0", "WLAN0", "USB0" (board.json name) */
    uint8_t  up;                /* link up and address assigned */
    uint8_t  dhcp;              /* 1 = address from DHCP */
    uint8_t  mac[6];
    uint8_t  ipv4[4];
    uint8_t  netmask[4];
    uint8_t  gateway[4];
    uint8_t  dns[4];
} cq_net_if_t;

cq_err_t cq_port_net_start(void);
uint8_t  cq_port_net_count(void);
cq_err_t cq_port_net_info(uint8_t index, cq_net_if_t *info);
/* Apply dhcp / ipv4 / netmask / gateway / dns of `cfg` (name, up, mac are ignored).
 * The port stores the settings so they survive a restart. */
cq_err_t cq_port_net_config(uint8_t index, const cq_net_if_t *cfg);

/* =================================================== optional: calendar time */

/*
 * UTC time in milliseconds since 1970-01-01, for DT / TOD in ST and for the
 * time stamps of DNP3 events and OPC UA values. CQ_CAP_RTC.
 * rtc_get returns CQ_EAGAIN while the time is unknown (no battery-backed RTC
 * and not yet set by SNTP, the IDE or a protocol). Any task may call it.
 */
cq_err_t cq_port_rtc_get(int64_t *utc_ms);
cq_err_t cq_port_rtc_set(int64_t utc_ms);

/* ========================================================= optional: random */

/* Fill buf with random bytes from a hardware entropy source (TLS keys for
 * OPC UA security, protocol nonces). CQ_CAP_RANDOM. Any task may call it. */
cq_err_t cq_port_random(void *buf, size_t len);

/* ======================================================= optional: restart */

/* Software reset of the whole device (IDE "Restart device"). CQ_CAP_RESTART.
 * Does not return on success. */
cq_err_t cq_port_restart(void);

/* ========================================== provided by the core, for ports */

/*
 * cq_core_start: the port's entry point (app_main, main) calls this once.
 * It checks the board table against the port, calls cq_port_init, drives all
 * outputs safe and starts the PLC task, which loads the scripts, starts the
 * transport and the watchdog and then runs the scan. Returns CQ_OK once the
 * PLC task runs (the caller's task may then end or do other work), or an
 * error if the start failed.
 */
cq_err_t cq_core_start(const cq_board_t *board);

/* One message from the IDE. Any task may call it; the text is copied.
 * Not from an interrupt handler. */
void cq_core_receive(const char *text, size_t len);

/* Supply is dropping: save RETAIN data now (CQ_CAP_POWER_FAIL). Call it
 * from a task, not from the interrupt itself. */
void cq_core_power_fail(void);

/* The network settings of interface `name` ("USB0", "ETH0" ...) from the
 * NVRAM copy of the device configuration (sdk/config/FORMAT.md). A port
 * calls it while bringing its interfaces up (after cq_port_init, or as soon
 * as its NVRAM works); CQ_ENOENT: nothing stored, use the board's defaults. */
typedef struct {
    bool enabled;
    bool dhcp;                  /* else static: ip / prefix / gateway */
    char ip[16];
    uint8_t prefix;
    char gateway[16];
    char dns[2][16];
    char role[16];              /* Wi-Fi: "station" or "access-point" */
    char ssid[33];
    char password[65];
} cq_netcfg_t;
cq_err_t cq_core_netcfg_get(const char *name, cq_netcfg_t *out);

/* The core's own log lines ("cq: ...") off (true) or on again (false): a
 * port calls it while a program holds the UART that is also the console
 * (CQ_PERIPH_CONSOLE), so log text never mixes with the program's data. */
void cq_core_log_quiet(bool quiet);

#ifdef __cplusplus
}
#endif
