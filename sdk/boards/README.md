<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# Hardware models: board files

One folder per hardware model, with one hand-written file, `board.json`. Everything else is
generated from it by `sdk/tools/cq-board.js` (run from the repository root):

| Generated file | Used by |
|---|---|
| `<id>/board.c` | the firmware: the board table (`cq_board`, `sdk/include/cq_types.h`) |
| `<id>/PINOUT.md` | people wiring or checking the board |
| `jsengine/st-engine/web-ide/ladder/io-profiles/hardware-models.js` | the IDE: the toolbar's model list, the I/O view, addresses, the simulator |

```bash
node sdk/tools/cq-board.js
```

```bash
node sdk/tools/cq-board.js --check
```

The first checks every board and writes the files; `--check` only reports what is out of date.
`npm test` (in `jsengine/st-engine`) fails while a generated file is out of date. A **planned**
model gets only its IDE entry (listed greyed, never selected).

## The models

| Folder | Model | Processor | Status |
|---|---|---|---|
| `hlpd-v1` | cQoence HLPD-V1 | ESP32-S3 (DevKitC-1) | available: I/O only |
| `hlpd-v2` | cQoence HLPD-V2 | ESP32-S3 | available, **pin map proposed**: 2 × RS-485, 2 × CAN, Ethernet, Wi-Fi, RTC; DI / DO on TCA9555 expanders |
| `hlpd-v3` | cQoence HLPD-V3 | STM32 | planned |
| `hlpd-v4` | cQoence HLPD-V4 | RP2350 | planned |
| `hlpd-v5` | cQoence HLPD-V5 | Linux SBC | planned |

## `board.json`, format 1

```json
{
  "format": "cq-board",
  "version": 1,
  "board": "hlpd-v2",
  "model": "cQoence HLPD-V2",
  "summary": "ESP32-S3, 2×RS-485, 2×CAN, Ethernet, Wi-Fi, RTC",
  "status": "available",
  "port": "esp32s3",
  "processor": "ESP32-S3-WROOM-1 (N16R8)",
  "notes": ["…"],
  "reserved": [ { "pins": ["GPIO19", "GPIO20"], "why": "Native USB: the USB-NCM link to the IDE" } ],
  "digitalInputs":  [ { "name": "DI0", "address": "%IX0.0", "expander": "EXP_DI", "pin": "P00" } ],
  "digitalOutputs": [ { "name": "DO0", "address": "%QX0.0", "expander": "EXP_DO", "pin": "P00", "safe": false } ],
  "analogInputs":   [ { "name": "AI0", "address": "%IW2", "pin": "GPIO1", "adc": "ADC1_CH0", "raw": [0, 4095] } ],
  "analogOutputs":  [],
  "peripherals": [
    { "name": "I2C0", "kind": "i2c", "unit": 0, "sda": "GPIO8", "scl": "GPIO9", "rate": 400000 },
    { "name": "EXP_DI", "kind": "ioexp", "chip": "TCA9555", "bus": "I2C0", "address": 32, "int": "GPIO10" },
    { "name": "RS485_1", "kind": "uart", "unit": 1, "tx": "GPIO17", "rx": "GPIO18", "de": "GPIO41",
      "rs485": true, "isolated": true, "rate": 19200 },
    { "name": "CAN2", "kind": "can", "chip": "MCP2518FD", "bus": "SPI2", "cs": "GPIO21", "int": "GPIO47",
      "fd": true, "isolated": true, "rate": 250000 }
  ],
  "network": [
    { "name": "USB0", "link": "usb-ncm", "ipv4": "192.168.20.1/24" },
    { "name": "ETH0", "link": "ethernet", "chip": "W5500", "bus": "SPI2", "cs": "GPIO14", "int": "GPIO15", "rst": "GPIO16", "dhcp": true }
  ]
}
```

### Top level

| Key | Required | Rule |
|---|---|---|
| `format`, `version` | yes | `"cq-board"`, `1` |
| `board` | yes | id `[a-z0-9-]+`, equal to the folder name; the IDE and the files use it (`meta.hardware`) |
| `model` | yes | display name, e.g. `cQoence HLPD-V2` (the CQOENCE name is a trademark: developer boards use their own names, see `TRADEMARKS.md`) |
| `summary`, `processor` | yes | one line each, shown in the IDE's model list and on the pinout page |
| `status` | yes | `available`, or `planned` (listed greyed in the IDE; may have no channels) |
| `port` | yes | `esp32s3`, `stm32`, `rp2350` or `posix`: decides the pin names and on-chip units |
| `carrier`, `notes`, `aliases`, `reserved`, `headers`, `headersNote` | no | the dev board it sits on; notes for the pinout page; older IDE ids that mean this model; pins that must stay free and why; header pin lists for the pinout page |

### Pin names, by port

| Port | Pins | ADC (`adc`) | On-chip units (`unit`) |
|---|---|---|---|
| `esp32s3` | `GPIO0`…`GPIO21`, `GPIO26`…`GPIO48` | `ADC1_CHn` = GPIO n+1, `ADC2_CHn` = GPIO n+11 (checked) | UART 0–2, I2C 0–1, SPI 2–3, CAN (TWAI) 0 |
| `rp2350` | `GPIO0`…`GPIO47` | `ADCn` = GPIO 40+n (RP2350B) | UART 0–1, I2C 0–1, SPI 0–1, no CAN |
| `stm32` | `PA0`…`PK15` | `ADCn_INm` | UART 1–10, I2C 1–4, SPI 1–6, CAN 1–3 |
| `posix` | `gpiochipN/L` (Linux GPIO), `SIMn` (PC simulation) | `iio:deviceN/in_voltageM_raw` | any number |

### Channels

`digitalInputs`, `digitalOutputs`, `analogInputs`, `analogOutputs`: lists of channels.

| Key | Rule |
|---|---|
| `name` | unique on the board (also among peripherals), e.g. `DI0` |
| `address` | `%IXb.n` for DI, `%QXb.n` for DO, `%IWn` for AI, `%QWn` for AO; no two channels may overlap |
| `pin` | a pin of the port, or with `expander`, a pin of that chip (`TCA9555`: `P00`…`P17`; `MCP23017` / `MCP23S17`: `GPA0`…`GPB7`; `74HC165` / `74HC595`: `Q0`…`Q63`) |
| `expander` | name of an `ioexp` peripheral (DI / DO only) |
| `invert` | DI / DO: active-low wiring, the core inverts |
| `filterMs` | DI: input filter, 0–1000 ms |
| `safe` | DO: `true` / `false`, AO: raw counts. Driven on STOP, PLC error and power-up (default off / 0) |
| `adc`, `raw` | AI: the ADC channel, and `[min, max]` raw counts (AO: `raw` too) |

### Peripherals and network interfaces

| Kind | Keys |
|---|---|
| `uart` | `unit`, `tx`, `rx`, `de` (RS-485 driver enable, or RTS), `cts`, `rs485`, `isolated`, `rate` (baud), `console` (also the firmware's log: shared, see HLPD-V1's `UART0`) |
| `rgbled` | `data` (the pin), `count` (LEDs on the line, default 1): WS2812-type RGB LEDs for `FB_RGB_LED` |
| `i2c` | `unit`, `sda`, `scl`, `rate` (Hz) |
| `spi` | `unit`, `sck`, `mosi`, `miso`, `rate` (Hz) |
| `can` | on-chip: `unit`, `tx`, `rx`, `stb`; on SPI: `chip` (`MCP2518FD`), `bus`, `cs`, `int`; and `fd` (CAN FD, only where the controller can), `isolated`, `rate` (bit/s) |
| `ioexp` | `chip` (`TCA9555`, `MCP23017`, `MCP23S17`, `74HC165`, `74HC595`), `bus`, `address` (I2C) or `cs` (SPI), `int` |
| `rtc` | `chip` (`RV3028`, `DS3231`), `bus`, `address` |
| `network[]` | `name`, `link` (`usb-ncm`, `wifi`, `ethernet`), for an SPI chip `chip` (`W5500`), `bus`, `cs`, `int`, `rst`; `ipv4` (default static address) or `dhcp` |

Chips on a bus name the bus row (`"bus": "I2C0"`); I2C addresses must be unique per bus and SPI
chips need a chip select. A pin can be used only once on the whole board, and never if it is in
`reserved`.
