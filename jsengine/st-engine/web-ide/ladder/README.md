<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# Ladder editor: developer guide

This folder is the **Ladder tab** of the web IDE: a ladder diagram (LD) editor that turns your
drawing into Structured Text (ST), which the PLC engine then runs. This guide explains what each
file does, how a drawing becomes a running program, and how to add to it.

Everything here is plain JavaScript with no build step. The same files run in the browser and,
for tests, in Node.js. **All commands below are run from `jsengine/st-engine/`** unless said
otherwise.

Other documents to know:

| Document | What it is |
|---|---|
| `FORMAT-v2.md` | The ladder file format (`.ld.json`): every field, the rules, the generated ST. A draft: it may still change. |
| `planB-Phase *.md` | How each phase was planned and built, with the decisions made. |
| `tests/TEST01/README.md` | The IEC 61131-3 Annex F examples drawn in ladder. |
| `tests/TEST02/README.md` | 12 basic examples (start / stop, star-delta, traffic light, …). |
| `tests/TEST03/README.md` | The 100 basic tests as files (generated). |

---

## Licence

Apache-2.0 (root `LICENSE`); CQOENCE is a trademark (root `TRADEMARKS.md`). New files start with
an SPDX header (`SPDX-FileCopyrightText: 2026 The CQOENCE Authors`,
`SPDX-License-Identifier: Apache-2.0`); the rules are in the root `CLAUDE.md`.

## 1. Quick start

**Run all the tests** (about 280 tests, a few seconds):

```sh
npm test                       # the same as: node --test
```

**Run one test file, or one test by name:**

```sh
node --test test/ld-test02.test.js
node --test --test-name-pattern="B05" test/ld-test02.test.js
```

**Open the IDE.** No server is needed: open the page in Chrome or Edge.

```sh
npm run bundle                 # once, and after any change in engine-js/ (see section 7)
# then open jsengine/st-engine/web-ide/index.html in the browser
# (for example: xdg-open web-ide/index.html, or "open" on macOS, or double-click it)
```

**Look at a ladder file from the terminal:** check it, print the ST made from it, and run it.

```sh
node tools/ladder-st.js web-ide/ladder/tests/TEST02/B01_START_STOP.ld.json
node tools/ladder-st.js web-ide/ladder/tests/TEST02/B01_START_STOP.ld.json --map
node tools/ladder-st.js web-ide/ladder/tests/TEST02/B01_START_STOP.ld.json --run 2 --set START=TRUE --show MOTOR
```

The last command runs 2 scans of 100 ms with START switched on and prints `MOTOR = TRUE`. A file
that is refused prints why, with the place in the file:

```sh
node tools/ladder-st.js web-ide/ladder/tests/TEST03/refused/H01_UNDECLARED_VARIABLE.ld.json
#   NOT OPENED: The file's meaning is wrong (stage 4 of 5)
#     rungs[0].logic.var: undeclared variable "A"
```

---

## 2. The files

### Files you edit

**The file format and its checks** (no screen code; all run in Node too):

| File | What it does, in plain words |
|---|---|
| `ld-catalog.js` | The dictionary: the kinds of element (contact, coil, compare, …) and their fields, the standard blocks and functions (read from the engine), type names, the `LD_` prefix. Most other files ask this one. |
| `ld-schema.js` | Checks the **shape** of a file: right fields, right types, no unknown keys. Also upgrades version 1 files to version 2. |
| `ld-validate.js` | Checks the **meaning**: every variable declared, contacts on BOOLs only, block pins exist and fit, addresses valid, no `LD_` names, … Each problem comes with its place in the file (a *path* such as `rungs[2].logic.series[0].var`). |
| `ld-codegen.js` | Turns a checked project into **ST text**, plus a *line map* that says which ST lines came from which rung or element. |
| `ld-check.js` | Runs all of the above in order (the "load pipeline", stages 1 to 5) and test-compiles the ST. |
| `ld-io.js` | Opening and saving files (`openText`, `saveText`) and the browser autosave. |

**Building and changing a diagram in memory:**

| File | What it does |
|---|---|
| `ld-model.js` | Creates and changes a project: add a rung, insert a contact, rename a variable, … Keeps the rung trees tidy. Does not check meaning. |
| `ld-edit.js` | The editor's actions: make the element a palette button stands for, insert it next to the selection, delete. |
| `ld-history.js` | Undo / redo, by saving the whole file text before each change. |

**Drawing:**

| File | What it does |
|---|---|
| `ld-layout.js` | Works out where everything goes: positions of elements, wires and rails. Pure numbers, no drawing. |
| `ld-render.js` | Draws that layout as SVG. |

**The screen** (browser only):

| File | What it does |
|---|---|
| `ld-tab.js` | The Ladder tab itself: owns the project, runs the checks after every change, connects all the panels, the palette, the Problems list, the live view and the collapsible panels. |
| `ld-editor.js` | The canvas: its toolbar, clicking, keyboard editing. |
| `ld-props.js` | The property panel under the canvas (the fields of the selected element). |
| `ld-vars.js` | The Variables panel. |
| `ld-pous.js` | The POUs panel (the file's own FUNCTION_BLOCKs and FUNCTIONs in ST). |
| `ld-functions.js` | The PROGRAM / FUNCTIONS sub-tabs and the ST FUNCTION editor. |
| `ld-files.js` | The file bar: New, Open, Save, Save as, the PLC's files, examples, drag and drop. |
| `ld-ioview.js` | The I/O panel: the drawing of the PLC with its terminals and LEDs. |
| `ld-ioprofile.js`, `io-profiles/hardware-models.js` | The hardware models (cQoence HLPD-V1 … V5): which inputs and outputs exist, at which address and pin. The profiles are generated from `sdk/boards/*/board.json`; the model is chosen in the IDE toolbar. |
| `ladder.css` | The styles. |

**Ladder and ST together, live view, help** (the decision parts run in Node too):

| File | What it does |
|---|---|
| `ld-stsync.js` | Decides where the ST Editor's text comes from (default example, your own, generated, edited) and what a change means. |
| `ld-stlink.js` | The dialogs and bars for that (Replace ST / Keep my ST, Restore, …), and Compile / Run from the Ladder tab. |
| `ld-live.js` | The live view: works out power flow from the PLC's values, and colours the drawing. |
| `ld-help.js` | "What it does" for the selected element: what it does, its inputs and outputs and their types. |

### Files you do not edit (generated)

| File | Made by |
|---|---|
| `examples/index.js` | `npm run bundle` (from `examples/*.ld.json`) |
| `../st-runtime.js` (the engine for the browser) | `npm run bundle` |
| `tests/TEST03/**` | `node tools/ladder-basic-export.js` |
| `io-profiles/hardware-models.js`, and each model's `sdk/boards/<id>/PINOUT.md` and `board.c` | `node sdk/tools/cq-board.js` (from the repository root; from `sdk/boards/*/board.json`) |
| `examples/golden/*.st`, `tests/TEST01/golden/*.st`, `tests/TEST02/golden/*.st` | `node tools/ladder-golden.js` (the ST each file generates) |

### Tools (`jsengine/st-engine/tools/`)

| Command | What it does |
|---|---|
| `node tools/ladder-st.js FILE` | Check a file, print its ST, optionally run it (section 1). |
| `node tools/ladder-test01.js` | Rewrite the TEST01 files from their drawings in the script. |
| `node tools/ladder-test02.js` | Rewrite the TEST02 files. |
| `node tools/ladder-basic-export.js` | Write the 100 basic tests as files (TEST03). |
| `node tools/ladder-examples.js` | Rewrite `examples/index.js` (part of `npm run bundle`). |
| `node tools/ladder-golden.js` | Save the ST every example and test file generates now as its golden file (after an intended change to the generated ST). |

---

## 3. How a drawing becomes a running program

```
 .ld.json file
     │  1. JSON.parse                          ld-check.js
     │  2. format and version                  ld-schema.js  checkHeader
     │  3. shape (fields, types)               ld-schema.js  checkShape, then upgrade (v1 → v2)
     │  4. meaning (names, types, pins, …)     ld-validate.js
     ▼
 project (a JavaScript object, same shape as the file)
     │  5. code generation                     ld-codegen.js generate → { st, map, nodes }
     │     test compile                        engine: STEngine.compile
     ▼
 ST text  ──►  ST Editor (ld-stlink.js)  ──►  Compile / Run: the PLC (simulator or board) runs it
                                                  │
     values of the running PLC ("vars" event) ◄───┘
     │                                         ld-live.js evaluate → apply: the live view
     │  errors with an ST line number          ld-codegen.js explain(map, line) → the rung
```

- **Stages 1–4 failing** means the file is refused: nothing changes in the editor and an error box
  lists every problem with its path. **Stage 5 failing** (the ST does not compile) still opens the
  file, but marks the problem and does not run it.
- **The line map** is how a PLC error ("Array index 201 out of bounds, line 95") is shown at the
  right rung. See it with `node tools/ladder-st.js FILE --map`.
- **The hidden names.** The generator adds helper variables that start with `LD_`: `LD_P_n` (power
  shared by several outputs), `LD_RT_n` / `LD_FT_n` (edge contacts), `LD_ENO_n` / `LD_R_n` (a
  function box's ENO and result), `LD_C_n` (an ST condition's result). Users may not name anything
  `LD_…`. The live view reads these to know what happened inside a rung.

**Try each stage by hand in Node:**

```sh
node -e '
const check = require("./web-ide/ladder/ld-check");
const text = require("fs").readFileSync("web-ide/ladder/tests/TEST02/B04_TOGGLE.ld.json", "utf8");
const r = check.checkText(text);
console.log("stage reached:", r.stage, "ok:", r.ok, "runs:", r.runnable);
console.log(r.compile.generated.st);'
```

### What happens on every edit in the browser

1. A panel calls `ctx.change(label, fn)` (in `ld-tab.js`). `fn` changes the project.
2. The old file text is saved for **undo** (`ld-history.js`).
3. The project is saved in the browser (autosave), **checked again** (stages 3–5), and the problems
   are attached to the rungs and elements (red outlines, the Problems list).
4. The ST Editor gets the new ST if it holds generated ST (`ld-stlink.js`).
5. Everything is **redrawn** (`renderAll`).

So a new panel or field never checks or saves anything itself: it only calls `ctx.change`.

---

## 4. How to extend it

Each recipe lists the files to touch, in order, and the commands to check your work. After any
recipe, run **all** the tests (`npm test`).

### 4.1 Add a standard function (for example `HYPOT(X, Y)`)

Standard functions live in the **engine**, not in the ladder code. Once the engine has one, a
function box can call it.

1. `engine-js/functions.js`: add an entry to `DEFS`, next to similar ones:
   ```js
   HYPOT: { params: ["X", "Y"], result: t => realOf(t[0]), impl: a => Math.hypot(Number(a[0]), Number(a[1])) },
   ```
   If it should refuse some argument types, add a `case "HYPOT":` in `validateDefinitionArgTypes`.
2. `web-ide/ladder/ld-help.js`: add its description to the `FN` table, so "What it does" explains it:
   ```js
   HYPOT: ["Length of the hypotenuse: SQRT(X*X + Y*Y).", { X: "ANY_REAL", Y: "ANY_REAL" }, "ANY_REAL"],
   ```
3. Add the name to a group in `STANDARD_FUNCTION_GROUPS` (`ld-catalog.js`): the palette's
   **Standard functions** picker lists it and a function box suggests it while typing.
   `test/ld-functions.test.js` fails while an engine function is in no group.
4. Add a test: a small case in `test/ld-basic.test.js`, group F, for example:
   ```js
   test("F13 HYPOT box", () =>
     behaves(program(["R:REAL", "Y:BOOL"], [rung(call("HYPOT", { X: "3.0", Y: "4.0" }, { out: "R" }), coil("Y"))]),
       [[{}, { R: 5 }]]));
   ```
5. Commands:
   ```sh
   node --test test/ld-basic.test.js
   npm run bundle          # the engine changed: rebuild the browser copy
   npm test
   ```

### 4.2 Add a standard function block (for example a `BLINK` block)

Also in the **engine**. A new block then appears in the palette's **Blocks** group by itself.

1. `engine-js/stdlib.js`:
   - in `FB_DEFS`, its pins: `BLINK: { inputs: { EN_BLINK: "BOOL", PT: "TIME" }, outputs: { Q: "BOOL" } }`
     (the first BOOL input takes the rung power, the first BOOL output gives it back);
   - in `FACTORIES`, a function that makes one instance with an `execute()` method (see `makeTimer`
     for a block that uses time).
2. `web-ide/ladder/ld-help.js`: add a line to the `FB` table: what it does, and a word about each pin.
3. Add tests in group E of `test/ld-basic.test.js` (two behaviours: the normal case and an edge
   case).
4. Commands:
   ```sh
   node --test test/ld-basic.test.js test/ld-help.test.js
   npm run bundle
   npm test
   ```
   `test/ld-help.test.js` fails if a standard block has no description, so step 2 is not forgotten.

### 4.3 Add a palette button for something that already exists

The palette is built in `renderPalette()` in `ld-tab.js`: a list of groups, each with
`[spec, symbol, label]` entries. `spec` is what `ld-edit.js create()` turns into a new element.

1. Add the entry to the right group, for example a ready-made "Move 0":
   `[{ kind: "move" }, "MOV", "Move"]`.
2. If the new button needs a new starting value, handle its `spec` in `create()` in `ld-edit.js`.
3. Check by hand in the IDE (open `web-ide/index.html`, Ladder tab, click the button with nothing
   selected: it starts a new rung). Then `npm test`.

### 4.4 Add a new kind of element

This is the biggest change: an element kind is known by many files. Example: a new output
`"inc"` that adds 1 to an INT when the rung is powered.

| Step | File | What to add |
|---|---|---|
| 1 | `FORMAT-v2.md` | Document the new kind: its JSON, its rules, the ST it makes. |
| 2 | `ld-catalog.js` | An entry in `LOGIC_KINDS` (left side) or `OUTPUT_KINDS` (right side) with its fields. The shape check (`ld-schema.js`) then accepts it. |
| 3 | `ld-model.js` | A small factory, like `const inc = (project, name) => ({ id: newId(project, "o"), inc: name })`. |
| 4 | `ld-edit.js` | A `case "inc":` in `create()`. |
| 5 | `ld-validate.js` | The meaning checks in `checkLogic` or `checkOutput` (here: the variable exists and is an integer). |
| 6 | `ld-codegen.js` | The ST in `gen()` (logic) or `output()` (outputs). Here: `guarded(P, \`${out.inc} := ${out.inc} + 1;\`)`. |
| 7 | `ld-layout.js` | Its size in `measure()` or `measureOutput()` (a text box is the easiest: `measureTextBox`). |
| 8 | `ld-render.js` | How it is drawn (`DRAW` table) and its tooltip (`describe`). |
| 9 | `ld-live.js` | What the live view shows for it in `evaluate()`. |
| 10 | `ld-help.js` | Its "What it does" sentence in `describe()`. |
| 11 | `ld-props.js` | Its fields in `nodeForm()` (and a title in `titles`). |
| 12 | `ld-tab.js` | A palette button (4.3). |
| 13 | tests | Behaviour tests in `test/ld-basic.test.js`, a refusal test in group H, a layout test in `test/ld-layout.test.js`. |

Commands while you work:

```sh
# write a small file by hand with the new element, then:
node tools/ladder-st.js /tmp/inc-test.ld.json --run 3 --set N=1 --show N
node --test test/ld-basic.test.js test/ld-layout.test.js test/ld-codegen.test.js
npm test
```

`test/ld-random.test.js` does not need to change: it only uses contacts, compare boxes, series and
parallel.

### 4.5 Add a field to the property panel

Fields are made in `ld-props.js`, in `nodeForm()` (one `case` per kind) or in `blockForm()` /
`callForm()`. Use the helpers that already exist, so the field is checked and undoable:

```js
// a text field bound to node.comment; empty removes the key
const comment = this.field("Comment", el("input", { value: node.comment || "" }), "comment");
this.bind(node, "comment", comment, "edit comment", true);

// a variable field with suggestions (filter: which variables fit; "INT": type offered when declaring)
this.varField(node, "to", "To", isValue, "INT");
```

Check in the IDE: select the element, change the field, press Enter, then Ctrl+Z must undo it.

### 4.6 Change or add a "What it does" description

All descriptions are in `ld-help.js`:

- `FN`: standard functions: `NAME: [sentence, { input: generic type }, result type]`;
- `FB`: standard blocks: `NAME: [sentence, { pin: meaning }]`;
- `CONTACT`, `COIL`, and `describe()` for every other element.

For your own FUNCTIONs and FUNCTION_BLOCKs nothing is written here: type a **Description** for the
POU (POUs panel, or the FUNCTION header), and it is shown.

```sh
node --test test/ld-help.test.js
```

### 4.7 Change the file format

The format (`FORMAT-v2.md`) is still a **draft**, so it may change, but every change has to keep
old files working:

1. Write the change in `FORMAT-v2.md` first (and in its section 11, *Changes from version 1*, if it
   matters for v1 files).
2. Shape: `ld-catalog.js` kinds and `ld-schema.js`. Meaning: `ld-validate.js`. ST:
   `ld-codegen.js`.
3. If an old file would now mean something else or be refused, it needs an upgrade step in
   `ld-schema.js` `upgrade()`, or a new version number.
4. If the change alters the generated ST on purpose, `test/ld-golden.test.js` fails and shows the
   first changed line. Save the new ST and look at every change before committing:
   ```sh
   node tools/ladder-golden.js
   git diff -- '*.st'
   ```
5. Check that every example and test file still opens **and is saved byte for byte the same**:
   ```sh
   npm test                                   # TEST01, TEST02 and examples are all checked
   node tools/ladder-test01.js && node tools/ladder-test02.js && git diff --stat
   ```
   If the tools rewrite files, `git diff` shows exactly what your change did to them.

### 4.8 Add or change a hardware model

The models are the SDK's board files, one per model: `sdk/boards/<id>/board.json` (format in
`sdk/boards/README.md`). The IDE never holds its own copy.

1. Edit a board file, or copy one to `sdk/boards/<new-id>/board.json` and change it (set
   `"status": "planned"` while it has no pins yet: it is listed greyed).
2. From the repository root: `node sdk/tools/cq-board.js`. It checks the file (pins used twice,
   reserved pins, overlapping addresses, ADC channel ↔ pin, buses and expanders) and rewrites
   `io-profiles/hardware-models.js`, the model's `PINOUT.md` and its C table `board.c`.
3. In the IDE: choose the model in the toolbar (**Model**). `npm test` fails while a generated
   file is out of date.

A ladder file remembers the model it was last set to in `meta.hardware`; opening it selects that
model (FORMAT-v2 §1, `meta`).

### 4.9 Add an example or a test file

- **An example for the Examples menu:** put `NAME.ld.json` in `examples/`, then `npm run bundle`
  (it rewrites `examples/index.js`). `test/ld-io.test.js` fails if you forget.
- **A behaviour test:** add a case to `test/ld-basic.test.js` (the helpers at the top build a small
  program from short specs, e.g. `"N:INT=5"`, `no("A")`, `coil("Y")`), then
  `node tools/ladder-basic-export.js` to refresh the TEST03 files.
- **A larger example program:** add it to `tools/ladder-test02.js`, run the tool, and add its
  behaviour test to `test/ld-test02.test.js`.

---

## 5. Which test checks what

| Test file | Checks |
|---|---|
| `ld-schema.test.js`, `ld-validate.test.js` | the file checks (stages 2–4) and their messages |
| `ld-codegen.test.js` | the generated ST is exactly as `FORMAT-v2.md` §9 shows, and behaves |
| `ld-golden.test.js` | the ST of every example, TEST01 and TEST02 file is exactly its saved `golden/*.st` (catches renumbered `LD_` names, moved lines, …) |
| `ld-basic.test.js` | 100 small programs: every element and block, and 20 refusals |
| `ld-random.test.js` | 500 random rungs: the engine, the live view and a direct evaluation agree; no overlaps |
| `ld-test01.test.js`, `ld-test02.test.js` | the IEC Annex F examples and the 12 basic examples, over time |
| `ld-model.test.js`, `ld-edit.test.js` | editing operations, undo, ids |
| `ld-layout.test.js` | positions and wires |
| `ld-io.test.js` | open / save / autosave, the examples bundle is up to date |
| `ld-functions.test.js`, `ld-en-eno.test.js` | FUNCTIONs drawn in ladder, `@` wires, EN / ENO |
| `ld-stsync.test.js`, `ld-runerrors.test.js`, `ld-live.test.js`, `ld-help.test.js` | the ST link, errors back to the rung, the live view, "What it does" |
| `ld-ioprofile.test.js` | the board profiles |

**Browser checks** are not part of `npm test`. They are short Playwright scripts (Chromium):

```js
// save as /tmp/check.js and run: node /tmp/check.js
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("file://" + process.cwd() + "/web-ide/index.html");
  await page.evaluate(() => localStorage.setItem("st-ide.tab", "ladder"));
  await page.reload();
  await page.waitForFunction(() => window.ladderTab);
  console.log(await page.evaluate(() => ladderTab.problems.length), "problems");
  await page.screenshot({ path: "/tmp/ladder.png" });
  await browser.close();
})();
```

`window.ladderTab` (the Ladder tab) and `window.ideApp` (the IDE) are there to be driven like this.

---

## 6. Rules to remember

- **Ids are unique in the whole file**, PROGRAM and LD FUNCTIONs together (`model.allIds`).
- **Never edit generated files** (section 2); run their tool instead.
- **After any change in `engine-js/`, run `npm run bundle`**, or the browser keeps running the old
  engine (`web-ide/st-runtime.js`).
- **A FUNCTION has no memory**: no edge contacts and no blocks inside an LD FUNCTION.
- **Block outputs are read only** on rungs (`T1.Q` in a contact is fine; a coil on `T1.Q` is
  refused), and block inputs cannot be read (IEC 61131-3 Table 32).
- **Every change goes through `ctx.change()`** in the browser, so it is checked, saved and undoable.
- **Values in the live view are the end of the last scan**; see `planB-Phase 5.md` for its limits.
