<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# cQoence HLPD-V1: pinout

**Generated, do not edit:** written by `sdk/tools/cq-board.js` from `sdk/boards/hlpd-v1/board.json`. To change
the pinout, edit that file and run `node sdk/tools/cq-board.js` (from the repository root);
`npm test` (in `jsengine/st-engine`) fails while this page is out of date.

> **For information only.** The ladder and ST programs never hold pins, only PLC addresses such as
> `%IX0.0`, so a new layout is a changed board file, not a change to programs.

- **Model:** cQoence HLPD-V1 (`hlpd-v1`): ESP32-S3, I/O only.
- **Processor:** ESP32-S3-WROOM-1 (N16R8 / N8R8), on the ESP32-S3-DevKitC-1 v1.0 (RGB LED on GPIO48). Port: `esp32s3`.
- **I/O:** 8 digital inputs, 10 digital outputs, 6 analog inputs, 0 analog outputs.
- The simple I/O-only board: every channel on a GPIO of the DevKitC-1, no field bus.
- UART0 (GPIO43 TX, GPIO44 RX) is the firmware console and can also be used by FB_UART_PORT: the log stops while a program holds it, and the ROM boot loader still prints its start-up text at every reset.
- GPIO39–42 are the JTAG pins; they are used as outputs here because JTAG goes over USB.
- Analog inputs are all on ADC1: ADC2 cannot be used while Wi-Fi runs. Raw values are 12-bit.
- RGB0 is the on-board RGB LED (a WS2812-type LED) on GPIO48 of the DevKitC-1 v1.0, driven by FB_RGB_LED; DO9 is on GPIO38. On board v1.1 the LED is on GPIO38: swap the two pins (RGB0 data GPIO38, DO9 GPIO48) in this file. On some DevKitC-1 clones the LED's data line goes through a solder jumper marked RGB next to the LED: bridge it, or the LED stays dark although FB_RGB_LED reports OK.

## Digital inputs

| Channel | PLC address | Pin | Process image |
|---|---|---|---|
| DI0 | `%IX0.0` | GPIO8 | %I byte 0 bit 0 (word 0 bit 0) |
| DI1 | `%IX0.1` | GPIO9 | %I byte 0 bit 1 (word 0 bit 1) |
| DI2 | `%IX0.2` | GPIO10 | %I byte 0 bit 2 (word 0 bit 2) |
| DI3 | `%IX0.3` | GPIO11 | %I byte 0 bit 3 (word 0 bit 3) |
| DI4 | `%IX0.4` | GPIO12 | %I byte 0 bit 4 (word 0 bit 4) |
| DI5 | `%IX0.5` | GPIO13 | %I byte 0 bit 5 (word 0 bit 5) |
| DI6 | `%IX0.6` | GPIO14 | %I byte 0 bit 6 (word 0 bit 6) |
| DI7 | `%IX0.7` | GPIO15 | %I byte 0 bit 7 (word 0 bit 7) |

## Digital outputs

| Channel | PLC address | Pin | Safe value | Process image |
|---|---|---|---|---|
| DO0 | `%QX0.0` | GPIO16 | FALSE | %Q byte 0 bit 0 (word 0 bit 0) |
| DO1 | `%QX0.1` | GPIO17 | FALSE | %Q byte 0 bit 1 (word 0 bit 1) |
| DO2 | `%QX0.2` | GPIO18 | FALSE | %Q byte 0 bit 2 (word 0 bit 2) |
| DO3 | `%QX0.3` | GPIO21 | FALSE | %Q byte 0 bit 3 (word 0 bit 3) |
| DO4 | `%QX0.4` | GPIO39 | FALSE | %Q byte 0 bit 4 (word 0 bit 4) |
| DO5 | `%QX0.5` | GPIO40 | FALSE | %Q byte 0 bit 5 (word 0 bit 5) |
| DO6 | `%QX0.6` | GPIO41 | FALSE | %Q byte 0 bit 6 (word 0 bit 6) |
| DO7 | `%QX0.7` | GPIO42 | FALSE | %Q byte 0 bit 7 (word 0 bit 7) |
| DO8 | `%QX1.0` | GPIO47 | FALSE | %Q byte 1 bit 0 (word 0 bit 8) |
| DO9 | `%QX1.1` | GPIO38 | FALSE | %Q byte 1 bit 1 (word 0 bit 9) |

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
| UART0 | UART | unit 0, 115200 baud, shared with the console: the log stops while a program uses it | TX GPIO43, RX GPIO44 |
| RGB0 | RGBLED | 1 × WS2812-type RGB LED (FB_RGB_LED) | DATA GPIO48 |

## Network interfaces

| Name | Link | Details | Pins |
|---|---|---|---|
| USB0 | usb-ncm | static 192.168.20.1/24 | – |

## Pins kept free, and why

| Pins | Why |
|---|---|
| GPIO19, GPIO20 | Native USB (D− / D+): the USB-NCM link to the IDE |
| GPIO0, GPIO3, GPIO45, GPIO46 | Strapping pins: they set the boot mode, so the PLC must not drive them at reset |
| GPIO26, GPIO27, GPIO28, GPIO29, GPIO30, GPIO31, GPIO32, GPIO33, GPIO34 | Not on the WROOM-1 module's pads: the in-package SPI flash / PSRAM |
| GPIO35, GPIO36, GPIO37 | Octal PSRAM on the N8R8 / N16R8 modules |

**Unused pins:** none.

## Pin headers of the ESP32-S3-DevKitC-1 v1.0 (RGB LED on GPIO48)

Pin 1 is at the antenna end of each header. Header positions are from Espressif's DevKitC-1 v1.1 user guide and were not re-checked: check them against your board's silkscreen.

### J1 (left header)

| Pin | Name | Use |
|---|---|---|
| 1 | 3V3 | power |
| 2 | 3V3 | power |
| 3 | RST | board reset (EN) |
| 4 | GPIO4 | AI2 (%IW4) |
| 5 | GPIO5 | AI3 (%IW5) |
| 6 | GPIO6 | AI4 (%IW6) |
| 7 | GPIO7 | AI5 (%IW7) |
| 8 | GPIO15 | DI7 (%IX0.7) |
| 9 | GPIO16 | DO0 (%QX0.0) |
| 10 | GPIO17 | DO1 (%QX0.1) |
| 11 | GPIO18 | DO2 (%QX0.2) |
| 12 | GPIO8 | DI0 (%IX0.0) |
| 13 | GPIO3 | reserved: Strapping pins |
| 14 | GPIO46 | reserved: Strapping pins |
| 15 | GPIO9 | DI1 (%IX0.1) |
| 16 | GPIO10 | DI2 (%IX0.2) |
| 17 | GPIO11 | DI3 (%IX0.3) |
| 18 | GPIO12 | DI4 (%IX0.4) |
| 19 | GPIO13 | DI5 (%IX0.5) |
| 20 | GPIO14 | DI6 (%IX0.6) |
| 21 | 5V | power |
| 22 | GND | power |

### J3 (right header)

| Pin | Name | Use |
|---|---|---|
| 1 | GND | power |
| 2 | GPIO43 | UART0 TX |
| 3 | GPIO44 | UART0 RX |
| 4 | GPIO1 | AI0 (%IW2) |
| 5 | GPIO2 | AI1 (%IW3) |
| 6 | GPIO42 | DO7 (%QX0.7) |
| 7 | GPIO41 | DO6 (%QX0.6) |
| 8 | GPIO40 | DO5 (%QX0.5) |
| 9 | GPIO39 | DO4 (%QX0.4) |
| 10 | GPIO38 | DO9 (%QX1.1) |
| 11 | GPIO37 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 12 | GPIO36 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 13 | GPIO35 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 14 | GPIO0 | reserved: Strapping pins |
| 15 | GPIO45 | reserved: Strapping pins |
| 16 | GPIO48 | RGB0 DATA |
| 17 | GPIO47 | DO8 (%QX1.0) |
| 18 | GPIO21 | DO3 (%QX0.3) |
| 19 | GPIO20 | reserved: Native USB (D− / D+) |
| 20 | GPIO19 | reserved: Native USB (D− / D+) |
| 21 | GND | power |
| 22 | GND | power |
