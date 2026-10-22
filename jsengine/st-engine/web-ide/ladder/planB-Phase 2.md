# Phase 2: tabs and the visual sections of the Ladder tab

Status: done. The IDE has **ST Editor** and **Ladder** tabs. The Ladder tab has:
- the palette (shown but not usable yet);
- a placeholder for the rung canvas;
- the Variables, I/O and Watch panels;
- the problems list.

Rung drawing is Phase 3, files are Phase 4, and Run with the generated ST is Phase 5.
Until Phase 5, the toolbar's Compile/Run use the ST Editor program. The canvas placeholder says so.

## How to try it

1. Open `web-ide/index.html` (from disk or a server). Target: **Simulator**.
2. In the **ST Editor**, write a program that uses the profile's addresses and press **Run**:
   ```st
   PROGRAM Demo
   VAR_INPUT B AT %IX0.0 : BOOL; A AT %IW2 : INT; END_VAR
   VAR_OUTPUT L AT %QX0.0 : BOOL; H AT %QX1.1 : BOOL; END_VAR
   L := B;
   H := A > 2000;
   END_PROGRAM
   ```
3. Open **Ladder → I/O** and interact:
   - Click DI0 to turn it on; DO0 lights up.
   - Shift+click and hold DI0 for a push button.
   - Drag the AI0 bar, or use its slider, above 2000; DO9 lights up.

## Files

| File | Job |
|---|---|
| `web-ide/tabs.js` | Tab strip. Shows one main view, remembers the choice, and sends an `ide:tab` event. |
| `ladder/ld-tab.js` | Ladder tab controller (see below). |
| `ladder/ld-vars.js` | Variables panel: the Global and Program tables. |
| `ladder/ld-ioview.js` | I/O view: SVG PLC enclosure plus channel table. |
| `ladder/ld-ioprofile.js` | I/O profiles: registry, `check`, channel image positions, `composeWords` / `readChannel` (pure; Node-tested). |
| `ladder/io-profiles/esp32s3-devkitc-1.js` | The default profile: 8 DI, 10 DO, 6 AI. |
| `ladder/ladder.css` | Styles for the tabs, Ladder layout and PLC drawing. |
| `web-ide/index.html` | Tab strip, Ladder section, and script order. |
| `web-ide/ide.js` | Small hooks, listed below. |
| `espusbncm/main/CMakeLists.txt` | Copies `tabs.js`, `ladder/*.js`, `ladder/*.css` and `io-profiles/*.js` into the device's `www` image. |

`ld-tab.js`:
- owns the project and saves it to `localStorage` until `ld-io.js` exists;
- runs `LD.check` after every edit;
- moves the shared Watch and Console panels into the Ladder tab while it is shown;
- polls the image and drives the I/O view.

### Script order (`index.html`)

1. `st-runtime.js`
2. The Phase 1 modules: `ld-catalog`, `ld-model`, `ld-schema`, `ld-validate`, `ld-codegen`, `ld-check`
3. `ld-ioprofile`, then the `io-profiles/*.js` files
4. `ld-vars`, `ld-ioview`, `ld-tab`
5. `ide.js`, then `tabs.js`

`ide.js` creates the app on `DOMContentLoaded` and fires `ide:ready`, which starts the Ladder tab. Then `tabs.js` restores the last tab and fires `ide:tab`.

## Hooks added to `ide.js`

| Hook | Use |
|---|---|
| `app.on(listener)` | Every device event goes to the listener, plus `{ evt: "ide-state", state, connected, loaded, target }` on every state change. |
| `app.readImage(area, start, count)` | Sends `imgRead`. The reply goes to listeners only; it does not appear in the console. |
| `app.writeImage(area, start, words)` | Sends `imgWrite`. |
| `app.target` | `"sim"` or `"ws"`. |
| `ide:ready` window event | `detail` is the app. |
| Watch rows whose path contains `LD_` | Get the class `generated`. They are hidden unless the **generated** checkbox in the Watch header is ticked. The checkbox only shows on the Ladder tab. |

No ST editor behaviour changed. The toolbar now wraps at narrow widths instead of overflowing.

## Engine facts the I/O view relies on

- `imgRead`/`imgWrite` count **16-bit words, low byte first**:
  - `%IX0.3` is bit 3 of word 0;
  - `%QX1.1` is bit 9 of word 0;
  - `%IW2` is word 2.

  `ld-ioprofile.channels()` works out `word`/`wordBit` for each channel.
- The simulator keeps `%I` values written with `imgWrite` across scans. A clicked input stays on.
- When a program is (re)loaded, the image starts empty. After each successful `compiled`, the Ladder tab writes all of its input values again.
- The Watch shows located variables by **address** (`%IX0.0`), not by name. The I/O view's tooltips and channel table show the ladder variable names for each channel.

## Variables panel

- **Two tables:** **Global variables** (`VAR_GLOBAL`) and **Program variables**. The Section column shows `INPUT`, `OUTPUT`, `VAR` or `GLOBAL`. Choosing `GLOBAL` moves a row to the global table.
- **Type list:**
  - elementary types (`LD.catalog.elementaryTypes()`);
  - standard blocks, without the hidden ones;
  - FUNCTION_BLOCKs from the file's `pous`.
- **Block instances:** Address and Init are disabled for them. Switching a row to a block type clears both.
- **Address suggestions:** free profile channels that fit the type, with the GPIO in the label. An address with no channel gets a dashed amber border and a tooltip, not an error (FORMAT §3).
- **Edits:** every edit goes through `LD.model`. A rename uses `renameVariable` and warns in the console about `expr`/`execute` boxes whose text still uses the old name.
- **Problems:** errors with path `variables[i]…` turn that cell red, with the message as its tooltip. Clicking a problem in the Problems list focuses that cell.

## I/O view

- **The drawing** is built from the profile:
  - green terminal strips (`COM`, `I0`–`I7`, `AGND`, `A0`–`A5` at the top; `L+`, `M`, `COM`, `Q0`–`Q9` at the bottom);
  - LEDs: green for inputs, amber for outputs;
  - analog bars with their values;
  - a dark face with the product label (the profile's `model`, **Qoence HLPD v1.0**; the board name stays in the profile selector) and **PWR** (connected), **RUN** (on while running, blinking while paused), **ERR** (runtime error) and **COM** (flashes on each image reply);
  - a DIN rail behind the housing.
- **Tooltips** on each channel give: name · address · GPIO · ADC channel · ladder variables.
- **Simulator interaction:**
  - Click or press Enter/Space to toggle a DI. Shift+press makes it a push button, ON while held.
  - Drag an AI bar, or use the slider in the table.
  - Inputs you changed get a dashed ring.
- **Device target:** inputs are display-only; outputs are display-only on both targets.
- **Polling:** every 250 ms while the Ladder tab is visible and the program runs, plus once after any state change or input write. The default profile reads `I` words 0–7 and `Q` word 0.

## Default profile (ESP32-S3-WROOM-1 DevKitC-1 v1.1)

| Channels | Addresses | GPIO |
|---|---|---|
| DI0–DI7 | `%IX0.0`–`%IX0.7` | 8–15 |
| DO0–DO9 | `%QX0.0`–`%QX1.1` | 16, 17, 18, 21, 39, 40, 41, 42, 47, 48 |
| AI0–AI5 | `%IW2`–`%IW7`, raw 0–4095 | 1, 2, 4, 5, 6, 7 (ADC1_CH0, CH1, CH3–CH6) |

Pins kept free:
- **USB-NCM link:** GPIO19/20.
- **UART0 console:** GPIO43/44.
- **Strapping pins:** GPIO0/3/45/46.
- **Octal PSRAM:** GPIO35–37.
- **RGB LED (v1.1):** GPIO38.

A test checks this.

### Adding another board

Copy `io-profiles/esp32s3-devkitc-1.js`, change the channels, and add a `<script>` line for it after `ld-ioprofile.js` in `index.html`. It then appears in the I/O view's profile selector.
`ld-ioprofile.check()` rejects:
- duplicate names, addresses or GPIOs;
- addresses in the wrong area;
- an analog channel without a `raw` range.

## Tests

- **Node:** `test/ld-ioprofile.test.js`. It validates the profile and the reserved pins, checks the word/bit positions, and round-trips `composeWords` → `imgWrite` → a running program → `imgRead` → `readChannel` through the real runtime. All 65 tests in the suite pass (`npm test`).
- **Browser (Chromium, by hand, not in the repo):**
  - switching tabs;
  - adding and editing variables, including red cells for `IF` / `%IX0.9`;
  - keeping focus on Tab;
  - the project and tab surviving a reload;
  - DI0 → DO0 and AI0 > 2000 → DO9 while running;
  - the Shift push button;
  - RUN blinking while paused;
  - inputs read-only on the Device target;
  - the Watch/Console panels moving back to the ST tab;
  - the narrow layout.

  No page errors.

## Notes for later phases

- **Phase 3:** `ld-render.js` replaces the canvas placeholder, and the palette buttons get enabled. `ld-props.js` can reuse `VariablesPanel.typeSelect` / `addressList`.
- **Phase 4:** `ld-io.js` takes over saving from the `localStorage` key `st-ide.ladder.project`.
- **Phase 5:** Compile/Run on the Ladder tab should send `LD.codegen.generate(project).st`. The Watch could then show ladder names for located variables by using the variables' addresses.
