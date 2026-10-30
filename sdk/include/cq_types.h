// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_types.h: the board table and the other data shared by the CQ core and a
 * port.
 *
 * The board table (cq_board_t) is generated from boards/<name>/board.json by
 * tools/cq-board.js and compiled into the firmware: never write it by hand.
 * It is the only place where a process image address (%IX0.0, %QX0.3, %IW2)
 * meets a physical pin. The core walks it every scan; the port receives one
 * row (cq_channel_t) per call and only has to read or drive that pin.
 *
 * Example: the board.json entry
 *   { "name": "DI0", "address": "%IX0.0", "pin": "GPIO8" }
 * becomes the row
 *   { .kind = CQ_CH_DI, .area = CQ_AREA_I, .byte = 0, .bit = 0, .bytes = 1,
 *     .pin = 8, .index = 0, .name = "DI0" }
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ------------------------------------------------------------------ channels */

typedef enum {
    CQ_CH_DI = 1,       /* digital input   -> one bit in %I */
    CQ_CH_DO = 2,       /* digital output  <- one bit in %Q */
    CQ_CH_AI = 3,       /* analog input    -> a word / double word in %I (raw ADC counts) */
    CQ_CH_AO = 4        /* analog output   <- a word / double word in %Q (raw DAC counts or PWM duty) */
} cq_channel_kind_t;

typedef enum {
    CQ_AREA_I = 0,      /* %I: inputs, written by the core before each scan */
    CQ_AREA_Q = 1       /* %Q: outputs, read by the core after each scan */
} cq_area_t;

/* Channel flags. */
#define CQ_CH_INVERT    0x0001u   /* digital: the core inverts the value (active-low wiring) */
#define CQ_CH_SIGNED    0x0002u   /* analog: the raw value is signed (INT / DINT in the image) */

/*
 * Pin numbers are port-defined. tools/cq-board.js turns the pin name of
 * board.json into this number with the port's rule, e.g.
 *   ESP32-S3 / RP2350  "GPIO8" -> 8
 *   STM32              "PA3"   -> CQ_PIN_STM32('A', 3) = 3
 *   Linux              "gpiochip0/17" -> (0 << 8) | 17
 */
typedef uint16_t cq_pin_t;
#define CQ_PIN_NONE         0xFFFFu
#define CQ_PIN_STM32(port, n)   ((cq_pin_t)((((port) - 'A') << 4) | ((n) & 0x0F)))

typedef struct {
    uint8_t     kind;       /* cq_channel_kind_t */
    uint8_t     area;       /* cq_area_t */
    uint16_t    byte;       /* first byte of the channel in its area (%IW2 -> 4) */
    uint8_t     bit;        /* bit number 0..7 for DI / DO, 0 for analog */
    uint8_t     bytes;      /* 1 for DI / DO (one bit of that byte), 2 or 4 for analog */
    cq_pin_t    pin;        /* physical pin (see above) */
    uint8_t     unit;       /* analog: ADC / DAC / PWM unit number; 0 if unused */
    uint8_t     unit_ch;    /* analog: channel inside that unit (ADC1_CH3 -> unit 1, ch 3) */
    uint16_t    flags;      /* CQ_CH_* */
    uint16_t    filter_ms;  /* digital input filter asked for by the board (0 = none); the port
                               applies it if it can (CQ_CAP_DI_FILTER), otherwise it is ignored */
    int32_t     safe;       /* value driven on STOP, PLC error and power-up: 0/1 for DO,
                               raw counts for AO; ignored for inputs */
    int32_t     raw_min;    /* analog: raw range from board.json "raw": [min, max] */
    int32_t     raw_max;
    uint16_t    index;      /* position of this row in cq_board_t.channels */
    uint16_t    expander;   /* 0: an on-chip pin, read / driven by the port.
                               n > 0: the pin is pin `pin` of the I/O expander in row n - 1 of
                               cq_board_t.periphs (a CQ_PERIPH_IOEXP row), handled by the SDK's
                               expander driver (sdk/drivers), so the port never sees it. */
    const char *name;       /* "DI0", "AI3": for diagnostics and the IDE */
} cq_channel_t;

/* -------------------------------------------------------------- peripherals */

typedef enum {
    CQ_PERIPH_UART = 1,
    CQ_PERIPH_I2C  = 2,
    CQ_PERIPH_SPI  = 3,
    CQ_PERIPH_CAN  = 4,
    CQ_PERIPH_IOEXP = 5,    /* digital I/O expander on I2C or SPI (DI / DO rows point to it) */
    CQ_PERIPH_RTC  = 6,     /* calendar clock chip on I2C (cq_port_rtc_*) */
    CQ_PERIPH_NET  = 7,     /* IP interface (cq_port_net_*); `unit` is a cq_net_link_t */
    CQ_PERIPH_RGBLED = 8    /* WS2812-type RGB LEDs on one data pin (pins[0]); `address` = LED count
                               (cq_port_rgbled_write, FB_RGB_LED) */
} cq_periph_kind_t;

/* Link type of a CQ_PERIPH_NET row (in its `unit` field). */
typedef enum {
    CQ_NET_ETHERNET = 1,    /* on-chip MAC + PHY, or an SPI chip (`chip`, `bus`) */
    CQ_NET_WIFI     = 2,
    CQ_NET_USB_NCM  = 3     /* Ethernet over USB to the PC (the IDE link) */
} cq_net_link_t;

/* External chips the SDK has drivers for (cq_periph_t.chip). 0 = on-chip unit. */
typedef enum {
    CQ_CHIP_NONE      = 0,
    CQ_CHIP_TCA9555   = 1,  /* I2C, 16 I/O (also PCA9555 / PCA9535) */
    CQ_CHIP_MCP23017  = 2,  /* I2C, 16 I/O */
    CQ_CHIP_MCP23S17  = 3,  /* SPI, 16 I/O */
    CQ_CHIP_74HC165   = 4,  /* SPI shift register, 8 inputs per chip, chainable */
    CQ_CHIP_74HC595   = 5,  /* SPI shift register, 8 outputs per chip, chainable */
    CQ_CHIP_MCP2518FD = 6,  /* SPI CAN FD controller (a CQ_PERIPH_CAN row) */
    CQ_CHIP_W5500     = 7,  /* SPI Ethernet (a board.json "network" entry) */
    CQ_CHIP_RV3028    = 8,  /* I2C battery-backed RTC */
    CQ_CHIP_DS3231    = 9   /* I2C battery-backed RTC */
} cq_chip_t;

/* Pin slots of a peripheral (CQ_PIN_NONE if not wired).
 * On-chip units (bus = CQ_BUS_NONE):
 *   UART: [0] TX, [1] RX, [2] RTS or RS-485 DE/RE, [3] CTS
 *   I2C:  [0] SDA, [1] SCL
 *   SPI:  [0] SCK, [1] MOSI, [2] MISO (chip selects belong to the devices)
 *   CAN:  [0] TX, [1] RX, [2] transceiver standby (STB / S)
 * Chips on an SPI or I2C bus (`bus` = index of the bus row; `chip` says which):
 *   [0] CS (SPI only), [1] interrupt line, [2] reset or transceiver standby
 *   e.g. an MCP2518FD (CQ_PERIPH_CAN), a W5500 (CQ_PERIPH_NET), a TCA9555
 *   (CQ_PERIPH_IOEXP) or an RV-3028 (CQ_PERIPH_RTC).                       */
#define CQ_PERIPH_PINS 4
#define CQ_BUS_NONE    0xFFFFu

/* Peripheral flags. */
#define CQ_PERIPH_RS485     0x0001u   /* UART wired to an RS-485 transceiver */
#define CQ_PERIPH_TERM      0x0002u   /* bus termination resistor switchable by pin (board-specific) */
#define CQ_PERIPH_ISOLATED  0x0004u   /* galvanically isolated transceiver (information for the IDE) */
#define CQ_PERIPH_CAN_FD    0x0008u   /* this CAN channel is wired for CAN FD (controller and transceiver);
                                         the board author sets it, the port must offer CQ_CAP_CAN_FD */
#define CQ_PERIPH_CONSOLE   0x0010u   /* this UART is also the firmware's console (log): the port switches
                                         the log off while a program holds it (19.PLC SDK Plan.md, D2 / D5) */

typedef struct {
    uint8_t     kind;                   /* cq_periph_kind_t */
    uint8_t     unit;                   /* hardware unit: UART1 -> 1, TWAI0 -> 0 */
    uint16_t    index;                  /* position in cq_board_t.periphs; the ST FBs use it (PORT input) */
    cq_pin_t    pins[CQ_PERIPH_PINS];
    uint32_t    default_rate;           /* UART baud, CAN bit rate, SPI / I2C clock in Hz */
    uint16_t    flags;                  /* CQ_PERIPH_* */
    uint16_t    bus;                    /* index of the SPI / I2C row this device sits on, or CQ_BUS_NONE */
    uint16_t    chip;                   /* cq_chip_t; CQ_CHIP_NONE for an on-chip unit */
    uint16_t    address;                /* I2C address of the chip, or chips in an SPI chain */
    const char *name;                   /* "COM1", "RS485_1", "CAN1" */
} cq_periph_t;

/* -------------------------------------------------------------------- board */

typedef struct {
    uint16_t            abi;            /* CQ_PORT_ABI the table was generated for */
    const char         *name;           /* "hlpd-v1-esp32s3" */
    const char         *model;          /* "Qoence HLPD v1.0" */
    const char         *port;           /* "esp32s3": must match the port it is linked with */
    const cq_channel_t *channels;
    uint16_t            channel_count;
    const cq_periph_t  *periphs;
    uint16_t            periph_count;
    uint8_t             net_count;      /* CQ_PERIPH_NET rows; interface n = the n-th of them */
    uint16_t            image_i_bytes;  /* highest %I byte used + 1 */
    uint16_t            image_q_bytes;  /* highest %Q byte used + 1 */
    const char         *json;           /* the board.json text, sent to the IDE (cq.board) */
} cq_board_t;

/* The generated board file defines this object. */
extern const cq_board_t cq_board;

#ifdef __cplusplus
}
#endif
