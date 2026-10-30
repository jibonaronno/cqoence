<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# ESP32-S3 port: bring-up notes (problems met and their causes)

What went wrong when the SDK firmware (step S4) first ran on the real board (ESP32-S3-WROOM-1
N16R8 on a DevKitC-1, ESP-IDF 6.0.1, Windows + VS Code), why, and how it was found. Read this
before debugging the firmware or the web server again.

Result (2026-10-30): the port test kit passes on the board (`cq-port-test.js --url
ws://192.168.20.1/ws`: model, compile errors, scan rate, TON and pause on STOP, process image,
files with non-ASCII text) and the IDE loads from the device, connects, and selects and locks
cQoence HLPD-V1.

## The problems, in the order they appeared

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | CMake: "CMakeCache.txt directory … is different" | The `build/` folder had been created when the project lived elsewhere (`…\oxydox\ESP32S3\…`); CMake's cache keeps absolute paths | Delete `build/` (`idf.py fullclean`); local only, `build/` is not in git |
| 2 | ninja: "failed recompaction: Permission denied" | Windows file lock on `build/.ninja_*`: a left-over `idf.py` / SDK Configuration Editor process, OneDrive or antivirus | Close those processes, delete `build/`, build again; keep the repository out of OneDrive folders |
| 3 | `Cannot find module …\jsengine\st-engine\sdk\tools\cq-port-test.js` | The kit was started from `jsengine/st-engine`; its path is relative to the repository root | Run from the repository root (or `node ../../sdk/tools/cq-port-test.js`) |
| 4 | IDE page from the device: empty Model list, Target "Simulator", nothing works | `index.html` loads `ladder/examples/index.js`, but `espusbncm/main/CMakeLists.txt` never staged `ladder/examples/` into the `www` image: a 404 that stopped the ladder scripts and with them `ide.js`. Older than S4 (since the Examples menu), first seen now | Stage it (commit `6948a10`); `jsengine/st-engine/test/www-staging.test.js` now checks that every file `index.html` loads is staged |
| 5 | Page loads failing now and then (`ERR_CONNECTION_RESET`) | The HTTP server had 7 sockets with LRU purge; the page fetches ~30 files at once | `max_open_sockets = CONFIG_LWIP_MAX_SOCKETS - 3`, `CONFIG_LWIP_MAX_SOCKETS=16` in `sdkconfig.defaults` (`6948a10`). An existing `sdkconfig` keeps the old value: set it in menuconfig |
| 6 | Every remaining file fails at once with `ERR_NETWORK_CHANGED`, 2.5–4 s into the page load; the port test still passes | **The board rebooted** (Windows saw the USB-NCM adapter vanish). Two changes, the second one ended it: (a) the task watchdog was set to `trigger_panic` while still watching both idle tasks, so a busy core 0 (USB, lwIP, HTTP) during the page load could reset the chip (`d2929a4`: watch only the PLC task); (b) the HTTP server task ran the file handler (540-byte path + 1 KB buffer) and LittleFS on ESP-IDF's default 4 KB stack, most likely a stack overflow → panic → reboot (`699ef22`: 8 KB stack, 4 KB buffer from PSRAM). After (b) the page loads. The exact reason was **not** captured (no serial log at the time), so "stack overflow" is the likely cause, not a proven one | see the commits |
| 7 | (found in S3 on the PC, would have hit the board) Messages or files with non-ASCII text over 255 bytes arrive cut to `size % 256` | JerryScript 3.0.0 bug: `lit_convert_cesu8_string_to_utf8_string` returns its size cast to one byte (`lit_utf8_byte_t`) | Copy strings as CESU-8 and convert ourselves (`sdk/core/cq_bindings.c`, `espusbncm/main/js_bindings.c`; commit `e2059f1`); the port test checks it (1920-byte file) |

| 8 | Serial log full of `httpd: Failed to post esp_http_server event: ESP_ERR_INVALID_STATE` | The firmware never created ESP-IDF's default event loop; the HTTP server posts an event for every request. Harmless, but it buries real messages | `esp_event_loop_create_default()` in `app_main` |
| 9 | `FB_RGB_LED` reports `OK` (and `ERR` 0) but the on-board RGB LED stays dark | On the DevKitC-1 clone in use the WS2812's data line goes through an open solder jumper marked **RGB** next to the LED | Bridge the jumper with solder (2026-10-30); noted in `sdk/boards/hlpd-v1/PINOUT.md` |

## How to debug the next one

- **`ERR_NETWORK_CHANGED` in the browser = the board rebooted.** The USB-NCM network adapter
  disappeared and came back. `ERR_CONNECTION_RESET` alone is a socket closed by the server.
- **Why it restarted:** the IDE console says `Device: … Last reset: <reason>` on connect
  (yellow after a watchdog, panic or brownout); the port test kit prints it in its first line.
  Run the kit right after a failure.
- **Serial log while USB-NCM runs:** the DevKitC-1 has a second USB connector, **UART** (USB-serial
  bridge to UART0, ESP-IDF's console). Plug it in and run `idf.py -p COMx monitor`; a panic prints
  its reason and backtrace there.
- **A block says OK but nothing happens on the board:** the firmware did its part; look at the
  hardware (jumpers, the pin the part is really on) before the code.
- **Separate the PLC from the web server:** the port test kit uses one WebSocket only; if it
  passes and the page fails, the problem is in serving files (`espusbncm/main/web_server.c`),
  not in the PLC.
- **Rule out the device's page:** open `jsengine/st-engine/web-ide/index.html` from the PC and set
  Target: Device, `ws://192.168.20.1/ws`.

## Lessons for the code

- Stack sizes of ESP-IDF tasks that call LittleFS or the C library's file functions: 8 KB, not
  the 4 KB defaults; put buffers on the heap (PSRAM), not the stack.
- The task watchdog's `idle_core_mask` decides whether busy network cores can reset the chip;
  with `trigger_panic`, watch only the tasks the PLC owns.
- Every file the IDE loads must be staged into `www`; the staging test guards this.
- Without ESP-IDF in the build container, ESP-IDF code is checked against stand-in headers only;
  the first build on the user's machine is the real check.
