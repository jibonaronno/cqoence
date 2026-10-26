# Plan D: FUNCTION bodies drawn in ladder (PROGRAM / FUNCTIONS tabs)

Status: **done** (D1–D2: 2026-10-23, D3–D4: 2026-10-26). Next (not planned yet): FUNCTION_BLOCK
bodies in ladder as a third sub-tab. Format v2 stays a draft until the user freezes it. Builds on plan C (EN/ENO, format v2 draft).
Plan C phase C2 (drawing `call` boxes) is folded into this plan as D2.

## Decisions (2026-10-23)

1. **Data wires:** `@box` operands, so boxes connect directly as in the IEC drawing.
2. **FUNCTION_BLOCK bodies in ladder:** later, as a third sub-tab (FUNCTION_BLOCKS). The format
   already allows `kind` + `language`; the validator answers "FUNCTIONs only for now".
3. **ST functions:** listed in the FUNCTIONS tab next to the ladder ones. ST function blocks
   stay in the POUs side panel.
4. **Format v2 stays a draft.** The user decides on the freeze after more IEC ladder drawing tests.

## D1 result

- Format (`FORMAT-v2.md` §2, §2.1, §4.1, §5, §6, §7, §9b, §11): `pous[].language`, LD FUNCTION
  shape and scope rules, `@id` box wires, per-scope hidden names.
- `examples/weigh-ld-body.ld.json` + `.st`: the drawing above as JSON. It generates exactly the IEC
  chain and gives the same results as `examples/weigh-function.ld.json` (WEIGH in ST) in all six
  test scans.
- Code: `ld-catalog.js` (LD interfaces, `pousBefore`, `callResultType`), `ld-schema.js` (LD POU
  shape, v1 guards), `ld-validate.js` (scopes, function rules, wires, call order),
  `ld-codegen.js` (per-scope generation, LD FUNCTIONs, wires). `ld-pous.js` lists an LD function
  without crashing and renames calls inside LD bodies; editing it comes with D3.
- Tests: `test/ld-functions.test.js` (9 tests); all 97 tests pass.
- **Changed from the design below:**
  - `set`/`reset` coils **are allowed** in a FUNCTION. A FUNCTION's variables start fresh on
    every call, so `IF P THEN X := TRUE; END_IF;` is well defined; only `block` nodes and `P`/`N`
    contacts need memory and are rejected.
  - A `call` box now always gets `LD_R_n` when the function returns a value (it may be wired on),
    typed by the function's result type; `out` is optional.
  - The `ld-model.js` helpers (`addFunction`, `renameFunction`, …) move to D3, where the UI uses them.

## D2 result

- **Drawing** (`ld-layout.js`, `ld-render.js`, `ladder.css`): `call` boxes as IEC 61131-3 2.5.1.1 rules 10/11
  (EN/ENO top row, result below ENO without a name, then `outs`); blocks and function boxes share one
  `measureBox`. `@id` inputs become `layout.links`, drawn as wires from the source box's result pin:
  straight on the same row, one vertical step otherwise.
- **Editing** (`ld-props.js`): function picker (this file's FUNCTIONs, common and conversion functions,
  any engine function can be typed); changing the function keeps input values in order; one field per
  input with variable and `@box` suggestions (earlier boxes of the rung that return a value);
  `+ input` / `− input` for extensible functions; optional *Result to*; user FUNCTION outputs.
- **Blocks with EN/ENO** (`ld-props.js`, added after D2 on user report): the block form has an
  **EN / ENO** switch, and the Power in / Power out lists offer `EN` / `ENO` (plan C step 8, which D2
  had missed). With EN on, the block's old power input (TON's `IN`) becomes an ordinary input.
- **Palette** (`ld-tab.js`, `ld-edit.js`, `ld-model.js`): **Function box** in *Boxes* inserts an `ADD`
  box with its inputs listed. `ld-model.allIds` now includes the ids inside LD FUNCTION bodies, so new
  ids never collide with them.
- **Checked:** layout tests (rules 10/11, straight and bent wires, unresolved wire text, palette factory,
  ids); all 100 tests pass. In Chromium: the WEIGH body draws like the IEC figure, and a box built from
  the palette (ADD → MUL, `@n2` wire, third input, result) generates ST that compiles, with no console errors.

## D3 result

- **Sub-tabs** (`ld-functions.js`, `index.html`, `ladder.css`): a strip above the diagram with
  **PROGRAM \<name\>** and **FUNCTIONS (n)**; a tab turns red when its scope has problems.
- **FUNCTIONS tab:** one chip per FUNCTION in file order with its language (LD / ST); **+ LD function**
  (`FN_Ladder1 : INT` with input `X`, no rungs yet), **+ ST function** (a small template); ↑ / ↓ swap
  with the neighbouring function; ✕ deletes, refused with a console message while the program or another
  POU still uses it. *Changed from the sketch:* the list is a row of chips above the canvas rather
  than a column beside it, so the canvas keeps its width.
- **LD function:** the normal canvas, property panel and palette edit its body. The canvas header shows
  `FUNCTION <name> : <result type>`; renaming updates every call and the result inside the body. The
  palette has no blocks and no P/N contacts. The Variables panel shows the function's INPUT / OUTPUT / VAR
  table (no addresses, elementary types) and a note about the result and `ENO`.
- **ST function:** a source pane replaces the canvas (name, interface summary, source; Ctrl+Enter applies).
- **Scopes** (`ld-model.js` `scopeView`, `ld-tab.js`): the editor, property panel, Variables panel and
  palette work on the current scope through a project-shaped view whose `variables` / `rungs` are the
  function's arrays; ids stay unique in the whole file. Problems keep whole-file paths; the Problems list
  shows all of them (`WEIGH › pous[0]…`) and clicking one switches to its scope and selects the element.
- **Model helpers:** `addFunction`, `renamePou` (calls, func outputs, block types, the result inside its
  own body, ST headers; reports ST text that still uses the old name), `pouUsers`, `movePou`;
  `renameVariable` now also renames function-box inputs and `out`.
- **POUs side panel:** FUNCTION_BLOCKs only (written in ST); FUNCTION_BLOCK bodies in ladder come later
  as a third sub-tab.
- **Checked:** 2 new Node tests (102 pass). In Chromium, from `examples/weigh-ld-body`: open WEIGH's ladder
  body, insert a contact (file-unique id), jump from a problem into the function, rename WEIGH (program call
  and result follow), delete refused, add ST and LD functions, back to PROGRAM; the file still validates and
  compiles, and there are no console errors.

## D4 result

- **Palette group *Functions*** (`ld-tab.js`): the file's FUNCTIONs (LD and ST) as items; clicking one
  inserts its function box. In the PROGRAM all of them; inside an LD FUNCTION only those above it
  (`catalog.callableFunctions`), with a note when there are none.
- **Standard function picker:** a *Standard function…* list in the same group, grouped as IEC 61131-3
  tables (arithmetic, comparison, selection, bit shift, conversion incl. BCD, string;
  `catalog.standardFunctionGroups`); choosing one inserts its box.
- **New boxes** (`ld-edit.create`): a standard function lists every input, empty (all are required); a
  FUNCTION of the file starts with none wired, so its inputs keep their declared default until set (the
  property panel lists them all). The property panel's function list uses the same callable rule.
- **Checked:** 1 new Node test (103 pass). In Chromium: on the PROGRAM tab a rung
  `scale_ready ─[EN WEIGH ENO]─( weigh_ok )` built only from the palette and property panel generates
  `LD_R_1 := WEIGH(EN := scale_ready, …, ENO => LD_ENO_1); weigh_ok := LD_ENO_1;`; the picker inserts an
  `INT_TO_BCD` box; inside WEIGH the group offers only functions moved above it; no console errors.

---

The plan as designed (kept for reference):

## Goal

Inside the Ladder tab, two sub-tabs:

- **PROGRAM**: the main program, as today. Its palette gets a **Functions** group listing
  the user's functions, ready to drop on a rung as `call` boxes.
- **FUNCTIONS**: any number of user FUNCTIONs whose **bodies are drawn in ladder**, like the
  IEC 61131-3 Annex F `WEIGH` (body in LD):

```
FUNCTION WEIGH : WORD   (* body in LD *)
 | weigh_command    +------------+        +------------+        +------------+              |
 +------| |---------|EN       ENO|--------|EN       ENO|--------|EN       ENO|------( )-----+
 |                  | BCD_TO_INT |        |    SUB     |        | INT_TO_BCD |      ENO     |
 |  gross_weight ---|IN          |--------|IN1         |--------|IN          |---- WEIGH    |
 |                  +------------+        |            |        +------------+              |
 |                  tare_weight ----------|IN2         |                                    |
 |                                        +------------+                                    |
END_FUNCTION
```

IEC 61131-3 allows the body of any POU in any language (2.5.1.3, Annex F shows WEIGH's body
in IL, ST, LD and FBD). A FUNCTION has no memory, so its ladder body is a subset of the
program's (see D1 rules).

## What exists today

- `pous[]` entries hold **ST text** only (`source`). The POUs side panel edits that text.
- The rung editor, property panel, Variables panel and `ld-model`/`ld-edit` helpers all work
  on an object with `variables` and `rungs`: the project. An LD function body can have the
  same shape, so these parts can be reused by pointing them at a **scope** (the program or
  one function) instead of always at the project.
- `call` boxes exist in the format (plan C1) but are drawn as a `?` placeholder.

## D1. Format, generation, validation (no UI)

### Format v2 additions (v2 is still a draft, so they go into v2 before the freeze)

A `pous[]` entry gets a `language` key:

```json
{ "id": "f1", "name": "WEIGH", "kind": "FUNCTION", "language": "LD", "returnType": "WORD",
  "comment": "IEC 61131-3 Annex F",
  "variables": [
    { "name": "weigh_command", "type": "BOOL", "section": "VAR_INPUT" },
    { "name": "gross_weight",  "type": "WORD", "section": "VAR_INPUT", "comment": "BCD" },
    { "name": "tare_weight",   "type": "INT",  "section": "VAR_INPUT" }
  ],
  "rungs": [
    { "id": "f1r1", "logic": { "id": "f1n1", "series": [
        { "id": "f1n2", "contact": "NO", "var": "weigh_command" },
        { "id": "f1n3", "call": "BCD_TO_INT", "args": { "IN": "gross_weight" } },
        { "id": "f1n4", "call": "SUB", "args": { "IN1": "@f1n3", "IN2": "tare_weight" } },
        { "id": "f1n5", "call": "INT_TO_BCD", "args": { "IN": "@f1n4" }, "out": "WEIGH" } ] },
      "outputs": [ { "id": "f1o1", "coil": "normal", "var": "ENO" } ] }
  ] }
```

| Key | Rule |
|---|---|
| `language` | `"ST"` (default, needs `source`) or `"LD"` (needs `variables`, `rungs`, and `returnType` or none for a void function; no `source`) |
| `returnType` | elementary type; the function name is then a writable variable of that type (as in ST) |
| `variables` | sections `VAR_INPUT`, `VAR_OUTPUT`, `VAR` (locals). No `address`, no `VAR_GLOBAL`, no FB types. `init` allowed (input default / local start value) |
| `rungs` | as in the program, with the function restrictions below |

**Function-body restrictions** (IEC: a FUNCTION has no memory and cannot hold FB instances):
no `block` nodes, no `P`/`N` contacts (they need a hidden `R_TRIG`/`F_TRIG`), no `set`/`reset`
coils on outputs (they would rely on the previous value). Allowed: `NO`/`NC` contacts,
`normal`/`negated` coils, `compare`, `expr`, `call`, `move`, `func`, `execute`.

**Result and ENO.** The function name (`WEIGH`) is a target for `out`, `move`, `func` and,
if BOOL, coils. `ENO` is a BOOL target for coils (`( ) ENO` in the drawing) and moves.

**Data wires between boxes: `"@<id>"` operands (new).** An operand `"@f1n3"` means "the result
of call box `f1n3`", which must be an earlier `call` in the same rung with a result. This is
the wire `BCD_TO_INT --- IN1 of SUB` in the drawing, with no variable in between. `out` becomes
optional when a box's result is only wired on. `@` operands work in the program too.
(The alternative is to keep variables only, as in plan C; see question 1.)

### Generated ST for an LD function

```
FUNCTION WEIGH : WORD
VAR_INPUT
  weigh_command : BOOL;
  gross_weight : WORD;  (* BCD *)
  tare_weight : INT;
END_VAR
VAR
  LD_ENO_1 : BOOL;  LD_R_1 : INT;  ...   (* hidden, per function *)
END_VAR
(* Rung f1r1 *)
LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := LD_R_1, IN2 := tare_weight, ENO => LD_ENO_2);
LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := LD_R_2, ENO => LD_ENO_3);
IF LD_ENO_3 THEN WEIGH := LD_R_3; END_IF;
ENO := LD_ENO_3;
END_FUNCTION
```

- Functions are emitted in `pous` order, before the PROGRAM; a function may call functions
  listed above it (ST or LD), as today. Hidden `LD_` names are numbered per POU.
- The line map gets entries for function rungs and nodes (`pous[i].rungs[j]…`), so compile
  errors point into the right function.

### Code

| File | Change |
|---|---|
| `FORMAT-v2.md` | §2 `language`, LD function shape and rules; §4.1 `@` operands; §9b example (the drawing above + a program calling it) |
| `ld-catalog.js` | `POU_FIELDS` per language; `pouInterface` for LD functions from `variables`/`returnType` (no parse); allowed node kinds per scope |
| `ld-schema.js` | `language`, LD POU fields, `rungs`/`variables` inside POUs; v1 files cannot use them |
| `ld-validate.js` | per-scope variable tables (program, each function); function rules; result/ENO targets; `@` operand resolution and types; no recursion / no call to a later function |
| `ld-codegen.js` | generate LD functions; per-scope hidden names; `@` operands → `LD_R_n`; line map |
| `ld-model.js` | `addFunction`, `removeFunction`, `renameFunction` (updates calls), `moveFunction`; scope helpers |
| tests | `test/ld-functions.test.js`; `examples/weigh-ld-body.ld.json` (WEIGH body in LD + program) compared to expected ST and run on the VM |

## D2. Drawing and editing `call` boxes (was C2)

- **Box layout as IEC draws it** (IEC 61131-3 Ed.2, 2.5.1.1, graphical representation rules 10
  and 11): `EN` and `ENO` at the uppermost left and right positions, on the rung wire; inputs below
  `EN`; "the function result shall be shown at the next position below the ENO output", with no
  output name shown; `outs` below that.
- **Data wires:** an `@` operand is drawn as a wire from the source box's result pin to the
  input pin. Boxes in a series are adjacent, so this is a straight line (same row) or one elbow.
- **Property panel:** function picker (standard functions + user functions above this scope),
  one field per input (variable, literal or `@box` dropdown), result target, "+ input" for
  extensible functions (`ADD`, `MAX`, …).
- Files: `ld-layout.js`, `ld-render.js`, `ld-props.js`, `ld-editor.js`, `ld-edit.js`, `ladder.css`.

## D3. PROGRAM / FUNCTIONS sub-tabs

```
┌ toolbar (shared) ───────────────────────────────────────────────────────────┐
│ [ PROGRAM ] [ FUNCTIONS ]                                                    │
├ palette ┬ FUNCTIONS: list ┬──────── canvas: rungs of the selected scope ─┬ side panel ┤
│         │ WEIGH  (LD)     │ FUNCTION WEIGH : WORD   [name] [type] [comment]│ Variables  │
│         │ Clamp  (ST)     │  rungs …                                       │ (inputs,   │
│         │ + LD  + ST      │ END_FUNCTION                                   │  outputs,  │
│         │ ↑ ↓ rename ✕    │                                                │  locals)   │
└─────────┴─────────────────┴────────────────────────────────────────────────┴────────────┘
```

- **Scope:** `ld-tab.js` keeps `scope = { kind: "program" } | { kind: "function", id }`. The
  editor, property panel, Variables panel, palette and undo history work on the current scope's
  `variables` and `rungs`. Selection and problems are per scope; the Problems list shows all
  scopes, and clicking one switches tab and scope.
- **FUNCTIONS tab:**
  - list of functions in `pous` order, with a language badge;
  - **+ LD function** makes `FUNCTION NewFunction : INT` with one input and an empty rung;
  - **+ ST function** opens the existing ST editor for that entry;
  - rename (updates every call), delete (refused while called), move up/down (order matters);
  - header fields: name, return type (or none), comment.
- **Variables panel in a function:** sections INPUT / OUTPUT / VAR only; no Address column; no
  Global table; the return value and `ENO` are listed read-only for reference.
- **Palette in a function:** NO/NC contacts, normal/negated coils, compare, ST condition,
  function box (standard + user functions above this one), move, func, ST statements. No
  blocks, no P/N contacts, no set/reset coils.
- **POUs side panel:** keeps ST FUNCTION_BLOCKs. ST FUNCTIONs move to the FUNCTIONS tab (question 3).

## D4. PROGRAM palette with user functions, docs

- New palette group **Functions**: every user FUNCTION (ST and LD) as an item; inserting it
  creates a `call` box with all inputs listed and empty. A **Standard function…** item opens a
  picker for `ADD`, `SUB`, `BCD_TO_INT`, ….
- Docs: `FORMAT-v2.md`, `planB` notes, README ladder section, compliance statement (LD bodies of
  FUNCTIONs).

## Phases and estimate

| Phase | Content | Estimate | Checked by |
|---|---|---|---|
| D1 | Format, codegen, validation, `@` wires, WEIGH-in-LD example | 1.5–2 days | Node tests |
| D2 | Draw and edit `call` boxes and data wires | 1.5–2 days | layout tests + browser |
| D3 | PROGRAM / FUNCTIONS sub-tabs, scopes, function list | 2–3 days | browser |
| D4 | Program palette functions group, docs | ½–1 day | browser |

Format v2 stays a draft after D1; the user decides on the freeze after more IEC ladder drawing tests.

## Done when

- The WEIGH body above can be drawn in the FUNCTIONS tab, appears in the PROGRAM palette,
  and a program rung `scale_ready --[EN WEIGH ENO]--( weigh_ok )` generates ST that compiles and
  gives the same results as the ST version (`examples/weigh-function.ld.json`).
- Existing programs and examples generate unchanged ST.

## Questions

1. **Data wires:** add `@box` operands so boxes connect directly as in the IEC drawing
   (recommended), or keep variables only (user declares `gross_int`, `net_int` as locals)?
2. **FUNCTION_BLOCK bodies in ladder:** later, as a third sub-tab (recommended: the format above
   already allows `kind: "FUNCTION_BLOCK"` with `language: "LD"`), or in this plan?
3. **ST functions:** show them in the FUNCTIONS tab next to LD functions (recommended), or keep
   them in the POUs side panel?
