<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# The PC port (`posix`)

A CQOENCE PLC running on a Linux PC: the real C core (`sdk/core`), the real JerryScript engine
and the real web IDE, with **simulated pins**. It emulates one hardware model, chosen when you
build it, and reports that model to the IDE, which selects it by itself.

Use it to develop without hardware, to test the SDK, and as the starting point of the embedded
Linux port (HLPD-V5: the same core, with real GPIO instead of simulated pins).

## Build and run

From this folder (`sdk/ports/posix`). Needs `gcc` and `make`; the engine bundles must exist
(`npm run bundle` in `jsengine/st-engine`).

```bash
make
```

```bash
make BOARD=hlpd-v2
```

```bash
./build/hlpd-v1/cq-plc
```

The first `make` compiles JerryScript's `jerry-core` once (a few seconds), shared by every model.
Then open **http://localhost:8080/ide/**: the IDE connects to the PC port as a device ("Target:
Device"), shows the model in the toolbar (locked while connected) and runs programs on it.

| Option | Default |
|---|---|
| `--http PORT` | `8080` |
| `--data DIR` | `cq-plc-data` (PLC files in `DIR/files`, NVRAM in `DIR/nvram.bin`) |
| `--web DIR` | the repository's `jsengine/st-engine/web-ide` |
| `--engine DIR` | the repository's `jsengine/st-engine/dist` (`st-runtime.js`, `cq-sdk.js`) |
| `--host FILE` | the repository's `sdk/js/host.js` |
| `--uart-loopback` | off: every UART receives what it sends (tests) |
| `--no-uart NAME` | none: NAME is unavailable, like a firmware that keeps it for the console (menuconfig `CQ_UART0_PLC` off); the IDE warns, `FB_UART_PORT` answers `ERR = 2` |

## The console: simulated inputs and outputs

Type in the terminal where `cq-plc` runs:

| Command | Does |
|---|---|
| `DI0=1` | set a digital input (`1` / `0`) |
| `AI0=2048` | set an analog input (raw counts) |
| `show` | list every channel and its value |
| `help`, `quit` | |

Every output change is printed, e.g. `OUT DO3=1`. On STOP and on a PLC error the outputs go to
their safe values, so you see `OUT DO3=0`.

## What it offers

| Group | PC port |
|---|---|
| Digital / analog I/O | simulated, every channel of the model (also those on I/O expanders) |
| Link to the IDE | HTTP + WebSocket (`ws_server.c`), any number of IDE windows |
| File store | a directory, 1 MB like the planned `plc` partition; rename is atomic |
| NVRAM | `nvram.bin`, 8 KB |
| Calendar time | the PC's clock (`cq_port_rtc_set` keeps an offset, the PC clock is not changed) |
| Random | `/dev/urandom` |
| Watchdog | a thread: if the PLC task stops feeding it for 5 s, the program prints it and exits |
| UARTs (`FB_UART_PORT`) | every UART of the model is a **pseudo-terminal** while a program holds it: the port prints `UART UART0 is /dev/pts/5, also cq-plc-data/UART0`; connect a terminal program to it (`picocom cq-plc-data/UART0`). The baud rate is only recorded |
| Device configuration | `device-config.json` in `DIR/files`; the NVRAM copy of the network settings in `nvram.bin`. At start the port prints the settings a real board would bring up (`Network USB0: static 192.168.40.1/24 (device configuration)`); the PC keeps its own network |
| RGB LEDs (`FB_RGB_LED`) | simulated: the colour is printed when it changes, e.g. `RGB RGB0=#004000` (`#000000` = off) |
| Restart | "Apply and restart" in the IDE runs the program again in the same process |
| CAN, SPI, I2C, IP interfaces | not offered (not in `cq_port_caps()`) |

## Testing a port

`sdk/tools/cq-port-test.js` checks a device over the IDE protocol. With `--pc` it starts this
port itself and also checks the I/O through the console:

```bash
node sdk/tools/cq-port-test.js --pc sdk/ports/posix/build/hlpd-v1/cq-plc
```

The PC port runs its UARTs in loopback for the kit, so `FB_UART_PORT` is checked on every UART of
the model, and `FB_ADC_READ` through a simulated analog input.

`npm test` (in `jsengine/st-engine`) builds the port for HLPD-V1 and HLPD-V2 and runs the kit on
both, and checks "Apply and restart" with a new USB0 address (skipped without `gcc` / `make` or on
Node.js older than 22).
