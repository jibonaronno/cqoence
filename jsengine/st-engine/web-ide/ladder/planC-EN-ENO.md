# Plan C: EN/ENO in the ladder editor

Status: **plan, not started** (2026-10-23).

## Why

The ST engine supports EN/ENO (commits `414c1ca`, `4fdcb98`). IEC 61131-3 Table 20,
footnote a: *"Features, if chosen by a vendor, shall be in effect for all languages
supported by the vendor (IL, ST, LD, FBD)."* We support ST and LD, so LD needs EN/ENO too.

In IEC LD, EN/ENO is how a box sits on a rung:

- **Rung power goes into `EN`, and the rung continues from `ENO`.**
- This works for any function or function block, even one with no BOOL pins (`ADD`, `BCD_TO_INT`).
- Boxes can be chained: `--| |--[EN BCD_TO_INT ENO]--[EN SUB ENO]--[EN INT_TO_BCD ENO]--( )--`.
  This is the Annex F WEIGH example.

## What the editor can do today (FORMAT-v1)

| Element | Where on the rung | Power handling | Gap |
|---|---|---|---|
| `block` (TON, CTU, user FB) | logic side | power into `powerIn` (default: first BOOL input), rung continues from `powerOut` (default: first BOOL output) | `EN`/`ENO` cannot be chosen; FBs without BOOL pins cannot sit on a rung |
| `func` output | right side only | `IF P THEN out := F(a, b); END_IF;` | no `ENO`, so it cannot be chained or report an error; a function can never be in the middle of a rung |

Block pin lists come from `STEngine.stdlib.FB_DEFS` and from parsing the user POU's
`VAR_INPUT`/`VAR_OUTPUT` (`ld-catalog.js` `blockDef`, `pouInterface`). The implicit
`EN`/`ENO` are in neither list.

## Design

### D1. `block`: allow `EN` / `ENO` as power pins

- `powerIn: "EN"` and `powerOut: "ENO"` become valid on every block (standard or user FB).
- Generated ST: `T1(EN := <power>, IN := Start, PT := T#5s);` and the rung continues with `T1.ENO`.
- When `EN` is the power pin, the BOOL input that used to take power (for example `IN`)
  becomes an ordinary pin. It is set through `pins` like any other input.
- Defaults are unchanged (first BOOL input / output), so **every existing file keeps its meaning**.
- `EN`/`ENO` may not be used in `pins` / `outs`. Their only role is power.

### D2. New logic node `call`: a function box on the rung

```json
{ "id": "n4", "call": "SUB", "args": { "IN1": "GrossInt", "IN2": "Tare" }, "out": "NetInt" }
```

| Key | Required | Rule |
|---|---|---|
| `call` | yes | a standard function or a `pous` FUNCTION |
| `args` | yes | formal name → operand. Every parameter of the function must be given (table 19a: EN/ENO need the formal call); extensible functions use `IN1`..`INn` |
| `out` | yes, unless a user FUNCTION has no result type | declared variable; the result type must fit |
| `outs` | no | user FUNCTION `VAR_OUTPUT` name → target variable |

Generated ST, with a hidden BOOL `LD_ENO_n` per call:

```
NetInt := SUB(EN := <power>, IN1 := GrossInt, IN2 := Tare, ENO => LD_ENO_3);
```

The rung continues with `LD_ENO_3`. If the rung has no power before the box, `EN := TRUE`.

Data between chained boxes goes **through variables** (`out` of one box is an `args` operand
of the next). Rungs are trees, so there are no data wires. This matches the existing `outs` of `block`.

The `func` output stays as it is. It is the right-side form for a function that only needs to run when the rung is powered.

### D3. File format version

- D1 only allows new values and D2 only adds a node kind. No v1 file becomes invalid, and none changes meaning.
- FORMAT-v1 §0 allows this. **Recommended:** keep `version: 1` and add a §10 "Additions" with a date.
- **Trade-off:** an older editor build rejects a file that *uses* EN or `call`, with a clear validation message.
- **Alternative:** bump to `version: 2` with a no-op `upgrade()`. This is cleaner for strict tooling but adds an upgrade step before Phase 4 (`ld-io.js`) even exists.

### D4. Hidden names

Add `LD_ENO_n` (BOOL) to FORMAT §5. It is regenerated on every generate, like `LD_P_n`.

## Work, file by file

| Step | File | Change |
|---|---|---|
| 1 | `FORMAT-v1.md` | §4.2 `block`: `powerIn`/`powerOut` accept `EN`/`ENO`. New §4.2 `call` row and rules. §5 `LD_ENO_n`. §9 example gets one EN block and one `call` chain. §10 Additions (D3). |
| 2 | engine | No change: `STEngine.functions.formalParams(name, argc)` is already exported (`SUB` → `IN1, IN2`; `LIMIT` → `MN, IN, MX`; `BCD_TO_INT` → `IN`). |
| 3 | `ld-catalog.js` | Add `ENABLE_PINS` ({EN: BOOL} / {ENO: BOOL}). Make `findPin` and the power-pin lists accept them, without adding them to `inputs`/`outputs`, because `firstBool` defaults must not change. New `functionDef(name, argc, pous)` → `{ params: [{name, type}], result, outputs, user }` for standard functions (via `formalParams` + `resolve`) and `pous` FUNCTIONs (via `pouInterface`). Palette entry `call`. |
| 4 | `ld-schema.js` | `call` node shape: `call` string, `args` object of strings, `out` string, `outs` object; `id`/`comment`. |
| 5 | `ld-validate.js` | `block`: `EN`/`ENO` as power pins; reject them in `pins`/`outs`; when `powerIn` is `EN`, all other inputs are optional pins as before. `call`: function exists, is a FUNCTION (not an FB), every parameter given once, operand types fit (reuse `testCompile` like `func`), `out` type fits the result, `outs` names exist. |
| 6 | `ld-codegen.js` | `block`: emit `EN :=` when `powerIn` is `EN`, continue with `inst.ENO`. `call`: emit the formal call with `ENO => LD_ENO_n` and return `atom(LD_ENO_n, true)`. `containsBlock` also returns true for `call`, because it is a statement with side effects inside parallels. |
| 7 | `ld-layout.js`, `ld-render.js` | Draw `EN` at the top-left and `ENO` at the top-right of a box when they carry power (IEC drawing). Draw the `call` box like a block: function name as title, no instance name, `args` pins on the left, `out`/`outs` on the right. |
| 8 | `ld-props.js` | Block form: the "Power in"/"Power out" dropdowns add `EN`/`ENO`. Switching a power pin moves the old power pin into `pins` (or back). New `call` form: function picker (standard functions + `pous` FUNCTIONs), one operand field per parameter, `out` variable picker filtered by type, a "+ input" button for extensible functions. |
| 9 | `ld-editor.js`, `ld-edit.js` | Palette item "Function" inserts a `call` node, with series/parallel insert as for `block`. `ld-edit` helpers to create a `call` with all parameters pre-filled as empty operands. |
| 10 | tests | `ld-schema`, `ld-validate`, `ld-codegen`, `ld-layout`, `ld-edit` cases for both features. Codegen test: the generated ST compiles **and runs** (VirtualMachine) and gives the right ENO values. |
| 11 | `examples/weigh-en-eno.ld.json` + `.st` | The Annex F WEIGH chain as a ladder program: `weigh_command` contact → `BCD_TO_INT` → `SUB` → `INT_TO_BCD` → coil `weigh_ok`, checked against the expected ST. |
| 12 | docs | `planB-Phase 3.md` note; `14.Compliance Statement…` row for LD EN/ENO; README ladder section. |

## Phases and estimate

| Phase | Content | Estimate |
|---|---|---|
| C1 | Steps 1–6 + their tests (format, catalog, schema, validate, codegen): fully usable from JSON | 1–1.5 days |
| C2 | Steps 7–9 (drawing, property panel, palette) | 1.5–2 days |
| C3 | Steps 10–12 (example, remaining tests, docs) | ½ day |

C1 can be checked entirely in Node (`node --test`), like Phase 1 was. C2 needs the browser.

## Done when

- The WEIGH example draws as the IEC figure, generates
  `tmp := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1); …`,
  compiles, and in the simulator `weigh_ok` goes FALSE when the result would be negative.
- `T1` with `powerIn: "EN"` stops timing (outputs frozen, `T1.ENO` FALSE) when its rung is off.
- Every existing ladder test and example still passes, with unchanged generated ST.

## Open questions

1. **Format version (D3):** keep `version: 1` with an "Additions" section (recommended), or bump to `version: 2`?
2. **Live view (Phase 5, later):** colour the `ENO` side of a box from `LD_ENO_n` / `inst.ENO`.
   This is planned for Phase 5, not here.
3. **Order with Phase 4 (Save/Load):** do C1 first so the format is final before `ld-io.js` is
   written (recommended), or finish Phase 4 first?
