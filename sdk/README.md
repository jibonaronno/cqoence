<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# CQOENCE SDK

The SDK lets you build a CQOENCE PLC on your own hardware. You write a **port** for your
microcontroller family and a **board file** for your PCB; the ST / ladder engine, the web IDE and
the protocol stay exactly the same on every target.

Status: **steps S0–S4 of `../19.PLC SDK Plan.md`**: the C interfaces (drafts for review), the
JavaScript glue (`js/`), the hardware models (`boards/`, `tools/cq-board.js`), the C core
(`core/`, `os/`), the I/O expander driver (`drivers/`) and the **PC port** (`ports/posix`) work and
are tested; the **ESP32-S3 port** (`ports/esp32s3`) is written and waits for its first build on
real ESP-IDF; peripheral function blocks, the porting guide and the other ports come in S5–S6.

Try it on a PC (Linux, `gcc`, `make`, Node.js 22):

```bash
cd sdk/ports/posix && make && ./build/hlpd-v1/cq-plc
```

Then open http://localhost:8080/ide/ (details in `ports/posix/README.md`).

## The layers

```
SOFT LAYER   IDE · compiler · VM · Runtime · Protocol · stdlib      jsengine/st-engine (unchanged)
GLUE (JS)    host.js · platform.js · peripheral FBs                  sdk/js         (S1)
SERVICES     Modbus TCP/RTU · CAN/CANopen · OPC UA · DNP3 (C tasks)   sdk/services   (S7)
════════════ globalThis.cq  (one fixed JavaScript API)
GLUE (C)     JerryScript task · bindings · scan I/O · board table    sdk/core       (S3)
════════════ cq_port.h      (one fixed C interface, CQ_PORT_ABI 1)   sdk/include    (S0, draft)
             cq_os.h        (FreeRTOS / pthreads, written once)      sdk/os         (S3, S4)
             cq_net.h       (sockets on BSD / lwIP, written once)    sdk/os         (S3, S4)
PORT         clock · link to the IDE · pins · ADC · flash · UART      sdk/ports/<mcu> (S3, S4, S6)
             RS-485 · CAN · SPI · I2C · IP interfaces · RTC · random
BOARD        board.json: which pin is DI0, which ADC channel is AI0  sdk/boards/<name> (S2)
```

Two rules keep hardware and software apart:

1. **A port author writes only C against `cq_port.h`.** No JerryScript, no engine, no protocol.
2. **The soft layer never names a pin, a chip or an OS.** It sees `%IX0.0`, `%QX0.3`, `%IW2`,
   function blocks, a clock, a link and a file store.

## How one scan uses the board table

```
cq.io.scanIn(%I bytes)   core walks the board table: cq_port_di_read / cq_port_ai_read per input row
VM runs the ST program   pure JavaScript, no hardware
cq.io.scanOut(%Q bytes)  core walks the table again: cq_port_do_write / cq_port_ao_write per output row
cq_port_wdt_feed()
```

Two native calls per scan, however many pins. The board table (`cq_board_t` in
`include/cq_types.h`) is generated from `board.json` by `tools/cq-board.js` and compiled into the
firmware, so mistakes (a pin used twice, overlapping addresses) are caught before flashing.

On STOP, on a PLC error and at power-up (also after a watchdog reset) every output goes to its
`safe` value from `board.json`. STOP keeps the program's variables and pauses its timers; RUN
continues from there.

## Files

| Path | What | Step |
|---|---|---|
| `REQUIREMENTS.md` | minimum hardware, supported families, memory budget | S0 |
| `include/cq_port.h` | the functions a port implements, and the three the core gives the port | S0 (draft) |
| `include/cq_types.h` | the board table: `cq_channel_t`, `cq_periph_t`, `cq_board_t` | S0 (draft) |
| `include/cq_os.h` | tasks, queues, mutexes, sleep: the only OS services the core uses | S0 (draft) |
| `include/cq_net.h` | TCP / UDP sockets for the protocol services (non-blocking) | S0 (draft) |
| `include/cq_err.h` | error codes; the same numbers reach ST through the FBs' `ERR` output | S0 (draft) |
| `js/platform.js` | builds the engine's Runtime and Protocol on `cq`: scan I/O, safe outputs, SDK blocks | S1 |
| `js/host.js` | the host glue every target runs (`host.handle`, `host.tick`) | S1 |
| `js/fb/` | the SDK's function blocks (`FB_MOCK_PERIPH_CHIPID`, `FB_ADC_READ`, `FB_UART_PORT`, `FB_RGB_LED`), registered with `stdlib.register` | S1, S5 |
| `js/periph.js` | peripherals for the blocks on `cq.periph`, the **scan lease** (a port belongs to a block only while it runs with `EN` TRUE), the simulated peripherals of the IDE and the tests | S5 |
| `js/config.js`, `js/settings.js`, `config/FORMAT.md` | the **device configuration file** (`device-config.json`, format 1.0): checks, defaults, the NVRAM copy of the network settings, the IDE's `cfgGet` / `cfgSet` / `cfgReset` | S5 |
| `js/errors.js` | the codes of `cq_err.h` for JavaScript (a test keeps both equal) | S1 |
| `js/test/` | tests, run by `npm test` in `jsengine/st-engine` | S1 |
| `boards/<id>/board.json` | one hardware model each: cQoence HLPD-V1 … V5 (format: `boards/README.md`) | S2 |
| `boards/<id>/board.c`, `PINOUT.md` | generated: the firmware's board table, the pinout page | S2 |
| `tools/cq-board.js` | checks the board files and generates the files above and the IDE's model list | S2 |
| `core/` | the C core: start-up and PLC task (`cq_core.c`), the `cq` object (`cq_bindings.c`), scan I/O on the board table (`cq_io.c`), the JerryScript port API (`cq_jerry_port.c`); `cq.periph` (`cq_periph.c`) and the NVRAM copy of the network settings (`cq_netcfg.c`) | S3, S5 |
| `os/cq_os_posix.c`, `os/cq_net_bsd.c` | `cq_os.h` on pthreads, `cq_net.h` on BSD sockets | S3 |
| `ports/posix/` | the PC port: any model with simulated pins, the IDE over HTTP / WebSocket (`ports/posix/README.md`) | S3 |
| `tools/cq-port-test.js` | the port conformance kit: checks a device over the IDE protocol | S3 |
| `drivers/cq_ioexp.c` | I/O expanders (TCA9555, MCP23017) for every port, through `cq_port_i2c_*`; tested against simulated chips (`drivers/test/`) | S4 |
| `os/cq_os_freertos.c` | `cq_os.h` on FreeRTOS (ESP-IDF, STM32, RP2350) | S4 |
| `ports/esp32s3/` | the ESP32-S3 port, an ESP-IDF component used by `espusbncm` (`ports/esp32s3/README.md`) | S4 |
| `ports/template/`, `PORTING.md`, `ports/stm32/`, `ports/rp2350/` | porting guide, template, outlines | S6 |
| `services/` | communication: Modbus TCP / RTU, CAN / CANopen, OPC UA, DNP3 | S7 |

## Communication

The port gives only the physical link (RS-485, CAN, IP interfaces, sockets through `cq_net.h`).
The protocol stacks live once in `services/` and run in their own tasks, never inside the scan.
The ST program uses them two ways:

- **Function blocks** for what the program starts: Modbus master reads and writes, CANopen SDO,
  OPC UA client calls.
- **Mapping tables** for data others read and write at any time: Modbus slave registers ↔ `%MW`,
  CANopen PDOs ↔ `%I` / `%Q`, OPC UA server variables, DNP3 points. The core exchanges this data
  between scans, so the program sees a consistent image within one scan.

## Porting in brief (full guide in S6)

1. Check your board against `REQUIREMENTS.md`.
2. Copy `ports/template/` to `ports/<your-mcu>/`.
3. Implement the required functions of `cq_port.h`: init, info, clock, heap, the three scripts
   (`cq_port_script_load`), transport, digital I/O, watchdog. `ports/posix` is a complete example. Link `os/cq_os_freertos.c` (or write `cq_os_<rtos>.c`).
4. Write `boards/<your-board>/board.json` and generate its table with `tools/cq-board.js`.
5. Call `cq_core_start(&cq_board)` from your `main`.
6. Add optional groups when you need them: analog, file store, NVRAM, UART. Announce each one in
   `cq_port_caps()`.
7. Run the port test kit (`tools/cq-port-test.js`) against the device.

## Licence

Apache-2.0 (root `LICENSE`). CQOENCE is a trademark (root `TRADEMARKS.md`): a port of your own
may say "based on CQOENCE" but needs permission to be sold under the CQOENCE name. Every new file
starts with an SPDX header; the rules are in the root `CLAUDE.md`.

## JavaScript glue (S1)

The firmware's JavaScript task runs three scripts, in this order:

1. `st-runtime.js`: the engine (global `STEngine`).
2. `cq-sdk.js`: this folder's `js/index.js`, bundled (global `CQSDK`). Loading it registers the
   SDK's function blocks with the engine.
3. `js/host.js`: builds the platform from the global `cq` object (made by the C core) and exposes
   `host.handle(text)` and `host.tick()` to the C task.

The IDE loads the same `cq-sdk.js` after `st-runtime.js`, so its compiler, ladder palette and
simulator know the same function blocks as the device.

Build and test (from `jsengine/st-engine/`):

```bash
npm run bundle
```

```bash
npm test
```

Adding a function block: write `js/fb/<name>.js` (see `js/fb/chip-id.js`: `NAME`, `DEF`,
`factory(env)`, `palette`, `help`), add it to the list in `js/fb/index.js`, add tests in
`js/test/`, run `npm run bundle`. Names must not clash with the IEC standard blocks.
