# Phase 1: core ladder logic, no UI

Status: done. Everything here runs in Node and in the browser, with no DOM code.
The rules come from `FORMAT-v1.md`, frozen at the time. The format has since moved to version 2 (`FORMAT-v2.md`, adds EN/ENO; see `planC-EN-ENO.md`).

Run the tests from `jsengine/st-engine/`:

```
node --test test/ld-schema.test.js test/ld-validate.test.js test/ld-codegen.test.js test/ld-model.test.js
npm test        # whole engine + ladder suite
```

## Files

| File | Job | Main functions |
|---|---|---|
| `ld-catalog.js` | Node kinds, enums, the §8 name rule, block interfaces from `STEngine.stdlib.FB_DEFS` and from user POUs | `checkName`, `blockDef`, `pouInterface`, `pouTable`, `paletteBlocks`, `defaultPowerIn/Out` |
| `ld-schema.js` | §7 stages 2–3: format/version, field types, required and unknown keys, one kind per node, enums, list lengths | `checkHeader`, `checkShape` |
| `ld-validate.js` | §7 stage 4: names, duplicates, ids, declared variables, BOOL contacts/coils, block pins and types, addresses, instance placed once, POU vs. source | `validate`, `classifyOperand` |
| `ld-codegen.js` | Project → ST text plus a line map; stage 5 compile | `generate`, `lookup`, `compileCheck` |
| `ld-check.js` | The full load pipeline (stages 1–5) for `ld-io.js` to call in Phase 4 | `checkText`, `checkObject`, `formatErrors` |
| `ld-model.js` | Create and edit a project: variables, rungs, nodes, ids, normalized trees, file text | see below |

`ld-check.js` is new; it was not in the original plan. It keeps the pipeline testable
without a browser, so `ld-io.js` only has to deal with files and the error box.

### Loading the files

Each file works both ways:
- **Browser:** load `st-runtime.js` and then the ladder files in this order:
  `ld-catalog`, `ld-model`, `ld-schema`, `ld-validate`, `ld-codegen`, `ld-check`.
  They become `window.LD.catalog`, `LD.model` and so on.
- **Node:** use `require("./ld-check")` etc. The engine is read from `../../engine-js/index`.

### Errors

Stages 1–4 return `[{ path, message }]`, with paths such as
`rungs[2].logic.series[1].var`. `formatErrors` turns them into `path: message` lines.
All errors from one stage are returned together.

`checkText(text)` returns:
- `ok`: true means the file may replace the diagram (stages 1–4 passed).
- `stage`: the stage that failed (1–4), or 5 when the file was accepted.
- `runnable`: false when the generated ST does not compile (stage 5). The file still loads, but Run stays blocked.
- `compile.errors[0]`: `{ message, line, path, userLine, converterBug }`. `path` and
  `userLine` point into the `expr`, `execute` or POU text. `converterBug` is true when
  the error is outside user-typed text.

### The line map

`generate(project).map` is a list of `{ kind, id, path, start, end, user }`, with 1-based ST lines.
`kind` is one of:
- `pou`, `expr`, `execute` (`user: true`)
- `rung`, `variable` (`user: false`)

`lookup(map, line)` gives the most specific entry and prefers user text. Phase 5 uses it to
turn compile and runtime errors into rungs, and the live view can use it for rung highlighting.

### Model API (`ld-model.js`)

- **Project:** `createProject`, `clone`, `toJSON` (fixed key order; leaves out an empty `pous`).
- **Ids:** `newId(project, "r" | "n" | "o" | "p")`. Ids are never handed out twice, even before the node is inserted.
- **Node factories:** `contact`, `compare`, `expr`, `block`, `series`, `parallel`, `coil`, `move`, `func`, `execute`.
- **Variables:** `addVariable`, `updateVariable`, `removeVariable`, `renameVariable`.
  `renameVariable` updates every structured reference. It returns the ids of `expr`/`execute` boxes whose text still uses the old name, so the editor can warn.
- **Rungs:** `addRung`, `removeRung`, `moveRung`, `findRung`.
- **Logic:** `appendLogic`, `insertSeries`, `insertParallel`, `removeNode`, `updateNode`, `addOutput`, `findNode`.
  After every edit the tree is normalized:
  - no series inside a series, and no parallel inside a parallel;
  - a group with one item collapses to that item;
  - empty logic becomes `null`.
- **POUs:** `addPou`, `removePou`.

The model never checks meaning. The editor runs `validate` after each change and shows the problems.

## How the ST is generated

The generated ST is the same as §9 of `FORMAT-v1.md` and as both `examples/*.st` files, line for line. Tests check this.

- Expressions carry a precedence, so parentheses only appear where they are needed.
  A series inside a parallel is always bracketed, so the ST reads like the drawing.
- `P`/`N` contacts call their hidden `R_TRIG`/`F_TRIG` where they appear, in drawing order.
- **A block inside a parallel branch** (not shown in the spec):
  - The power before the parallel is first stored in an `LD_P_n` variable, so each branch's block gets it. Example: `LD_P_1 := A; T1(IN := LD_P_1 AND B, …); Y := T1.Q OR (LD_P_1 AND C);`.
  - A branch evaluated before a block-bearing branch is also stored first. That way it can't see values the block call changes.
- Hidden names are numbered across the whole file, in the order they are created.
  Each one gets a `(* hidden: … *)` comment.

## Validation rules beyond the written spec

These make the format stricter without changing what a valid file means:
- **Comparisons:** the engine compiles any comparison, even `STRING = TIME`, so `compare` has its own rule: both sides numeric, or both the same type.
- **Variable names:** a variable cannot be named after a standard block (`TON`) or an elementary type (`INT`).
- **Addresses:** two variables at the same address need the same type (the compiler rule). Aliases of the same type are allowed.
- **`execute` boxes:** `EXIT`/`CONTINUE` only inside a `FOR`/`WHILE`/`REPEAT` in the box. `RETURN` is never allowed. Declaration keywords are rejected.
- **Generated names:** `expr`/`execute` text may not use generated `LD_…` names.
- **Type checks** use the engine:
  - `types.canAssignImplicit` for variables;
  - a one-line test compile for literals and standard function calls.

  So the rules always match the compiler.

## Answers to the open questions (defaults used)

1. `FB_MOCK_PERIPH_CHIPID` is hidden from the palette (`PALETTE_HIDDEN` in `ld-catalog.js`). It is still valid in a file.
2. Addresses are emitted as `Name AT %IX0.0 : BOOL;`. The engine stores located variables in the process image, so a simulator or test reads them by address (`vm.image.get("%MX0.0")`), not by name.
3. User FUNCTION_BLOCKs from `pous` appear in the palette when they have a BOOL input and a BOOL output. Blocks written in the ST tab are not imported.

## How to extend

- **New engine block:** add it to `FB_DEFS`. The catalog, validation, codegen and palette pick it up.
- **New node kind:**
  1. Add it to `LOGIC_KINDS`/`OUTPUT_KINDS` in `ld-catalog.js`. The schema reads its fields from there.
  2. Add a check in `ld-validate.js` (`checkLogic`/`checkOutput`).
  3. Add a case in `gen`/`output` in `ld-codegen.js`.
  4. Add a factory in `ld-model.js`.
  5. Add a test fixture.
  6. In Phase 3, add the symbol in `ld-render.js`.
- **New format version:** `ld-catalog.VERSION` is the version the editor writes and `READ_VERSIONS` the ones it reads. `ld-schema.upgrade()` turns an older file into the current version after the shape check; `ld-check.checkObject` and the autosave loader call it. Done for v1 → v2.

## Next: Phase 2 (tabs)

`tabs.js` and an `index.html` edit add the **ST Editor** and **Ladder** tabs, and the ladder scripts are loaded in the order above.
