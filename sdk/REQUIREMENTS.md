<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# CQOENCE SDK: hardware requirements

What a board needs to run CQOENCE: the ST / ladder engine inside JerryScript, the web IDE served
from the device, programs stored on the device. A board below these minimums is not supported.

## Minimum

| Item | Minimum | Why |
|---|---|---|
| CPU | 32-bit; ≥ 150 MHz recommended; a hardware FPU recommended | JerryScript and the ST VM are interpreters; REAL / LREAL maths |
| External RAM | **4 MB PSRAM**, QSPI or OSPI (octal) | the JavaScript heap: engine bundle, compiled program, protocol buffers |
| Internal RAM | ≥ 256 KB SRAM | task stacks, DMA buffers, interrupt buffers (not in PSRAM) |
| Flash | **8 MB**, QSPI or OSPI | firmware, the web IDE files, the PLC file store |
| OS | **FreeRTOS** (reference) or Linux | separate tasks for the PLC, the network and peripherals; others through `cq_os.h` |
| Clock | monotonic millisecond clock (`cq_port_millis`) | scan timing; TON / TOF / TP |
| Link to the IDE | one of: USB (NCM), Ethernet, Wi-Fi, serial | the JSON protocol of `engine-js/protocol.js` |
| File store | ≥ 512 KB with atomic rename (LittleFS) | programs and the power-up program |
| NVRAM | ≥ 4 KB that survives power loss (flash sector, FRAM, battery RAM) | RETAIN / PERSISTENT variables |
| Watchdog | a hardware watchdog | reset and safe outputs if the scan stalls |

Recommended: a supply-drop signal (power-fail input), so RETAIN data is saved before the supply
dies (`CQ_CAP_POWER_FAIL`).

## Supported microcontroller families

| Family | Status | Notes |
|---|---|---|
| **ESP32-S3** (e.g. WROOM-1 N16R8, N8R8) | reference port (`ports/esp32s3`) | 8 MB octal PSRAM, 8–16 MB flash; ESP-IDF (FreeRTOS); USB-NCM link |
| **PC / embedded Linux** | `ports/posix` | for development and Linux SBCs; same C core and JerryScript |
| **STM32** | outline | only parts with an OCTOSPI, QSPI or FMC bus for external PSRAM (e.g. STM32H7, U5, H5); STM32Cube + FreeRTOS |
| **RP2350** (Pico 2 class) | outline | only boards with **QSPI PSRAM** (on the QMI second chip select) **and ≥ 8 MB QSPI flash**; Pico SDK + FreeRTOS |
| RP2040 (Pico 1) | **not supported** | 264 KB RAM and no PSRAM bus |

## Memory budget (ESP32-S3 reference, measured or configured today)

| Item | Size | Where |
|---|---|---|
| Engine bundle `dist/st-runtime.js` | ~200 KB of text | flash; parsed into the JS heap at start-up |
| JavaScript heap | 1 MB default (`CONFIG_JERRYSCRIPT_HEAP_SIZE_KB`), up to several MB | PSRAM |
| Firmware image | 2 MB partition | flash |
| Web IDE and device pages (`www`) | 2 MB partition | flash (LittleFS, read-only) |
| One PLC file | ≤ 256 KB (`LIMITS.FILE_MAX_LENGTH`) | file store; held in the heap while it is sent |

A bigger program needs a bigger JS heap, so 4 MB PSRAM leaves room for large programs and the
protocol buffers; 8 MB is comfortable.
