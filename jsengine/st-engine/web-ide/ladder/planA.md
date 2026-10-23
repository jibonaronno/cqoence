> **Format update (2026-10-23):** the ladder JSON format is moving to **version 2** ([FORMAT-v2.md](FORMAT-v2.md)). It adds IEC 61131-3 `EN`/`ENO` (block power pins and `call` function boxes). Version 2 is a draft until the IEC 61131-3 example programs have been tested, then it will be frozen. Version 1 files are still read and upgraded on load. Mentions of version 1 below are the history of the format.


As you can see these are the contents of 5 files. The web ide need another tab that will be a ladder diagram editor. The ladder digran needs 
to have a tight constraints with the ST language features. So I can conver a ladder diagram to an ST language. The ladder diagram should be 
compatible or saved as a json file. the capability is to draw a ladder diagram in this editor, then download the file in json format, later user 
can load the json and the editor can open the ladder diagram from previously saved json file. So the editor need a function to check the validity 
of the JSON file, If the file is wrong then the editor will show error message. First create a workflow on how to start the project step by step. 
You can devide the works to seperate files depends on the purpose or feature of work. give me a description on what what you have done so that I 
can expand or edit features for future development. First give me a step by step workflow or plan.

I need to inspect the uploaded files first.# Plan: a Ladder Diagram (LD) editor tab for the ST PLC Web IDE

Below are the plan, the file layout, the JSON format and the rules for turning a ladder diagram into ST. No code has been written yet. Once you approve the plan, I'll build it phase by phase.

## 1. Key design decisions

These come from reading your engine. Each one keeps every saved ladder convertible to ST that your compiler accepts.

| Decision | Why |
| :--- | :--- |
| **Each rung is a nested series/parallel tree, not a free grid of wires** | A tree turns directly into an ST Boolean expression. A free-form drawing can describe wiring that has no clean ST equivalent. The editor still *shows* a grid, but the saved data is always a tree. |
| **The compiler checks every generated program** | `STEngine.compile()` already exists. After generating ST, the editor compiles it. If that fails, the problem is a bug in the converter, not in the user's diagram. |
| **No EN/ENO** | Your compliance statement says EN/ENO is not supported. A function box that does work (MOVE, ADD…) is wrapped in `IF power THEN … END_IF;`. A compare box (GT, EQ…) acts like a contact. |
| **Set/Reset coils become IF statements** | `S=` / `R=` are not supported. A Set coil becomes `IF expr THEN X := TRUE; END_IF;`. |
| **Edge contacts (P/N) use hidden R_TRIG / F_TRIG instances** | `R_EDGE`/`F_EDGE` are not supported, but the R_TRIG and F_TRIG blocks are. |
| **One list of function blocks for the whole IDE** | The block interfaces (`FB_DEFS` in `stdlib.js`) aren't exported yet. I'll add one line to `engine-js/index.js` so the editor reads the same list the compiler uses (TON, CTU, SR, …). |
| **The ladder editor sits on top of the existing IDE** | The ladder tab produces ST and sends it through the existing `load` → run → debug path. The runtime, device connection and protocol don't change. |

## 2. Step-by-step plan

### Phase 0: Preparation (½ day)
1. Export the block list (`stdlib`) from `engine-js/index.js` and rebuild `st-runtime.js`.
2. Create the `ladder/` folder and add its scripts to `index.html`.
3. Write down the JSON format, version `1` (section 4).

**Done when:** `STEngine.stdlib.FB_DEFS` can be read in the browser.

### Phase 1: Data model, JSON check and ST converter, with no UI (2–3 days)
4. `ld-model.js`: functions that create and edit a project: rungs, elements and variables, each with a unique ID.
5. `ld-schema.js`: checks the shape of the file (field types, required keys, allowed element kinds).
6. `ld-validate.js`: checks the meaning:
   - variable names are valid ST names and not reserved words;
   - every variable is declared;
   - contacts and coils only use BOOL variables;
   - block pins get the right types;
   - addresses like `%IX0.0` follow the format of `parseAddress`;
   - no name is declared twice;
   - every rung ends in a coil or an action.
7. `ld-codegen.js`: turns the project into one ST `PROGRAM` and records which ST lines belong to which rung.
8. Node tests in `test/ld-*.test.js`: round-trip save/load, rejection of bad JSON, and a compile of the generated ST with `STEngine.compile`.

**Done when:** sample JSON files convert to ST that compiles with no errors.

### Phase 2: Tabs in the IDE (½ day)
9. `tabs.js` plus changes to `index.html`: add **ST Editor** and **Ladder** tabs. The variable watch, console and status bar stay shared.
10. The current `EditorView` stays as it is; only its container is switched on and off.

### Phase 3: Drawing and editing (3–5 days)
11. `ld-render.js`: draws the diagram as SVG (power rails, rungs, contacts, coils, block boxes, parallel branches).
12. `ld-editor.js`: palette, selection, insert in series or parallel, delete, move rungs, keyboard shortcuts.
13. `ld-props.js`: property panel to set the variable, coil type, block instance and pin values.
14. `ld-vars.js`: variable table (name, type, section, address, initial value).
15. `ld-history.js`: undo and redo, done by saving a snapshot of the model.

### Phase 4: Saving and loading (1 day)
16. `ld-io.js`: **Download JSON** (Blob plus a download link) and **Open JSON** (file picker plus FileReader).
17. Loading runs three checks: the file parses as JSON → the shape is right → the meaning is right. If any check fails, an error box lists every problem with its location (for example `rungs[2].elements[0].var: undeclared variable "Strt"`). The current diagram is **not** replaced.
18. Autosave to `localStorage` (`st-ide.ladder`), the same way the ST source is saved now.

### Phase 5: Connecting to ST and the runtime (1–2 days)
19. **Generate ST** button: shows the ST, or copies it into the ST tab.
20. **Compile / Run** from the Ladder tab: sends the generated ST with the existing `load` command.
21. Live view: the existing `vars` poll lights up contacts and coils that are TRUE.
22. Errors: the rung-to-line map turns a compile or runtime error line back into the rung that caused it.

### Phase 6: Hardening and documentation (1–2 days)
23. More tests: every element type, nested branches, edge contacts, every standard block.
24. `ladder/README.md`: how to add a new element (section 7).

## 3. File layout

```
web-ide/
├── index.html            (edit: tab bar, ladder container, scripts)
├── ide.js                (edit: let the ladder tab use App.compile/send)
├── ide.css
├── st-runtime.js         (rebuilt after the stdlib export)
├── tabs.js               NEW  switches between tabs
└── ladder/
    ├── ld-catalog.js     element and block definitions (from STEngine.stdlib)
    ├── ld-model.js       project, rung and element functions, IDs
    ├── ld-schema.js      shape check of the JSON (no outside libraries)
    ├── ld-validate.js    meaning check (types, names, addresses)
    ├── ld-codegen.js     model → ST text + rung/line map
    ├── ld-render.js      model → SVG
    ├── ld-editor.js      mouse and keyboard editing
    ├── ld-props.js       property panel
    ├── ld-vars.js        variable table
    ├── ld-history.js     undo/redo
    ├── ld-io.js          JSON download, upload, autosave, error box
    ├── ld-tab.js         sets up the ladder tab and connects it to App
    ├── ld.css
    └── README.md
test/
    ├── ld-schema.test.js
    ├── ld-codegen.test.js     (generated ST must pass STEngine.compile)
    └── fixtures/*.json        (valid and invalid sample files)
```

Each file has one job. The model, validation and converter files don't touch the page, so they run in Node tests the same way your engine tests do.

## 4. JSON format (version 1; the current format is version 2, see FORMAT-v2.md)

```json
{
  "format": "st-ide-ladder",
  "version": 1,
  "program": "LD_Main",
  "variables": [
    { "name": "Start", "type": "BOOL", "section": "VAR_INPUT", "address": "%IX0.0" },
    { "name": "Stop",  "type": "BOOL", "section": "VAR_INPUT", "address": "%IX0.1" },
    { "name": "Motor", "type": "BOOL", "section": "VAR_OUTPUT" },
    { "name": "Lamp",  "type": "BOOL", "section": "VAR_OUTPUT" },
    { "name": "T1",    "type": "TON",  "section": "VAR" }
  ],
  "rungs": [
    {
      "id": "r1", "comment": "Motor latch",
      "logic": { "series": [
        { "parallel": [
          { "contact": "NO", "var": "Start" },
          { "contact": "NO", "var": "Motor" }
        ]},
        { "contact": "NC", "var": "Stop" }
      ]},
      "outputs": [ { "coil": "normal", "var": "Motor" } ]
    },
    {
      "id": "r2", "comment": "Lamp after 5 s",
      "logic": { "series": [
        { "contact": "NO", "var": "Motor" },
        { "block": "TON", "instance": "T1", "powerIn": "IN", "powerOut": "Q",
          "pins": { "PT": "T#5s" } }
      ]},
      "outputs": [ { "coil": "normal", "var": "Lamp" } ]
    }
  ]
}
```

Notes on the format:
- `format` and `version` let future versions of the editor upgrade old files.
- Logic nodes: `series`, `parallel`, `contact`, `compare` (GT/GE/EQ/NE/LT/LE), `block` (standard block or your own FUNCTION_BLOCK).
- Allowed values:
  - Contacts: `NO`, `NC`, `P`, `N`.
  - Coils: `normal`, `negated`, `set`, `reset`.
  - Actions: `move`, `func`, which run a function such as ADD inside `IF power THEN`.

ST generated from the example (the `%IX` addresses would become `AT` declarations in `VAR_GLOBAL`/`VAR` as your compiler requires):

```st
PROGRAM LD_Main
VAR_INPUT Start : BOOL; Stop : BOOL; END_VAR
VAR_OUTPUT Motor : BOOL; Lamp : BOOL; END_VAR
VAR T1 : TON; END_VAR
(* Rung r1: Motor latch *)
Motor := (Start OR Motor) AND NOT Stop;
(* Rung r2: Lamp after 5 s *)
T1(IN := Motor, PT := T#5s);
Lamp := T1.Q;
END_PROGRAM
```

## 5. How each ladder element becomes ST

| Ladder element | Generated ST |
| :--- | :--- |
| NO contact `A` | `A` |
| NC contact `A` | `NOT A` |
| Series | `a AND b` |
| Parallel | `(a OR b)` |
| P contact `A` | hidden `LD_RT_n : R_TRIG;` → `LD_RT_n(CLK := A);` then `LD_RT_n.Q` |
| N contact `A` | the same with `F_TRIG` |
| Compare box | `(X > 10)` |
| Normal coil | `Y := expr;` |
| Negated coil | `Y := NOT (expr);` |
| Set / Reset coil | `IF expr THEN Y := TRUE; END_IF;` (or `FALSE` for Reset) |
| Block box | rung power goes into `powerIn` (IN, CU, CLK, S1…); the `powerOut` pin (Q, Q1, QU…) carries power on |
| MOVE / ADD action | `IF expr THEN Out := ADD(A, B); END_IF;` |

When a rung has several outputs, its logic is first stored in a hidden variable (`LD_P_n`), so each output doesn't re-evaluate it.

## 6. File checks on load and their error messages

| Check | Example message |
| :--- | :--- |
| File parses as JSON | `Invalid JSON at position 214` |
| Correct format and version | `Not a ladder file (missing "format")` / `Unsupported version 3` |
| File shape | `rungs[1].logic.series[0]: unknown node kind "contakt"` |
| Names | `variables[4].name: "IF" is a reserved word` |
| Types | `rungs[0]: contact needs BOOL, "Count" is INT` |
| Block pins | `rungs[2]: TON has no input "PV"` |
| Address | `variables[0].address: %IX0.9 bit must be 0..7` |
| Final compile | `Generated ST failed: …` (shows a converter bug) |

All problems are collected and shown together. The file is loaded only if there are none.

## 7. How to add features later

- **New standard block:** add it to `FB_DEFS` in the engine. The palette, validation and converter pick it up automatically.
- **New element type:** add it in four places:
  1. `ld-catalog.js` (definition)
  2. `ld-schema.js` (allowed shape)
  3. `ld-codegen.js` (ST output)
  4. `ld-render.js` (SVG symbol)

  Then add one test fixture.
- **New format version:** increase `version` and add an upgrade step. Done for v1 → v2 in `ld-schema.upgrade()` (FORMAT-v2.md §11).
- **Possible later work:**
  - one JSON file holding several POUs (FUNCTION_BLOCKs drawn in ladder);
  - ST → ladder for code that only uses Boolean assignments;
  - breakpoints on rungs, using the rung-to-line map.

Shall I start with **Phase 0 and Phase 1** (stdlib export, model, JSON checks, ST converter and Node tests)? They contain no UI code and set the rules everything else follows.