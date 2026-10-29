<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

| Supported Targets | ESP32-S2 | ESP32-S3 |
| ----------------- | -------- | -------- |

# ESP32 USB NCM Web Server and ST Runtime

This project exposes a standalone Ethernet-over-USB interface using TinyUSB NCM. The ESP32 uses the fixed address `192.168.20.1/24` and serves files from a LittleFS partition at `http://192.168.20.1/`. Wi-Fi is not used.

The firmware also runs the IEC 61131-3 ST engine (`../jsengine/st-engine`) inside JerryScript on core 1. The Web IDE at `http://192.168.20.1/ide/` talks to it over the `/ws` WebSocket. Networking (TinyUSB, lwIP, HTTP server) runs on core 0.

Target: ESP32-S3 with octal PSRAM (N16R8). The JavaScript heap lives in PSRAM.

## The PLC runtime: CQOENCE SDK (default) or the older runtime

By default (menuconfig **ST PLC runtime → Run the PLC on the CQOENCE SDK**) the PLC runs on the
SDK's C core through the ESP32-S3 port in `../sdk/ports/esp32s3/cq_sdk` (added to the build by
`EXTRA_COMPONENT_DIRS` in `CMakeLists.txt`): the board table of the chosen hardware model
(**Component config → CQOENCE SDK → Hardware model**: cQoence HLPD-V1 or HLPD-V2) drives the GPIOs,
the ADC and the I/O expanders around every scan, PLC files live on the `plc` partition, the task
watchdog guards the scan, and the device reports its model to the IDE. Build, flash and test steps:
`../sdk/ports/esp32s3/README.md`.

With that option off, the older runtime of this folder runs instead (`main/js_runtime.c`,
`js_bindings.c`, `js_hal_bindings.c`, `main/js/host.js`, `components/jerryscript/port/`): the
engine without hardware I/O. It stays as a fallback during the move; the sections below describe
it where they name those files.

## Licence

Apache-2.0 (root `LICENSE`); CQOENCE is a trademark (root `TRADEMARKS.md`). New files start with
an SPDX header (`SPDX-FileCopyrightText: 2026 The CQOENCE Authors`,
`SPDX-License-Identifier: Apache-2.0`); the rules are in the root `CLAUDE.md`.

## Source Layout

| File | Role |
| ---- | ---- |
| `main/tusb_ncm_main.c` | `app_main`: mounts LittleFS, starts the JS runtime, USB NCM netif and web server |
| `main/web_server.c/.h` | Static files from LittleFS (directory URLs serve `index.html`), `/ws` bridge, broadcast send task |
| `main/js_runtime.c/.h` | Core 1 task: JerryScript context, loads the engine bundle and `host.js`, inbox queue, scan loop, self-test |
| `main/js_bindings.c/.h` | Natives for JavaScript: `print(...)`, `sys.millis()`, `net.send(text)` |
| `main/js/host.js` | Embedded glue: creates `STEngine.Runtime` + `Protocol`, exposes `host.handle(text)` / `host.tick()` |
| `main/Kconfig.projbuild` | "ST PLC runtime" options |
| `components/jerryscript/` | JerryScript v3.0.0 `jerry-core` built as an IDF component, plus the ESP port (`port/`) |

## Web Content

Every build assembles the 2 MB `www` LittleFS image in `build/www/` and flashes it with the project:

| Path on device | Source |
| -------------- | ------ |
| `/` | `websrc/` (device pages; root serves `websrc/index.html`) |
| `/ide/` | `../jsengine/st-engine/web-ide/{index.html,ide.css,ide.js,tabs.js}`, the ladder editor's `web-ide/ladder/*.js`, `*.css` and `io-profiles/*.js`, `../jsengine/st-engine/dist/st-runtime.js` and `dist/cq-sdk.js` (the SDK's function blocks) |
| `/selftest/` | `../jsengine/st-engine/dist/*.bundle.js`, only with `CONFIG_ST_RUNTIME_SELFTEST` |

`/ide/st-runtime.js` is used twice: the firmware loads it into JerryScript at boot, and the IDE page loads it for its offline simulator. The same holds for `/ide/cq-sdk.js` (the SDK's function blocks, e.g. `FB_MOCK_PERIPH_CHIPID`), which the firmware loads right after the engine bundle (a missing file only logs a warning). After changing the engine, run `npm run bundle` in `jsengine/st-engine`, then rebuild and flash.

## ST Runtime and WebSocket

```text
Browser IDE --ws text--> httpd (core 0) --js_runtime_post--> inbox queue --> JS task (core 1): host.handle(text)
Browser IDE <--ws text-- ws_send task (core 0) <-- send queue <-- web_server_broadcast <-- net.send(text)
```

- `/ws` (`CONFIG_HTTPD_WS_SUPPORT=y`) carries the JSON protocol described in the top-level README (`load`, `bp`, `run`, `pause`, `step`, `vars`, ... / `compiled`, `paused`, `vars`, `cycle`, `error`, ...). Events go to every connected client.
- Text frames up to `CONFIG_ST_WS_MAX_FRAME_LEN` bytes (128 KB by default) are accepted, so a `load` can carry a 64 KB program. If a frame is too large, the inbox is full or memory runs out, the sender gets `{"evt":"error","cmd":"device","msg":"..."}`.
- The JS task calls `host.tick()`. While a scan cycle is in progress it ticks continuously, yielding every 20 ms. Between cycles it polls every 1 ms (FreeRTOS tick at 1000 Hz). When stopped or paused it sleeps until a command arrives. Long JavaScript calls (bundle load, compiling a large program, self-tests) also yield every 20 ms, through JerryScript's VM halt callback (`JERRY_VM_HALT`). That keeps the core 1 idle task and the task watchdog running.
- Runtime defaults (`main/js/host.js`): 100 ms cycle, 2000 instructions per tick, `cycle` statistics every 500 ms.

Quick test from a browser console on `http://192.168.20.1/`:

```js
const ws = new WebSocket("ws://192.168.20.1/ws");
ws.onmessage = (e) => console.log(e.data);
ws.onopen = () => {
  ws.send(JSON.stringify({ cmd: "load", src: "VAR n : INT; END_VAR n := n + 1;" }));
  ws.send(JSON.stringify({ cmd: "run" }));
  setTimeout(() => ws.send(JSON.stringify({ cmd: "vars" })), 1000);
};
```

Expected: `compiled` (`ok: true`), `running`, `cycle`, then `vars` with `n` counting up (one per 100 ms cycle).

## JerryScript

`components/jerryscript/CMakeLists.txt` downloads the JerryScript v3.0.0 release once into `components/jerryscript/jerryscript-3.0.0/`. The download is SHA-256 verified and git-ignored, like `managed_components/`. For offline builds, set the `JERRYSCRIPT_DIR` environment variable to an existing checkout. The build uses the `es.next` profile, error messages, memory statistics, VM halt callbacks, an external context and `-O2`.

| Option (menuconfig → JerryScript / ST PLC runtime) | Default | Meaning |
| -------------------------------------------------- | ------- | ------- |
| `JERRYSCRIPT_HEAP_SIZE_KB` | 1024 | Heap, in PSRAM (internal RAM if no PSRAM). Over 512 KB enables 32-bit compressed pointers |
| `JERRYSCRIPT_STACK_LIMIT_KB` | 24 | JS recursion limit (RangeError instead of a stack overflow) |
| `JERRYSCRIPT_ERROR_MESSAGES` | y | Messages on built-in errors |
| `JERRYSCRIPT_LINE_INFO` | n | Line info in JS backtraces (debugging the bundle) |
| `ST_JS_BUNDLE_PATH` | `/littlefs/ide/st-runtime.js` | Engine bundle loaded at boot |
| `ST_JS_TASK_STACK_SIZE` | 32768 | Stack of the JS task (keep it several KB above the stack limit) |
| `ST_WS_MAX_FRAME_LEN` | 131072 | Largest accepted WebSocket message |
| `ST_RUNTIME_SELFTEST` | n | Run the engine test bundles and a protocol round trip at boot |

`sdkconfig.defaults` enables octal PSRAM at 80 MHz (`CONFIG_SPIRAM_MODE_OCT`), a 1000 Hz FreeRTOS tick, and the lwIP task on core 0. If you have an existing `sdkconfig`, settings there take priority over the defaults. Delete those lines, or use `idf.py menuconfig`.

Boot log on success:

```text
js_runtime: JerryScript heap: 1024 KB in PSRAM
js_runtime: /littlefs/ide/st-runtime.js (180608 bytes) ran in ... ms
js_runtime: JS heap after start: 143920 of 1048568 bytes used, peak 146760
js_runtime: ST runtime ready on core 1
```

## Self-test and QEMU

With `CONFIG_ST_RUNTIME_SELFTEST=y`, the firmware runs `smoke`, `common` and `image` test bundles under JerryScript at boot, each in a fresh engine. It then posts `load` / `run` / `vars` / `stop` and an unknown command through the inbox, and logs every outgoing message (`js_runtime: -> {...}`). Look for `Self-test: 3 of 3 bundles passed`.

The self-test also runs in Espressif QEMU (USB is not emulated, so only the NCM start fails). Use 8 MB of PSRAM like the N16R8. QEMU's default 32 MB uses up the MMU address space and LittleFS cannot be mapped. If `flash_args` has `--flash-size detect`, merge the image yourself:

```powershell
python $env:IDF_PATH\tools\idf_tools.py install qemu-xtensa
cd build
python -m esptool --chip esp32s3 merge-bin --output qemu_flash.bin --pad-to-size 16MB --flash-size 16MB 0x0 bootloader/bootloader.bin 0x8000 partition_table/partition-table.bin 0x10000 espusbncm.bin 0x210000 www.bin
qemu-system-xtensa -M esp32s3 -m 8M -drive file=qemu_flash.bin,if=mtd,format=raw -global driver=ssi_psram,property=is_octal,value=true -global driver=timer.esp32s3.timg,property=wdt_disable,value=true -nographic
```

Opus-5.5 responses are logged in 15.ESP32S3_FirmwareA.md file. 

## Build and Flash

Connect the board's USB-OTG port, then build and flash over the board's serial port:

```text
idf.py -p PORT build flash monitor
```

Replace `PORT` with the serial port for the board. Press `Ctrl-]` to exit the monitor.

## Configure the Host

The device does not run a DHCP server. Configure the Espressif USB network adapter manually:

| Setting | Value |
| ------- | ----- |
| IPv4 address | `192.168.20.10` |
| Subnet prefix length | `24` |
| Subnet mask | `255.255.255.0` |
| Default gateway | Leave blank |
| DNS servers | Leave blank |

On Windows you can also do this from an elevated prompt. Use `Get-NetAdapter` to find the adapter name:

```powershell
New-NetIPAddress -InterfaceAlias "Ethernet 5" -IPAddress 192.168.20.10 -PrefixLength 24
```

Windows ties this setting to the adapter instance. If the board shows up as a new adapter, for example after plugging it into a different USB port, set the address again.

Open `http://192.168.20.1/` after applying the adapter settings. The Web IDE is at `http://192.168.20.1/ide/`. It selects the Device target and connects to `ws://192.168.20.1/ws` automatically.
