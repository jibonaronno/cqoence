<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# Changelog

Versions of the CQOENCE HLPD software: the IEC 61131-3 ST engine, the web IDE (ST Editor and Ladder
tabs) and their tests. The version is in `jsengine/st-engine/package.json` and is shown in the
IDE's toolbar; `test/version.test.js` keeps the three equal. The board itself is the
"Qoence HLPD v1.0" hardware model, which has its own numbering.

## Unreleased (SDK work, `19.PLC SDK Plan.md`)

- **SDK step S0:** `sdk/` with the requirements and the draft C interface for ports (`cq_port.h`,
  `cq_types.h`, `cq_os.h`, `cq_net.h`, `cq_err.h`), including communication (RS-485, CAN / CAN FD,
  SPI, I2C, IP, RTC, random) and I/O expanders.
- **SDK step S1:** `sdk/js`: the platform (`createPlatform`: inputs into `%I` before each scan,
  `%Q` to the outputs after it, outputs safe at start-up, on STOP and on a PLC error), the generic
  `host.js`, and the SDK function block library. **`FB_MOCK_PERIPH_CHIPID` moved out of the engine**
  into the SDK (`dist/cq-sdk.js`, `web-ide/cq-sdk.js`); the engine gained `stdlib.register()`.
- **SDK step S2: hardware models.** One board file per model (`sdk/boards/<id>/board.json`):
  cQoence HLPD-V1, HLPD-V2 (pin map proposed), HLPD-V3 / V4 / V5 planned. `sdk/tools/cq-board.js`
  checks them and generates the firmware's board table, the pinout pages and the IDE's model list.
  The IDE has a **Model** list in the toolbar (planned models greyed); a ladder file remembers its
  model in `meta.hardware`. Replaces `io-profiles/esp32s3-devkitc-1.js` and `tools/ladder-pinout.js`.
- **SDK step S3: the C core and the PC port.** `sdk/core` (start-up, PLC task, the `cq` object,
  scan I/O on the board table), `sdk/os` (pthreads, BSD sockets), `sdk/ports/posix` (a CQOENCE PLC
  on a Linux PC emulating HLPD-V1 or V2, with the IDE at `http://localhost:8080/ide/`), and the
  port conformance kit `sdk/tools/cq-port-test.js`.
- **SDK step S4: the ESP32-S3 port** (built and tested on the board; bring-up notes in `sdk/ports/esp32s3/BRINGUP.md`). `espusbncm` runs the
  PLC on the SDK by default (menuconfig, with the older runtime as fallback): the chosen model's
  board table drives the GPIOs, ADC1 and, for HLPD-V2, the TCA9555 I/O expanders
  (`sdk/drivers/cq_ioexp.c`); PLC files on a new 1 MB `plc` LittleFS partition; NVRAM in NVS; the
  task watchdog guards the scan. `sdk/os/cq_os_freertos.c` for every FreeRTOS port.
- **The device reports its hardware model** (`info` command): the IDE selects it on connect and
  locks the Model list while connected; older firmware is handled quietly.
- **Fixed: long non-ASCII text from the device was cut.** JerryScript 3.0.0's UTF-8 copy returns
  its size as one byte, so an event or file over 255 bytes with non-ASCII text arrived cut to
  `size % 256`. The ESP32-S3 firmware (`js_bindings.c`) and the SDK core now convert themselves.
- **Timers pause while the PLC is STOPPED** (and while it is in error): TON / TOF / TP and task
  intervals continue on RUN from where they stopped. While paused in the debugger, time runs on.
- **SDK step S5: peripheral blocks and the device configuration.** `FB_ADC_READ` and
  `FB_UART_PORT` with the standard `EN` / `ENO`; a UART belongs to a block only while it runs with
  `EN` TRUE (released at the end of the cycle, on STOP, error and a new program). UARTs on the PC
  port (pseudo-terminals) and the ESP32-S3 (RS-485 with DE; HLPD-V1's UART0 shared with the
  console, menuconfig `CQ_UART0_PLC`). The **device configuration file** `device-config.json`
  (format 1.0, `sdk/config/FORMAT.md`): network settings with a copy in NVRAM, Wi-Fi password,
  serial ports, Modbus slave ID, a list of expansion modules; the IDE's **Device…** page (Save,
  Apply and restart, Reset to factory, Save to / Load from PC). The IDE warns when a program uses a
  UART the device cannot give it. The port test kit checks the new blocks and the configuration.
- **RGB LED block `FB_RGB_LED`** for WS2812-type LEDs, which need a timed data stream rather than
  an on/off output. HLPD-V1: the DevKitC-1 v1.0's on-board LED on GPIO48 is now `RGB0`, and **DO9
  (`%QX1.1`) moved to GPIO38**. The LED shows its colour while the block runs with `EN` TRUE and is
  off otherwise (`EN := blink` blinks it). ESP32-S3: sent by the RMT; PC port: printed. The example
  `blink-adjust` also blinks the on-board LED.
- **Ladder: every standard function can be picked.** The palette's standard function picker lists
  all of the engine's functions by IEC 61131-3 table (new groups: Numeric, Bitwise, Time, with
  `MUL_TIME` and the other time functions), and a function box suggests every `<type>_TO_<type>`
  conversion while typing. New example `blink-adjust` (DO9 blinks, DI4 / DI5 change the time).
- **Engine: `AND`, `OR`, `XOR`, `NOT` as functions** (Table 26), e.g. a ladder AND box on WORDs;
  **`MAX`, `MIN`, `LIMIT`, `MUX` and the comparison functions take any elementary type** (Tables
  27, 28), e.g. `MAX(T#1s, T#500ms)`; before, only numbers.
- Licence: Apache-2.0 (software), CERN-OHL-P-2.0 (hardware), CQOENCE trademark.

## v1.1 (2026-10-28)

The base for the hardware integration work. Ladder format v2 stays a **draft** (not frozen).

### Ladder and ST together (Phase 5)

- The ladder writes its ST into the ST Editor. A flag records where the ST Editor's text comes from
  (default example, your own, generated, edited); editing generated ST asks first (one-way), and
  your own ST is never replaced without **Replace ST / Keep my ST**; **Restore previous ST** once.
- **Compile / Run in the Ladder tab** runs the diagram.
- **PLC errors back to the rung:** compile and runtime errors are shown at their rung and element.
- **Live view:** power flow, conducting contacts, energised coils, ST condition results, failing
  function boxes and box values, from the running PLC; the diagram is read-only meanwhile.

### Ladder editor

- **What it does:** the property panel describes the selected element, with its inputs and outputs
  and their IEC types; user FUNCTIONs and FUNCTION_BLOCKs get a **Description** field.
- **Collapsible panels:** properties, console / problems and side panels fold away.
- The variable list follows a newly opened ladder file (it is loaded when the PLC is stopped), and
  says when it belongs to the program still loaded in the PLC.
- Open and Save as start in the folder of the last ladder file.
- Fixed: function boxes threw an error before showing *Result to*; a function box's result pin
  showed 0 in scans where the box did not run.

### Ladder format v2 (draft) and engine (Phase 4d)

- Block outputs on rungs (`T1.Q`, `FWD_MON.CMD`), read only (IEC 61131-3 Table 32).
- ARRAY variables and elements (`STK[PTR]`), whole arrays on array pins.
- A function box may store its result in one of its own inputs (`PTR := ADD(PTR, 1)`).
- ST condition boxes store their result in a hidden `LD_C_n` (for the live view).
- Engine: BOOL literals `0` / `1` where a BOOL is expected; `MOD(a, b)` as a function call.

### Tests and documentation (Phase 6)

- TEST01: the IEC 61131-3 Annex F examples drawn in ladder (20 files).
- TEST02: 12 basic examples (start / stop, star-delta, traffic light, counters, …) with behaviour
  tests.
- 100 basic tests (`test/ld-basic.test.js`), also exported as files (TEST03).
- 500 random rungs checked three ways (engine, live view, direct evaluation).
- Golden ST files: the exact ST of every example and test file is pinned.
- Developer guide `jsengine/st-engine/web-ide/ladder/README.md`, tools `ladder-st.js`,
  `ladder-golden.js`, `ladder-pinout.js`, and the pinout page of the HLPD v1 on the
  ESP32-S3-WROOM-1 DevKitC-1 (information only: the layout may change).
- 319 Node tests.

## v1.0

The version before this changelog was kept. It contained the ST compiler and virtual machine
(portable to JerryScript), the web IDE with the ST Editor, the simulator, debugging (breakpoints,
stepping, watch and forcing), the ESP32-S3 firmware with the USB-NCM link, and the Ladder tab up to
Phase 4 of `planB.md`: the file format (v1, then v2 with EN / ENO and FUNCTIONs drawn in ladder),
the rung editor, the Variables, I/O and POUs panels, and opening and saving files on the computer
and on the PLC.
