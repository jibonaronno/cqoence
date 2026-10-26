> **Format update (2026-10-23):** the ladder JSON format is moving to **version 2** ([FORMAT-v2.md](FORMAT-v2.md)). It adds IEC 61131-3 `EN`/`ENO` (block power pins and `call` function boxes). Version 2 is a draft until the IEC 61131-3 example programs have been tested, then it will be frozen. Version 1 files are still read and upgraded on load. Mentions of version 1 below are the history of the format.


Attached Files : combinedA.txt, planA.md, "ST Language EN and ENO support.md"

As you can see these are the contents of 5 files. The web ide need another tab that will be a ladder diagram editor. The ladder digran needs 
to have a tight constraints with the ST language features. So I can conver a ladder diagram to an ST language. The ladder diagram should be 
compatible or saved as a json file. the capability is to draw a ladder diagram in this editor, then download the file in json format, later user 
can load the json and the editor can open the ladder diagram from previously saved json file. So the editor need a function to check the validity 
of the JSON file, If the file is wrong then the editor will show error message. First create a workflow on how to start the project step by step. 
You can devide the works to seperate files depends on the purpose or feature of work. give me a description on what what you have done so that I 
can expand or edit features for future development. First give me a step by step workflow or plan.

I'll start by inspecting the uploaded files, since combinedA.txt (your engine and IDE source) isn't in my context yet.

I've read all three files. `planA.md` already holds a plan, and I checked it against your engine source in `combinedA.txt`. It holds up, with a few things to settle before coding. No code has been written yet.

## What I checked in your code

- **Block interfaces:** `FB_DEFS` in `stdlib.js` has TON, TOF, TP, R_TRIG, F_TRIG, CTU, CTD, CTUD, SR and RS. It also has a test block, `FB_MOCK_PERIPH_CHIPID`. `index.js` doesn't export `stdlib`, so the editor can't read it yet. Phase 0 fixes this with one line plus a rebuild of `st-runtime.js`.
- **Unsupported ST features:** `S=`/`R=`, `JMP`, labels and `R_EDGE`/`F_EDGE` are not supported, and neither is EN/ENO. Set/Reset coils will therefore become `IF … END_IF;`, and edge contacts will use hidden `R_TRIG`/`F_TRIG` instances. Function boxes will be wrapped in `IF power THEN … END_IF;`, as your EN/ENO notes recommend.
- **Standard functions:** `ADD`, `MOVE`, `ABS` and similar exist in the engine, so `Out := ADD(A, B);` will compile.
- **IDE structure:** `ide.js` is a closed `(function(){ … })()` and `App` isn't global. The ladder tab needs a small hook, such as `window.App = app`, to reuse `compile` and `send`.
- **Mislabeled section:** the second "ide.js" section in `combinedA.txt` is actually the CSS (`ide.css`).

## Step-by-step workflow

**Phase 0: Preparation (½ day)**
1. Export `stdlib` from `engine-js/index.js` and rebuild `st-runtime.js`.
2. Add the `ladder/` folder and expose `App` from `ide.js`.
3. Freeze the JSON format, version 1. (Done. Now replaced by version 2 for EN/ENO: `FORMAT-v2.md`, `planC-EN-ENO.md`.)

**Phase 1: Core logic with no UI (2–3 days)**

These files run in Node, so they can be tested without a browser.
4. `ld-catalog.js`: element and block definitions, built from `FB_DEFS`.
5. `ld-model.js`: create and edit projects, rungs and elements, each with a unique ID.
6. `ld-schema.js`: checks the file shape (field types, required keys, allowed element kinds).
7. `ld-validate.js`: checks the meaning (valid ST names, no reserved words, declared variables, BOOL contacts and coils, block pin names and types, `%IX0.0`-style addresses, no duplicates, every rung ends in an output).
8. `ld-codegen.js`: turns the project into one ST `PROGRAM` and records which ST lines belong to which rung.
9. Tests: round-trip save/load, bad-JSON rejection, and a compile of the generated ST with `STEngine.compile`.

**Phase 2: Tabs and the visual sections of the Ladder tab (2–3 days)** — done, see `planB-Phase 2.md`

Phase 2 builds the screen layout and the panels around the diagram:
- the variable tables;
- the I/O view with a PLC drawing;
- the simulation controls and the watch.

Each panel is drawn from data (the ladder project, a hardware profile, the runtime's `vars` and image replies). The rung drawing itself is Phase 3. Until then the canvas shows a placeholder. Live colouring of rungs is Phase 5.

10. **Tabs.** `tabs.js` plus an `index.html` edit add the **ST Editor** and **Ladder** tabs.
    - The toolbar (Compile, Run, Pause, Stop, Reset, Target), the console and the status bar stay shared.
    - Each tab keeps its own source. The ST tab keeps its text; the Ladder tab keeps its project. Run sends the ST of the active tab. A Ladder Run sends the generated ST, never the ST tab's text.
    - The ladder scripts load after `st-runtime.js` in this order: `ld-catalog`, `ld-model`, `ld-schema`, `ld-validate`, `ld-codegen`, `ld-check`, then the Phase 2 UI files.

11. **Ladder tab layout.** The layout must still work at narrow widths: the side panel drops below the canvas.
    ```
    ┌ toolbar (shared) ─────────────────────────────────────────────────────┐
    ├ palette ┬──────── ladder canvas (Phase 3) ────────┬ side panel ───────┤
    │ NO NC P │                                         │ [Variables][I/O]  │
    │ N  ( )  │   placeholder until Phase 3             │ [Watch]           │
    │ (S)(R)  │                                         │                   │
    │ TON CTU │                                         │                   │
    ├─────────┴─────────────────────────────────────────┴───────────────────┤
    │ console (shared)                    │ problems list (LD.validate)      │
    ├ status bar (shared) ──────────────────────────────────────────────────┤
    ```
    - **Palette:** the contact, coil and box kinds, plus `LD.catalog.paletteBlocks(project)`.
    - **Problems list:** the `path: message` lines from `LD.check`. Clicking one selects the variable row or rung it names.

12. **Variables panel (`ld-vars.js`, moved here from Phase 3).**
    - **Two tables:**
      - **Global variables:** `section: "VAR_GLOBAL"`. They are emitted in the top-level `VAR_GLOBAL` block and are visible to POUs through `VAR_EXTERNAL`.
      - **Program variables:** `VAR_INPUT`, `VAR_OUTPUT` and `VAR`, with a section column.
    - **Columns:** Name · Type · Section · Address · Initial value · Comment, plus a delete button. An **Add** row sits at the bottom.
    - **Type dropdown:**
      - elementary types (`STEngine.types`);
      - standard blocks (`FB_DEFS`, without the hidden ones);
      - FUNCTION_BLOCKs from the file's `pous`.

      Address and Initial value are disabled for block instances (FORMAT §3).
    - **Address picker:** lists the free channels of the active I/O profile (item 13), for example `%IX0.3 DI3 (GPIO11)`, and only offers channels that fit the type (BOOL ↔ bit, INT ↔ word). Typing an address is still allowed. An address that has no channel in the profile shows a hint, not an error (FORMAT §3).
    - **Edits:**
      - Every edit goes through `LD.model.addVariable` / `updateVariable` / `removeVariable`. A rename uses `renameVariable` and warns about `expr`/`execute` boxes whose text still uses the old name.
      - After each edit, `LD.validate` runs, and the errors whose path starts with `variables[i]` are shown on row *i* (red cell plus a tooltip).
    - **Hidden variables:** `LD_…` variables are never listed here. They appear only in the Watch panel, greyed out.

13. **I/O view (`ld-ioview.js`) with a PLC enclosure drawing.**
    - **The drawing:** an inline SVG of a DIN-rail PLC, built from the I/O profile rather than drawn by hand:
      - a grey housing with a model label;
      - a terminal strip on top for the inputs and one at the bottom for the outputs;
      - one LED per digital channel next to its terminal;
      - a bar plus a number for each analog channel;
      - status LEDs **PWR**, **RUN**, **ERR** and **COM** (connected).
    - **Labels:** each terminal shows its channel name (`DI0`), its address (`%IX0.0`), its GPIO (`IO8`) and the ladder variable that uses that address, if any.
    - **LED animation:**
      - DI and DO LEDs follow the bit values: green for inputs, orange for outputs. They are drawn dim when off.
      - The RUN LED is on while running and blinks while paused. ERR lights on a compile or runtime error.
      - All colours are CSS variables, so the light and dark themes both work.
    - **Hardware profile:** a separate file in `ladder/io-profiles/`, not part of the ladder file. FORMAT §3 already keeps pin mapping out of `.ld.json`. The default is `esp32s3-devkitc-1.js`: JSON-shaped data in a `.js` file, so it loads with a `<script>` tag from `file://`, a dev server and the device alike:
      ```json
      { "profile": "esp32s3-devkitc-1", "title": "ESP32-S3-WROOM-1 DevKitC-1",
        "digitalInputs":  [ { "name": "DI0", "address": "%IX0.0", "gpio": 8 }, ... ],
        "digitalOutputs": [ { "name": "DO0", "address": "%QX0.0", "gpio": 16 }, ... ],
        "analogInputs":   [ { "name": "AI0", "address": "%IW2", "gpio": 1, "adc": "ADC1_CH0",
                              "raw": [0, 4095] }, ... ] }
      ```
      Later profiles (another board, Modbus or expansion modules) are just more files. The view and the address picker read whichever profile is selected.
    - **Default I/O map:** ESP32-S3-WROOM-1 DevKitC-1, 6 AI / 8 DI / 10 DO.

      | Channels | Addresses | GPIO |
      |---|---|---|
      | DI0–DI7 | `%IX0.0`–`%IX0.7` | 8, 9, 10, 11, 12, 13, 14, 15 |
      | DO0–DO9 | `%QX0.0`–`%QX1.1` | 16, 17, 18, 21, 39, 40, 41, 42, 47, 48 |
      | AI0–AI5 | `%IW2`–`%IW7` (12-bit raw, 0–4095) | 1, 2, 4, 5, 6, 7 (ADC1_CH0, CH1, CH3, CH4, CH5, CH6) |

      Reasons for this map:
      - **Pins left free:**
        - GPIO19/20: native USB, used by the USB-NCM link.
        - GPIO43/44: UART0 console.
        - GPIO0, 3, 45 and 46: strapping pins.
        - GPIO35–37: octal PSRAM on N8R8/N16R8 modules.
      - **Analog inputs:** only ADC1 is used, because ADC2 conflicts with Wi-Fi.
      - **Room to grow:** inputs use bytes 0–3, so the full 32-input range `%IX0.0`–`%IX3.7` stays reserved for digital inputs. The analog words start at `%IW2` (bytes 4–5) so they never overlap it.
      - **Board revision:** the target board is DevKitC-1 **v1.1**, whose RGB LED is on GPIO38, so GPIO48 is free for DO9. GPIO39–42 are the JTAG pins, which are free because JTAG over USB is not used.

14. **Simulation and user interaction.** Both use the protocol that already exists, so the same panels work with the Simulator and with the Device target.
    - **Variable watch:** the existing `vars` poll every 250 ms, shown in a Watch tab in the side panel. Double-clicking a value forces it with `write`, as in the ST tab. Hidden `LD_…` variables are greyed out and filtered off by default.
    - **I/O LEDs:** while running, `imgRead` polls `I` (bytes 0–15) and `Q` (bytes 0–1) on the same timer, and the replies drive the LEDs and bars.
    - **BOOL inputs (Simulator):** clicking a DI terminal or LED toggles it (ON/OFF). Holding **Shift** while clicking makes it a push button that is ON while the mouse is held down. The new value is sent with `imgWrite`. A small hand icon marks inputs set by the user.
    - **Analog inputs (Simulator):** a slider (0–4095) on each AI bar, sent with `imgWrite`.
    - **Device target:** inputs show the real pins and cannot be clicked. Changing them on the device is forcing, which is a later feature.
    - **Outputs** are display-only on both targets.
    - **Checked:** the simulator scan keeps `%I` values written with `imgWrite`, so a clicked input stays set (covered by `test/ld-ioprofile.test.js`).

**Done when:**
- Both tabs work.
- The Variables panel edits a project and shows validation errors per row.
- The I/O view draws the default profile, its LEDs follow a running program (in Phase 2, the program comes from the ST tab), and DI/AI inputs can be changed in the simulator.

**Phase 3: Drawing and editing (3–5 days)** — done, see `planB-Phase 3.md`
15. `ld-render.js` draws the diagram as SVG.
16. `ld-editor.js` handles the palette, selection, series/parallel insert, delete, rung moves and shortcuts.
17. `ld-props.js` is the property panel. Its variable fields use the Phase 2 address picker and type lists.
18. `ld-history.js` provides undo/redo.

**Phase 4: Save and load (1 day)** — done, see `planB-Phase 4.md` (with a storage layer for PLC files)
19. `ld-io.js` provides Download JSON, Open JSON and autosave.
20. Loading checks three things in order: valid JSON, correct shape, correct meaning. If any check fails, an error box lists every problem with its path, for example `rungs[2].logic.series[0].var: undeclared variable "Strt"`. The current diagram is not replaced.

**Phase 5: Connecting to ST and the runtime (1–2 days)**
21. A **Generate ST** button shows the ST or copies it to the ST tab.
22. **Compile/Run** from the Ladder tab sends the ST through the existing `load` command.
23. Live view: the existing `vars` poll lights up TRUE contacts and coils.
24. The rung-to-line map turns a compile or runtime error line back into the rung that caused it.

**Phase 6: Hardening and docs (1–2 days)**
25. Tests for every element, nested branches, edge contacts and every standard block.
26. `ladder/README.md` explains how to extend each part.

## Design rules that keep ladder convertible to ST

- **Rungs are trees, not free wiring.** Each rung is a nested series/parallel tree, which maps directly to an ST Boolean expression. The editor draws a grid, but the saved JSON is always a tree.
- **The compiler checks every result.** If generated ST fails `STEngine.compile`, that is reported as a converter bug, not a user error.
- **ST mapping:** NO contact `A` becomes `A`, NC becomes `NOT A`, series becomes `AND`, parallel becomes `(… OR …)`, a normal coil becomes `Y := expr;`, and blocks take rung power on their first BOOL input and pass it out on their main output.

## JSON shape (version 1; files are now version 2, see FORMAT-v2.md)

```json
{ "format": "st-ide-ladder", "version": 1, "program": "LD_Main",
  "variables": [ { "name": "Start", "type": "BOOL", "section": "VAR_INPUT", "address": "%IX0.0" } ],
  "rungs": [ { "id": "r1", "comment": "Motor latch",
    "logic": { "series": [ { "parallel": [ {"contact":"NO","var":"Start"}, {"contact":"NO","var":"Motor"} ]},
                           {"contact":"NC","var":"Stop"} ] },
    "outputs": [ { "coil": "normal", "var": "Motor" } ] } ] }
```

It generates `Motor := (Start OR Motor) AND NOT Stop;`. `planA.md` has the full example and the complete element-to-ST table.

## How to extend it later

- **New standard block:** add it to `FB_DEFS`. The palette, validation and converter pick it up.
- **New element type:** change four files (`ld-catalog`, `ld-schema`, `ld-codegen`, `ld-render`) and add one test fixture.
- **New file version:** bump `version` and add an upgrade step. v1 → v2 is `ld-schema.upgrade()`, called by `ld-check.checkObject` and the autosave loader.

## Questions before Phase 1

1. Should the palette hide `FB_MOCK_PERIPH_CHIPID`? My default is to hide it.
2. How should `%IX` addresses be emitted? I'll mirror how your compiler expects `AT` declarations in the generated `VAR` blocks.
3. Do you want user-defined FUNCTION_BLOCKs from the ST tab to appear in the Ladder palette? My default is to leave this for later.

If you agree, I'll start with **Phase 0 and Phase 1**: the stdlib export, model, JSON checks, ST converter and Node tests.
