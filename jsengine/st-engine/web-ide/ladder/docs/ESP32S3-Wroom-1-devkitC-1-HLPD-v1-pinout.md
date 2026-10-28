# Qoence HLPD v1.0: pinout on the ESP32-S3-WROOM-1 DevKitC-1

**Generated, do not edit:** written by `tools/ladder-pinout.js` from the I/O profile
`web-ide/ladder/io-profiles/esp32s3-devkitc-1.js`. To change the pinout, edit the profile and run
`node tools/ladder-pinout.js` (from `jsengine/st-engine/`); `npm test` fails while this page is
out of date.

> **For information only.** This is the current layout of the HLPD v1 model. It may change for
> new features: the hardware layer is kept abstract, and the ladder file never holds pins (only PLC
> addresses such as `%IX0.0`), so a new layout is a new or changed profile file, not a change to
> programs. The IDE uses this map for the I/O panel, address suggestions and the simulator; the
> firmware (`espusbncm/`) does not drive these GPIOs yet: that is part of the v1.1 hardware
> integration.

- **Board:** ESP32-S3-WROOM-1 DevKitC-1, board v1.1 (profile id `esp32s3-devkitc-1`).
- **I/O:** 8 digital inputs, 10 digital outputs, 6 analog inputs.
- **Logic level:** the ESP32-S3 pins are 3.3 V. A PLC input or output stage (24 V signals, relays,
  optocouplers, transistor drivers) has to sit between the field wiring and these pins.

## Digital inputs

| Channel | PLC address | GPIO | Process image |
|---|---|---|---|
| DI0 | `%IX0.0` | 8 | %I byte 0 bit 0 (word 0 bit 0) |
| DI1 | `%IX0.1` | 9 | %I byte 0 bit 1 (word 0 bit 1) |
| DI2 | `%IX0.2` | 10 | %I byte 0 bit 2 (word 0 bit 2) |
| DI3 | `%IX0.3` | 11 | %I byte 0 bit 3 (word 0 bit 3) |
| DI4 | `%IX0.4` | 12 | %I byte 0 bit 4 (word 0 bit 4) |
| DI5 | `%IX0.5` | 13 | %I byte 0 bit 5 (word 0 bit 5) |
| DI6 | `%IX0.6` | 14 | %I byte 0 bit 6 (word 0 bit 6) |
| DI7 | `%IX0.7` | 15 | %I byte 0 bit 7 (word 0 bit 7) |

## Digital outputs

| Channel | PLC address | GPIO | Process image |
|---|---|---|---|
| DO0 | `%QX0.0` | 16 | %Q byte 0 bit 0 (word 0 bit 0) |
| DO1 | `%QX0.1` | 17 | %Q byte 0 bit 1 (word 0 bit 1) |
| DO2 | `%QX0.2` | 18 | %Q byte 0 bit 2 (word 0 bit 2) |
| DO3 | `%QX0.3` | 21 | %Q byte 0 bit 3 (word 0 bit 3) |
| DO4 | `%QX0.4` | 39 | %Q byte 0 bit 4 (word 0 bit 4) |
| DO5 | `%QX0.5` | 40 | %Q byte 0 bit 5 (word 0 bit 5) |
| DO6 | `%QX0.6` | 41 | %Q byte 0 bit 6 (word 0 bit 6) |
| DO7 | `%QX0.7` | 42 | %Q byte 0 bit 7 (word 0 bit 7) |
| DO8 | `%QX1.0` | 47 | %Q byte 1 bit 0 (word 0 bit 8) |
| DO9 | `%QX1.1` | 48 | %Q byte 1 bit 1 (word 0 bit 9) |

- **Board v1.0:** GPIO48 also drives the on-board RGB LED there, so DO9 would light it. Board v1.1
  moved the LED to GPIO38.

## Analog inputs

All on **ADC1**: ADC2 cannot be used while Wi-Fi is running. Raw values are 12-bit.

| Channel | PLC address | GPIO | ADC channel | Raw range | Process image |
|---|---|---|---|---|---|
| AI0 | `%IW2` | 1 | ADC1_CH0 | 0..4095 | %I word 2 (bytes 4–5) |
| AI1 | `%IW3` | 2 | ADC1_CH1 | 0..4095 | %I word 3 (bytes 6–7) |
| AI2 | `%IW4` | 4 | ADC1_CH3 | 0..4095 | %I word 4 (bytes 8–9) |
| AI3 | `%IW5` | 5 | ADC1_CH4 | 0..4095 | %I word 5 (bytes 10–11) |
| AI4 | `%IW6` | 6 | ADC1_CH5 | 0..4095 | %I word 6 (bytes 12–13) |
| AI5 | `%IW7` | 7 | ADC1_CH6 | 0..4095 | %I word 7 (bytes 14–15) |

## Process image layout

| Area | Bytes | Holds |
|---|---|---|
| %I | 0–3 (`%IX0.0`–`%IX3.7`) | digital inputs: room for 32, 8 used (byte 0) |
| %I | 4–15 (`%IW2`–`%IW7`) | analog inputs, one 16-bit word each |
| %Q | 0–1 (`%QX0.0`–`%QX1.7`) | digital outputs: 10 used (`%QX0.0`–`%QX1.1`) |

Words are 16 bits, little-endian: byte 0 is the low byte of word 0, so `%QX1.1` is bit 9 of
`%QW0`. The analog words start at `%IW2`, after the 4 bytes kept for digital inputs, so the two
never overlap.

## Pins kept free, and why

| GPIO | Why |
|---|---|
| 19, 20 | Native USB (D− / D+): the USB-NCM link to the IDE |
| 43, 44 | UART0 TX / RX: the serial console |
| 0, 3, 45, 46 | Strapping pins: they set the boot mode, so the PLC must not drive them at reset |
| 35, 36, 37 | Octal PSRAM on the N8R8 / N16R8 modules |
| 38 | The on-board RGB LED (board v1.1; on v1.0 it is GPIO48) |

- **GPIO39–42** are the JTAG pins; they are used as outputs here because JTAG goes over USB.
- **Unused header pins:** none: every GPIO on the headers is either used above or reserved. More I/O for later
  features would come from a reserved pin that a feature does not need (for example the RGB LED's
  GPIO38 or the console's GPIO43 / 44), or from an expansion bus (I²C, SPI, Modbus RTU on a UART).

## Pin headers of the DevKitC-1 v1.1

Pin 1 is at the antenna end of each header. Header positions are from Espressif's DevKitC-1 v1.1
user guide and were not re-checked when this page was generated: check them against your board's
silkscreen.

### J1 (left header)

| Pin | Name | HLPD use |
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

| Pin | Name | HLPD use |
|---|---|---|
| 1 | GND | power |
| 2 | GPIO43 | reserved: UART0 TX / RX |
| 3 | GPIO44 | reserved: UART0 TX / RX |
| 4 | GPIO1 | AI0 (%IW2) |
| 5 | GPIO2 | AI1 (%IW3) |
| 6 | GPIO42 | DO7 (%QX0.7) |
| 7 | GPIO41 | DO6 (%QX0.6) |
| 8 | GPIO40 | DO5 (%QX0.5) |
| 9 | GPIO39 | DO4 (%QX0.4) |
| 10 | GPIO38 | reserved: The on-board RGB LED (board v1.1; on v1.0 it is GPIO48) |
| 11 | GPIO37 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 12 | GPIO36 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 13 | GPIO35 | reserved: Octal PSRAM on the N8R8 / N16R8 modules |
| 14 | GPIO0 | reserved: Strapping pins |
| 15 | GPIO45 | reserved: Strapping pins |
| 16 | GPIO48 | DO9 (%QX1.1) |
| 17 | GPIO47 | DO8 (%QX1.0) |
| 18 | GPIO21 | DO3 (%QX0.3) |
| 19 | GPIO20 | reserved: Native USB (D− / D+) |
| 20 | GPIO19 | reserved: Native USB (D− / D+) |
| 21 | GND | power |
| 22 | GND | power |
