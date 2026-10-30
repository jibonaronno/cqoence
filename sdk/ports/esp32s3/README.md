<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# The ESP32-S3 port

The CQOENCE SDK on the ESP32-S3 (ESP-IDF 6, FreeRTOS), used by the firmware in `espusbncm/`.
It is one ESP-IDF component, `cq_sdk/`:

| File | What |
|---|---|
| `cq_sdk/cq_port_esp32s3.c` | `cq_port.h` for the ESP32-S3 |
| `cq_sdk/include/cq_port_esp32s3.h` | the firmware gives the port its WebSocket broadcast |
| `cq_sdk/CMakeLists.txt` | builds `sdk/core`, `sdk/drivers`, `sdk/os/cq_os_freertos.c`, this port, the chosen board table and `sdk/js/host.js` |
| `cq_sdk/Kconfig` | menu "CQOENCE SDK": the hardware model (cQoence HLPD-V1 or HLPD-V2) |

The firmware keeps its own USB-NCM link and HTTP / WebSocket server; it passes every `/ws` message
to `cq_core_receive()` and starts the PLC with `cq_core_start(&cq_board)` (`main/tusb_ncm_main.c`).

## Pin maps

Which GPIO is which DI / DO / AI channel belongs to the hardware model (the board), not to this
port, so it is in the board's folder:

| Model | Pin map (with the DevKitC-1 header pins) | Source |
|---|---|---|
| cQoence HLPD-V1 | [`sdk/boards/hlpd-v1/PINOUT.md`](../../boards/hlpd-v1/PINOUT.md) | `sdk/boards/hlpd-v1/board.json` |
| cQoence HLPD-V2 | [`sdk/boards/hlpd-v2/PINOUT.md`](../../boards/hlpd-v2/PINOUT.md) | `sdk/boards/hlpd-v2/board.json` |

The `PINOUT.md` pages are generated from `board.json` by `node sdk/tools/cq-board.js`; edit the
`board.json`, never the page. The model is chosen in menuconfig (below).

## What the port does

| Group | ESP32-S3 |
|---|---|
| Digital I/O on GPIO | `driver/gpio.h`; outputs set to their safe level before they are switched to outputs |
| Digital I/O on expanders | `sdk/drivers/cq_ioexp.c` (TCA9555 / MCP23017) through the I2C functions below |
| Analog inputs | `esp_adc/adc_oneshot.h`, ADC1 (and ADC2), 12 dB attenuation, 12-bit raw (0..4095) |
| I2C | `driver/i2c_master.h`, one bus per I2C row of the board, devices by address |
| File store | LittleFS on the `plc` partition (1 MB), mounted at `/plc`; formatted on first use |
| NVRAM | an NVS blob, 4 KB (namespace `cq_nvram`) |
| Watchdog | the task watchdog on the PLC task only (not the idle tasks), 5 s, resets the chip on timeout |
| Reset reason | reported to the IDE on connect (`Last reset: …`) and by the port test kit |
| Calendar time | the system clock, unknown until set (the RV-3028 driver of HLPD-V2 comes later) |
| Random, restart, chip id | `esp_fill_random`, `esp_restart`, the eFuse MAC |
| UART, CAN, SPI, network interfaces, analog outputs | not yet (not in `cq_port_caps()`) |

## Build and flash

In `espusbncm/` with ESP-IDF 6 (the version in `dependencies.lock`):

```bash
cd jsengine/st-engine && npm run bundle && cd ../../espusbncm
```

```bash
idf.py menuconfig
```

In menuconfig: **ST PLC runtime → Run the PLC on the CQOENCE SDK** (on by default) and
**Component config → CQOENCE SDK (ESP32-S3 port) → Hardware model**.

```bash
idf.py build flash monitor
```

The partition table gained a `plc` partition (1 MB after `www`); `idf.py flash` writes it.

**Fallback:** switch **Run the PLC on the CQOENCE SDK** off to get the older runtime back
unchanged (`main/js_runtime.c`, no hardware I/O).

## What to check on the board

The boot log should show, in this order:

```
cq_port: JavaScript heap: 1024 KB in PSRAM
cq: st-runtime.js (... bytes) ran in ... ms
cq: cq-sdk.js (... bytes) ran in ... ms
cq: host.js (... bytes) ran in ... ms
cq: PLC ready: cQoence HLPD-V1 (hlpd-v1) on ESP32-S3
```

Then, from the repository root on the PC connected over USB:

```bash
node sdk/tools/cq-port-test.js --url ws://192.168.20.1/ws
```

With a wire from an output to an input (e.g. DO0 to DI0), also:

```bash
node sdk/tools/cq-port-test.js --url ws://192.168.20.1/ws --loopback DO0=DI0
```

In the IDE (http://192.168.20.1/ide/) the toolbar shows the model, locked while connected; the
Ladder tab's I/O view shows the real pins.

## Bring-up notes

The problems met on the first real board and their causes (stale CMake cache, Windows file locks,
a file missing from `www`, too few sockets, reboots while serving the IDE page, a JerryScript
UTF-8 bug) are in `BRINGUP.md`, with how to debug the next one.

## Status

Written for ESP-IDF 6 and checked on a PC against stand-in headers only: this repository's build
container cannot download ESP-IDF. The expander driver and the core's scan I/O are tested on the
PC against simulated TCA9555 chips (`sdk/drivers/test/`). The first real build may need small API
fixes; please report the compiler messages.
