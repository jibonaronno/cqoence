<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# cQoence HLPD-V2: pinout

**Generated, do not edit:** written by `sdk/tools/cq-board.js` from `sdk/boards/hlpd-v2/board.json`. To change
the pinout, edit that file and run `node sdk/tools/cq-board.js` (from the repository root);
`npm test` (in `jsengine/st-engine`) fails while this page is out of date.

> **For information only.** The ladder and ST programs never hold pins, only PLC addresses such as
> `%IX0.0`, so a new layout is a changed board file, not a change to programs.

- **Model:** cQoence HLPD-V2 (`hlpd-v2`): ESP32-S3, 2×RS-485, 2×CAN, Ethernet, Wi-Fi, RTC.
- **Processor:** ESP32-S3-WROOM-1 (N16R8). Port: `esp32s3`.
- **I/O:** 8 digital inputs, 10 digital outputs, 6 analog inputs, 0 analog outputs.
- PROPOSED pin map (2026-10-29), to be confirmed against the schematic before the PCB is made.
- Same PLC addresses as HLPD-V1 (8 DI, 10 DO, 6 AI), so programs move between the two unchanged.
- DI and DO are on two TCA9555 I/O expanders on I2C0; the analog inputs stay on ADC1 GPIOs (ADC2 cannot be used while Wi-Fi runs).
- Expander inputs are refreshed between scans, so they can be up to one scan older than GPIO inputs.
- Both RS-485 ports and both CAN ports are galvanically isolated; bus termination is set by jumpers on the board.
- CAN1 is the ESP32-S3's own TWAI controller (classic CAN only); CAN2 is an MCP2518FD on SPI2 (CAN FD).
- The W5500 Ethernet chip and the MCP2518FD share SPI2, each with its own chip select.
- The RV-3028 RTC keeps the calendar time from a battery or supercap.

## Digital inputs

| Channel | PLC address | Pin | Process image |
|---|---|---|---|
| DI0 | `%IX0.0` | EXP_DI P00 | %I byte 0 bit 0 (word 0 bit 0) |
| DI1 | `%IX0.1` | EXP_DI P01 | %I byte 0 bit 1 (word 0 bit 1) |
| DI2 | `%IX0.2` | EXP_DI P02 | %I byte 0 bit 2 (word 0 bit 2) |
| DI3 | `%IX0.3` | EXP_DI P03 | %I byte 0 bit 3 (word 0 bit 3) |
| DI4 | `%IX0.4` | EXP_DI P04 | %I byte 0 bit 4 (word 0 bit 4) |
| DI5 | `%IX0.5` | EXP_DI P05 | %I byte 0 bit 5 (word 0 bit 5) |
| DI6 | `%IX0.6` | EXP_DI P06 | %I byte 0 bit 6 (word 0 bit 6) |
| DI7 | `%IX0.7` | EXP_DI P07 | %I byte 0 bit 7 (word 0 bit 7) |

## Digital outputs

| Channel | PLC address | Pin | Safe value | Process image |
|---|---|---|---|---|
| DO0 | `%QX0.0` | EXP_DO P00 | FALSE | %Q byte 0 bit 0 (word 0 bit 0) |
| DO1 | `%QX0.1` | EXP_DO P01 | FALSE | %Q byte 0 bit 1 (word 0 bit 1) |
| DO2 | `%QX0.2` | EXP_DO P02 | FALSE | %Q byte 0 bit 2 (word 0 bit 2) |
| DO3 | `%QX0.3` | EXP_DO P03 | FALSE | %Q byte 0 bit 3 (word 0 bit 3) |
| DO4 | `%QX0.4` | EXP_DO P04 | FALSE | %Q byte 0 bit 4 (word 0 bit 4) |
| DO5 | `%QX0.5` | EXP_DO P05 | FALSE | %Q byte 0 bit 5 (word 0 bit 5) |
| DO6 | `%QX0.6` | EXP_DO P06 | FALSE | %Q byte 0 bit 6 (word 0 bit 6) |
| DO7 | `%QX0.7` | EXP_DO P07 | FALSE | %Q byte 0 bit 7 (word 0 bit 7) |
| DO8 | `%QX1.0` | EXP_DO P10 | FALSE | %Q byte 1 bit 0 (word 0 bit 8) |
| DO9 | `%QX1.1` | EXP_DO P11 | FALSE | %Q byte 1 bit 1 (word 0 bit 9) |

## Analog inputs

| Channel | PLC address | Pin | ADC channel | Raw range | Process image |
|---|---|---|---|---|---|
| AI0 | `%IW2` | GPIO1 | ADC1_CH0 | 0..4095 | %I word 2 (bytes 4–5) |
| AI1 | `%IW3` | GPIO2 | ADC1_CH1 | 0..4095 | %I word 3 (bytes 6–7) |
| AI2 | `%IW4` | GPIO4 | ADC1_CH3 | 0..4095 | %I word 4 (bytes 8–9) |
| AI3 | `%IW5` | GPIO5 | ADC1_CH4 | 0..4095 | %I word 5 (bytes 10–11) |
| AI4 | `%IW6` | GPIO6 | ADC1_CH5 | 0..4095 | %I word 6 (bytes 12–13) |
| AI5 | `%IW7` | GPIO7 | ADC1_CH6 | 0..4095 | %I word 7 (bytes 14–15) |

## Process image

| Area | Holds |
|---|---|
| %I | 8 digital inputs in byte 0; 6 analog inputs in words 2–7 |
| %Q | 10 digital outputs in bytes 0–1 |

Words are 16 bits, little-endian: byte 0 is the low byte of word 0, so `%QX1.1` is bit 9 of `%QW0`.

## Peripherals

| Name | Kind | Details | Pins |
|---|---|---|---|
| I2C0 | I2C | unit 0, 400 kHz | SDA GPIO8, SCL GPIO9 |
| EXP_DI | IOEXP | TCA9555, on I2C0 at 0x20 | INT GPIO10 |
| EXP_DO | IOEXP | TCA9555, on I2C0 at 0x21 | – |
| RTC | RTC | RV3028, on I2C0 at 0x52 | – |
| SPI2 | SPI | unit 2, 20 MHz | SCK GPIO12, MOSI GPIO11, MISO GPIO13 |
| RS485_1 | UART | unit 1, 19200 baud, RS-485, isolated | TX GPIO17, RX GPIO18, DE GPIO41 |
| RS485_2 | UART | unit 2, 19200 baud, RS-485, isolated | TX GPIO38, RX GPIO48, DE GPIO42 |
| CAN1 | CAN | unit 0, 250 kbit/s, isolated | TX GPIO39, RX GPIO40 |
| CAN2 | CAN | MCP2518FD, on SPI2, 250 kbit/s, CAN FD, isolated | CS GPIO21, INT GPIO47 |

## Network interfaces

| Name | Link | Details | Pins |
|---|---|---|---|
| USB0 | usb-ncm | static 192.168.20.1/24 | – |
| WLAN0 | wifi | DHCP | – |
| ETH0 | ethernet | W5500, on SPI2, DHCP | CS GPIO14, INT GPIO15, RST GPIO16 |

## Pins kept free, and why

| Pins | Why |
|---|---|
| GPIO19, GPIO20 | Native USB (D− / D+): the USB-NCM link to the IDE |
| GPIO43, GPIO44 | UART0 TX / RX: the serial console |
| GPIO0, GPIO3, GPIO45, GPIO46 | Strapping pins: they set the boot mode, so the PLC must not drive them at reset |
| GPIO26, GPIO27, GPIO28, GPIO29, GPIO30, GPIO31, GPIO32, GPIO33, GPIO34 | Not on the WROOM-1 module's pads: the in-package SPI flash / PSRAM |
| GPIO35, GPIO36, GPIO37 | Octal PSRAM on the N8R8 / N16R8 modules |

**Unused pins:** none.
