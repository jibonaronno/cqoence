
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
3. Freeze the JSON format, version 1.

**Phase 1: Core logic with no UI (2–3 days)**

These files run in Node, so they can be tested without a browser.
4. `ld-catalog.js`: element and block definitions, built from `FB_DEFS`.
5. `ld-model.js`: create and edit projects, rungs and elements, each with a unique ID.
6. `ld-schema.js`: checks the file shape (field types, required keys, allowed element kinds).
7. `ld-validate.js`: checks the meaning (valid ST names, no reserved words, declared variables, BOOL contacts and coils, block pin names and types, `%IX0.0`-style addresses, no duplicates, every rung ends in an output).
8. `ld-codegen.js`: turns the project into one ST `PROGRAM` and records which ST lines belong to which rung.
9. Tests: round-trip save/load, bad-JSON rejection, and a compile of the generated ST with `STEngine.compile`.

**Phase 2: Tabs (½ day)**
10. `tabs.js` plus an `index.html` edit add **ST Editor** and **Ladder** tabs. The variable watch, console and status bar stay shared.

**Phase 3: Drawing and editing (3–5 days)**
11. `ld-render.js` draws the diagram as SVG.
12. `ld-editor.js` handles the palette, selection, series/parallel insert, delete, rung moves and shortcuts.
13. `ld-props.js` is the property panel.
14. `ld-vars.js` is the variable table.
15. `ld-history.js` provides undo/redo.

**Phase 4: Save and load (1 day)**
16. `ld-io.js` provides Download JSON, Open JSON and autosave.
17. Loading checks three things in order: valid JSON, correct shape, correct meaning. If any check fails, an error box lists every problem with its path, for example `rungs[2].logic.series[0].var: undeclared variable "Strt"`. The current diagram is not replaced.

**Phase 5: Connecting to ST and the runtime (1–2 days)**
18. A **Generate ST** button shows the ST or copies it to the ST tab.
19. **Compile/Run** from the Ladder tab sends the ST through the existing `load` command.
20. Live view: the existing `vars` poll lights up TRUE contacts and coils.
21. The rung-to-line map turns a compile or runtime error line back into the rung that caused it.

**Phase 6: Hardening and docs (1–2 days)**
22. Tests for every element, nested branches, edge contacts and every standard block.
23. `ladder/README.md` explains how to extend each part.

## Design rules that keep ladder convertible to ST

- **Rungs are trees, not free wiring.** Each rung is a nested series/parallel tree, which maps directly to an ST Boolean expression. The editor draws a grid, but the saved JSON is always a tree.
- **The compiler checks every result.** If generated ST fails `STEngine.compile`, that is reported as a converter bug, not a user error.
- **ST mapping:** NO contact `A` becomes `A`, NC becomes `NOT A`, series becomes `AND`, parallel becomes `(… OR …)`, a normal coil becomes `Y := expr;`, and blocks take rung power on their first BOOL input and pass it out on their main output.

## JSON shape (version 1)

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
- **New file version:** bump `version` and add an `upgrade()` function in `ld-io.js`.

## Questions before Phase 1

1. Should the palette hide `FB_MOCK_PERIPH_CHIPID`? My default is to hide it.
2. How should `%IX` addresses be emitted? I'll mirror how your compiler expects `AT` declarations in the generated `VAR` blocks.
3. Do you want user-defined FUNCTION_BLOCKs from the ST tab to appear in the Ladder palette? My default is to leave this for later.

If you agree, I'll start with **Phase 0 and Phase 1**: the stdlib export, model, JSON checks, ST converter and Node tests.