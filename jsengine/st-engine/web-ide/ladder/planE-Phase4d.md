# Plan E2: Phase 4d, making the TEST01 (Annex F) files pass

Status: **Phase 4d done** (4d-1 … 4d-5b, 2026-10-27): all TEST01 files open, compile and run. Next: Phase 5 (to be planned when you ask).
Input: `tests/TEST01/README.md`, problems 1–8. Format v2 stays a draft; nothing here needs `version: 3`.

## Steps

| Step | Problem (README #) | Files fixed | Size |
|---|---|---|---|
| **4d-1** | FB instance outputs on rungs: `FWD_MON.CMD` (1) | F03 | small; designed below |
| 4d-2 | BOOL literals `0` / `1` in ST (4) | F06_06, F06_07, F06_09, F06_12, F06_13 | small (engine) |
| 4d-3 | `MOD(a, b)` as a function (5); a broken ST FB is a problem, not a crash (6) | F06_02, F06_03 (+ crash) | small |
| 4d-4 | A function box whose `out` is also its input: `PTR := SUB(PTR, 1)` (3) | part of F04 | small |
| 4d-5 | ARRAY variables and `A[i]` operands (2); open arrays (7): Ed.2 has none, DIFFEQ uses fixed arrays | F04, F06_11 | medium (format + editor); design below |
| later | Jumps and labels, TYPE / STRUCT, RETAIN, SFC (8) | none needed; F04, F06_09, F07 use equivalents | large; separate plans |

Each step follows the usual pattern: report the result, then wait for "proceed".

---

## 4d-1: FB instance outputs on rungs (`instance.output`)

**IEC basis.**
- 2.5.2: "Only the input and output variables shall be accessible outside of an instance of a function
  block."
- Annex F.3 draws `FWD_MON.CMD` and `REV_MON.CMD` as contacts.
- In ST, the engine already accepts `FWD_MON.CMD`, and the generator already writes the contact text
  unchanged. So the work is in the validator and the editor, not in code generation.

**Rule (format, `FORMAT-v2.md` §4.1).** Where a rung *reads* a variable, it may also name
`<instance>.<output>`:
- `<instance>` is a declared variable of a standard block or a `pous` FUNCTION_BLOCK type;
- `<output>` is one of that block's outputs, in any letter case; it is saved as typed;
- the type is the output's type, so a contact still needs a BOOL output (`CMD_TMR.Q`, `FWD_MON.CMD`).

The same scan-order rule as for `outs` holds: a rung above the block's rung reads the previous scan's
value. Writing is never allowed: a coil, `move.to`, `out` or `outs` that names `FWD_MON.CMD` is refused
with *"FWD_MON.CMD is an output of FWD_MON and can only be read"*.

**Changes**

| File | Change |
|---|---|
| `ld-validate.js` | New `memberRef(path, name)`. It resolves `inst.pin` through `catalog.blockDef(type, pous)` and gives `{ type, kind: "member" }`. Contacts use it (and operands, if question 1 says yes). Messages: *"X is not a function block instance"*, *"CMD_MONITOR has no output XYZ"*, *"contact needs BOOL, CMD_TMR.ET is TIME"*. Coils and targets keep the plain lookup and give the read-only message. `classifyOperand` returns `{ kind: "member" }` for `a.b` (today this is "not a variable name"). |
| `ld-codegen.js` | No change expected; a test confirms the text is copied as is (also P / N contacts on a member through the hidden R_TRIG / F_TRIG). |
| `ld-model.js` | `renameRefs`: renaming instance `FWD_MON` also rewrites `FWD_MON.CMD`; renaming a variable never touches another instance's member. `pouUsers` / `renamePou` keep working. |
| `ld-props.js` | The contact variable field suggests the BOOL outputs of every instance (`FWD_MON.CMD`, `CMD_TMR.Q`, …) after the plain variables. No "Declare …" button for a dotted name. |
| `ld-render.js` / `ld-layout.js` | Nothing new; a check in Chromium that long dotted names fit above the contact (F03). |
| `FORMAT-v2.md` | §4.1 (the operand / `var` rule), §4.2 contact row, §7 validation, §11 changes list. |
| `tests/TEST01/README.md` | F03 moves to "opens and runs"; problem 1 marked done. |

**Tests (`test/ld-validate.test.js`, new `test/ld-test01.test.js`)**
- F03 opens with no problems, compiles, and runs these VM scans:
  - auto forward → FWD_CMD;
  - plus auto reverse → FWD_REV_ALRM and KLAXON, with FWD_CMD and REV_CMD off;
  - commands off + ACK → all off;
  - forward with no feedback for 5 s → FWD_ALRM and KLAXON.
- A NO contact on `T1.Q` and a P contact on `C1.Q` (standard blocks) work.
- Refused, each with its path and message:
  - unknown instance, unknown output, and a non-BOOL output on a contact;
  - a coil on `FWD_MON.CMD`, and `move` to it;
  - `FWD_MON.CMD` inside an LD FUNCTION (it has no instances).
- Renaming the instance renames its dotted references.
- Round trip: open → save gives the same text.

**Done when:** F03 opens in the Ladder tab, draws like the ASCII sketch, and runs in the simulator.
All Node tests and `npm run test:portable` pass.

## Decisions (2026-10-27)

1. `instance.output` works everywhere a rung reads: contacts, compare, move source, box inputs, block
   pins, `func` arguments.
2. As IEC 61131-3 Table 32: outside the block only outputs (and ENO) are read; inputs are refused;
   nothing is written.
3. Steps in the listed order: 4d-1, then 4d-2 … 4d-5.
4. F05 MIX_2_BRIX and F07 GRAVEL are redrawn with direct block output reads.

## 4d-1 result

- **Format** (`FORMAT-v2.md` §4.1, §4.2, §7, §11): `<instance>.<output>` reads. They are read only, and
  inputs are not accessible (Table 32). A version 1 file that uses them is refused at stage 3.
- **Code:**
  - `ld-catalog.js`: `splitMember`, `blockOutput`.
  - `ld-validate.js`: `memberRef`, read/write access in `lookup`, and the operand kind `member`. In
    the test compile a member stands in as a plain variable.
  - `ld-codegen.js`: the result type of a box fed by a member.
  - `ld-model.js`: renaming an instance renames its `inst.pin` references.
  - `ld-props.js`: the contact, compare, move source, box input and block pin fields suggest
    `inst.output`; coils and targets do not.
  - `ld-schema.js`: the v1 guard.
- **Changed from the design:** the code generator needed one change (the result type of a box fed by
  `C1.CV`); the text itself is copied unchanged, as planned.
- **TEST01:**
  - F03 opens, compiles and runs.
  - F05: TR8 is `MIX --[TON MIX_TMR]-- (TR8)`.
  - F07: the step timers sit in their transition rungs; the blinker is `/BLANK.Q → BLINK → BLANK`;
    `PULSE → LEVEL_CTR` is one chain; `LEVEL_CTR.Q` and `LEVEL_CTR.CV` are read directly. Seven
    helper BOOLs are gone.
- **Tests:**
  - new `test/ld-test01.test.js`: every TEST01 file not waiting for a later step opens, compiles and
    keeps its layout, plus VM scans for F02, F03, F05, F07 and F08;
  - `ld-validate`: accepted uses, plus refused unknown, non-BOOL, input and write uses, and uses in an
    LD FUNCTION;
  - `ld-codegen`: P contact on `T1.Q`, `C1.CV` into ADD;
  - `ld-model`: rename;
  - `ld-schema`: v1 guard.
  - **123 Node tests pass**; `test:portable` and `test:conformance` pass.
- **Chromium:** F03, F05 and F07 open from the autosave with no problems, no console errors and no
  overlapping elements. Selecting the `FWD_MON.CMD` contact shows it in the property form, which
  suggests `FWD_MON.CMD`, `FWD_MON.ALRM`, `REV_MON.CMD` and `REV_MON.ALRM`.
- **Noticed, not changed:** the ST engine itself still accepts reading an FB input (`T1.IN`), which
  Table 32 does not allow. The ladder refuses it; ST is unchanged.

## 4d-2 result: BOOL literals `0` and `1`

- **Rule (Ed.2 2.2.1):** "Boolean data shall be represented by integer literals with the value zero (0)
  or one (1), or the keywords FALSE or TRUE". An untyped `0` or `1` becomes FALSE / TRUE wherever a
  BOOL is expected:
  - initial values (also FB instance initialisers, `g : FB := (RUN := 1)`);
  - assignments;
  - FB and function inputs (`XFER_RAMP(RUN := 1, …)`, `TON(IN := 1)`, `EN := 1`);
  - `SEL`'s `G`, the only standard function parameter fixed to BOOL.

  Inside expressions it stays an integer: `b := 1 + 0` and `b := INT#1` are still refused.
- **Tightened:** a BOOL initial value from any other integer (`b : BOOL := 2`, or a constant
  expression such as `5 - 4`) was silently accepted. It is now refused: *"Cannot initialize BOOL with
  ANY_INT (use TRUE, FALSE, 0 or 1)"*.
- **Code:** `engine-js/compiler.js` `boolLiteral`, used by `compileValueFor`, `compileValueForCall`,
  `initValue` and `SEL`'s G. The ladder needed no change: its literal checks compile through the engine.
- **Tests:**
  - `test/common-elements.js`: a new check. It covers values (stored as BOOL), refusals, and SEL.
  - Two old checks expected `b := 1` and `ADD(EN := 1, …)` to fail, which Ed.2 allows; they now use
    `2`.
  - `test/ld-test01.test.js`: VM scans for HYSTERESIS, LIMITS_ALARM, ANALOG_MONITOR, RAMP and TRANSFER,
    with expected values worked out from the standard's code.
  - **128 Node tests pass**; `test:portable` (bundles regenerated) and `test:conformance` pass.
- **Docs:** `14.Compliance Statement…` (Literals row), `README.md` (compiler table).
- **TEST01:** F06_06, F06_07, F06_09, F06_12 and F06_13 now open, compile and behave as the standard
  says, so 15 of 19 files pass. Left: F04 (4d-4, 4d-5), F06_02 / F06_03 / F06_11 (4d-3, 4d-5).

## 4d-3 result: `MOD(a, b)`; a broken ST POU is a problem, not a crash

- **MOD (Table 24 #16a):**
  - `engine-js/parser.js`: the keyword `MOD` followed by `(` is a call of the standard function MOD.
  - Formal and positional calls and `EN` / `ENO` work; results equal the operator `a MOD b`, and
    `MOD 3` alone is still an error.
  - AND / OR / XOR / NOT in function-call form (Table 26) remain unsupported, as the compliance
    statement already says.
- **No crash on a POU whose ST does not parse.** The validator already left such a POU to the compile
  (stage 5), but the code generator crashed:
  - a block (`powerPin` with no definition);
  - a function box (`fn.params` missing);
  - a box wired on with `@id` (no result, and a misleading *"returns no value"* from the validator).

  Now:
  - the block uses the power pins as written (or EN / ENO);
  - the box is written without a result;
  - a wire from it is a placeholder `0` that lexes;
  - the validator marks such a box as broken, so wires from it report nothing more.

  The file opens and the only problem is the POU's own error at its source line (Problems list:
  `DIFFEQ › pous[0].source: line 5: …`).
- **Tests:**
  - `common-elements.js`: MOD as a function.
  - `ld-codegen`: a broken FUNCTION_BLOCK / FUNCTION used as a block (two ways), a function box, a
    wired box and an `expr`. Each reports only the POU's error.
  - `ld-test01`: DELAY delays by N samples. AVERAGE runs the standard's code as written. DIFFEQ opens
    and reports its open array.
  - **132 Node tests pass**; `test:portable` (bundles regenerated) and `test:conformance` pass.
- **Chromium:** F06_02 and F06_03 open with no problems; F06_11 shows its DIFFEQ source problem; no
  console errors.
- **Found:** Annex F's AVERAGE (1996 and Ed.2) does not compute a running average as printed; see the
  TEST01 README. The file stays as the standard wrote it.
- **TEST01:** 17 of 19 files pass. Left: F04 (4d-4, 4d-5) and F06_11 (4d-5).

## Corrected AVERAGE (on request, 2026-10-27)

`tests/TEST01/F06_03_AVERAGE_CORRECTED.ld.json`: the same rung and DELAY, with AVERAGE keeping the sum of
the last N samples (`FIFO(...); SUM := SUM + XIN - FIFO.XOUT;`). A step from 10 to 20 (N = 4) gives
12.5, 15, 17.5, 20, 20. A VM test also checks a mixed sequence. F06_03_AVERAGE stays as the standard
wrote it.

## 4d-4 result: a box's result may go into one of its own inputs

- **Cause:** for a `call` box with `out`, the validator's test compile declared the target a second
  time when it was also an input. That gave "Duplicate declaration of PTR".
- **Fix:** `ld-validate.js` declares it once. Generation was already right:
  `IF LD_ENO_1 THEN PTR := LD_R_1; END_IF;` comes before the next box, so `LT(PTR, 0)` reads the new
  PTR, as the wire in the IEC drawing shows. Type errors are still reported
  (`X := LT(X, 0)` with X : INT).
- **Format:** `FORMAT-v2.md` §4.2, the `out` row.
- **Tests:**
  - `ld-codegen`: STACK_INT's POP chain over three scans, a user FUNCTION box `N := Twice(N)`, and a
    `func` output `M := ADD(M, 1)`.
  - `ld-validate`: allowed, and the type error.
  - **135 Node tests pass**; `test:portable` and `test:conformance` pass.
- **TEST01:** F04 STACK_INT now reports only its ARRAY variable and the `STK[PTR]` operands (4d-5).

## 4d-5: ARRAY variables in ladder (design)

**What exists.** The ST engine already supports fixed arrays (checked 2026-10-27):
- 1-D and 2-D arrays, `[1, 2, 3]` and `[5(1.5)]` initialisers, and BOOL arrays;
- arrays as FB inputs and VAR_IN_OUT, and arrays of FB instances;
- index checks at compile time (constant index) and at run time.

It does not support:
- open arrays: `ARRAY[*]` (Ed.3) and the 1996 `ARRAY[1..]`;
- `LOWER_BOUND` / `UPPER_BOUND` (Ed.3);
- located arrays (`A AT %IW0 : ARRAY…`).

The ladder side has no arrays at all. `variables[].type` must be elementary or a block, and an operand
is a plain name. `catalog.pouInterface` even reports an array parameter of an ST FB as type `"?"`.

**IEC basis.**
- Ed.2 2.3.3.1 / Table 12: ARRAY types.
- 2.4.1.2: an element is written `name[subscript, …]`.
- Annex F.4 draws `STK[PTR]` on a MOVE box output and a SEL input.
- **Your Ed.2 copy already corrects DIFFEQ:** `A : ARRAY[1..127] OF REAL`, `B : ARRAY[0..127] OF REAL`,
  `XI`/`XO : ARRAY[0..127] OF REAL`. The open `ARRAY[1..]` is only in the 1996 annex; Ed.2 has no open
  arrays.

### Format (`FORMAT-v2.md` §3, §4.1)

- **Declaration:** `variables[].type` may be `ARRAY[lo..hi {, lo..hi}] OF <elementary type>`, in ST
  syntax and saved as typed.
  - Bounds are integer literals (negative allowed), with `lo <= hi`; the engine's size limits apply.
  - `init` may be an ST array initialiser (`[1, 2, 3]`, `[128(0)]`), checked by a test compile.
  - No `address` on an array (the engine refuses located arrays).
  - Allowed in the program and in LD FUNCTION variables.
- **Element:** `name[s1 {, s2}]`, usable everywhere a variable of the element type is: the contact
  `var` (BOOL elements), the coil `var`, compare / move / box / pin operands, and the targets `to`,
  `out`, `outs`.
  - Each subscript is an integer literal or an integer variable (question 2).
  - A constant subscript is checked against the bounds on load (stage 4). A variable one is checked by
    the engine at run time: the PLC stops with *"Array index 9 out of bounds [0..3]"* at that line, as
    in ST.
- **Whole array:** a plain array name is an operand only for a block pin, function box input or user
  function input of the same array type (for example DIFFEQ's `A` and `B`), and as an `outs` target for
  an array output of the same type.
- **Version 1 files:** an array type or element reference needs `"version": 2` (stage 3).

### Code

| File | Change |
|---|---|
| `ld-catalog.js` | `parseArrayType(text)` → `{ dims: [[lo, hi], …], elem }` or null; `isArrayType`; `sameType`. `pouInterface` reports array parameter types as their text instead of `"?"`. |
| `ld-validate.js` | Variable entry kind `array`. `classifyOperand` gets the kind `element` (an Index node whose subscripts are literals or names). `lookup` resolves elements for read and write: subscript variables must be integers, and constant subscripts are bounds-checked. In test compiles an element stands in as a plain variable of the element type (like `inst.output`). Whole-array operands are allowed only where an array type is expected; pins and `outs` of array type no longer say *"cannot be wired"*. |
| `ld-codegen.js` | Declarations carry the array type and initialiser; operand text is copied unchanged; `operandType` gives the element type. |
| `ld-model.js` | `renameRefs`: renaming `STK` or `PTR` also rewrites `STK[PTR]`, matching whole identifiers inside the brackets. |
| `ld-schema.js` | v1 guard. |
| `ld-vars.js` (4d-5b) | The type list gets **Array…**. It asks for the bounds and the element type and writes `ARRAY[0..127] OF INT`. An array row shows its type as text and its `init` accepts `[…]`; the I/O column stays empty. |
| `ld-props.js` (4d-5b) | Field suggestions list array variables as `STK[`; there is no "Declare" button for an element. |
| Watch (4d-5b) | Check that array elements show in the watch list (`STK[0]` …); fix if needed. |

### TEST01

- **F04 STACK_INT** should open as it is (its `STK : ARRAY[0..127] OF INT`, `move STK[PTR] → OUT`,
  `move IN → STK[PTR]`). A VM test runs the standard's behaviour:
  - reset with N = 4;
  - push 3 values;
  - pop them back in LIFO order, until EMPTY;
  - overflow at N (OFLO, OUT = 0);
  - R1 overrides everything.
- **F06_11 DIFFEQ** is updated to the **Ed.2 text** (fixed arrays). The program declares `A`, `B` with
  initial coefficients and wires them to the block. A VM test checks the output against the
  difference equation worked out by hand from the standard's code.

### Steps

- **4d-5a:** format, validator, code generator, model, schema, TEST01 F04 / F06_11 and tests (all
  Node).
- **4d-5b:** the editor: Variables panel "Array…", suggestions, watch, and a Chromium check.

### Questions (4d-5)

1. **Element types:** elementary only for now (proposed)? Arrays of FB instances (`T : ARRAY[1..4] OF TON`
   with a block placed as `T[1]`) would come later.
2. **Subscripts:** an integer literal or an integer variable only (proposed; a ladder drawing labels
   `STK[PTR]`). Or any integer ST expression, such as `XO[I-1]` (more general, but an expression
   inside an operand)?
3. **DIFFEQ / open arrays:** update F06_11 to the Ed.2 text with fixed arrays, and leave open arrays
   (`ARRAY[*]`, Ed.3) out (proposed)?
4. **Out-of-range index at run time:** keep the engine's behaviour, where the PLC stops with the error
   at that line, mapped to the rung (proposed)? Ed.2 Annex E lists it as an error. Or keep running with
   ENO-style trapping?
5. **Split** into 4d-5a (Node) and 4d-5b (editor), each reported separately (proposed)?

### Decisions (4d-5, 2026-10-27)

1. Array elements of elementary types only; arrays of FB instances later.
2. Subscripts: integer literal or integer variable.
3. DIFFEQ: the Ed.2 text with fixed arrays; no open arrays.
4. Out-of-range index at run time: the PLC stops with the error, as in ST.
5. Two steps: 4d-5a (Node), 4d-5b (editor).

## 4d-5a result: arrays in the format, validator and code generator

- **Format** (`FORMAT-v2.md` §3, §4.1, §7, §11):
  - ARRAY types and `init` array initialisers;
  - `name[i]` elements wherever a variable of the element type is allowed;
  - whole arrays on array pins and `outs`;
  - no address on an array;
  - the v1 guard.
- **Code:**
  - `ld-catalog.js`: `parseArrayType` / `isArrayType` / `arrayFromRef`, built on the engine's parser.
    `pouInterface` gives array parameter types (`ARRAY[1..3] OF REAL`) instead of `"?"`.
  - `ld-validate.js`:
    - array variables, checked in a test compile for size and initialiser;
    - the operand kind `element`, with dimensions, literal bounds and integer subscript variables;
    - elements as stand-ins in test compiles (also as a box `out` or `func` target);
    - whole arrays only where an array of that type is expected.
  - `ld-codegen.js`: the element type for a box result.
  - `ld-model.js`: renaming the array or a subscript variable rewrites `STK[PTR]`.
  - `ld-schema.js`: the v1 guard.
- **TEST01:**
  - **F04 STACK_INT opens unchanged.** A VM test follows the standard's ST: reset, three pushes, pops in
    LIFO order, empty, a pop on empty, overflow at N, a pop after overflow, R1 over PUSH.
  - **F06_11 DIFFEQ** uses the Ed.2 text, with `A_COEF`, `B_COEF` wired to the array pins. The VM output
    matches the hand trace of the standard's code (see the TEST01 README note on `XOUT(k-2)`).
  - **All 20 files pass** (`KNOWN` is empty).
- **Tests:**
  - `ld-validate`: accepted uses, plus 13 refusals, each with its message;
  - `ld-codegen`: elements in a contact, coil, box and move, a whole array into an LD FUNCTION, and VM
    values;
  - `ld-model`: rename;
  - `ld-schema`: v1 guard;
  - `ld-test01`: STACK_INT, DIFFEQ.
  - **140 Node tests pass.**
- **Left for 4d-5b:**
  - the Variables panel cannot enter an array type yet;
  - array rows, field suggestions and the watch list are untested;
  - a Chromium check.

## 4d-5b result: arrays in the editor

- **Variables panel** (`ld-vars.js`, `ladder.css`):
  - **Array row:** the type is a text field (`ARRAY[0..127] OF INT`). Enter or leaving the field
    applies it, and Escape gives up. Typing `INT`, `BOOL`, … turns the row back into an elementary
    variable.
  - **New array:** the type list has **Array…**. It turns the cell into that field, prefilled
    `ARRAY[0..9] OF <current elementary type>`, with the bounds `0..9` selected for typing.
  - **Init and address:** an array row's init accepts an initialiser (placeholder `[1, 2, 3]`); the
    address is disabled.
  - **Type changes:** a change of kind (elementary / array / block) drops the init, and only an
    elementary type keeps an address. Before, an array row was treated as a block: init disabled and
    type "(unknown)".
- **Property panel** (`ld-props.js`):
  - Read fields and targets suggest array elements by their first index (`STK[0]`, `M2[0, 0]`) when
    the element type fits.
  - Block pins and function box inputs of an array type suggest only whole arrays of exactly that
    type (DIFFEQ's `A` → `A_COEF`, `B` → `B_COEF`).
  - There is no "Declare" button for an element.
- **Watch:** no change needed. The engine lists `STK` with its elements `[0]` … `[127]`, each with a
  value, and forcing `STK[2]` works. Checked with F04's generated ST run from the ST Editor, since the
  Ladder tab runs it only from Phase 5.
- **Chromium** (F04, F06_11; no console errors):
  - edit STK's bounds and initialiser (saved, no problems);
  - a too long initialiser is marked on the cell with the engine's message;
  - **+ Variable** then **Array…** then `1..4` saves `ARRAY[1..4] OF BOOL`;
  - typing `BOOL` turns it back, and Escape after Array… keeps the old type;
  - the move source suggests `STK[0]`;
  - DIFFEQ's array pins suggest only the matching arrays.
- **Tests:** 140 Node tests and `test:portable` pass. The editor parts are DOM code and were checked
  in Chromium (scripts in the session scratchpad).

## Phase 4d summary

| Step | Change | TEST01 files fixed |
|---|---|---|
| 4d-1 | `instance.output` reads (IEC Table 32) | F03 (F05, F07 redrawn) |
| 4d-2 | BOOL literals `0` / `1` (Ed.2 2.2.1) | F06_06, F06_07, F06_09, F06_12, F06_13 |
| 4d-3 | `MOD(a, b)`; a broken ST POU is a problem, not a crash | F06_02, F06_03 |
| 4d-4 | a box's result may go into its own input | (F04) |
| 4d-5 | ARRAY variables, elements, whole arrays; editor support | F04, F06_11 (Ed.2 text) |
| extra | `F06_03_AVERAGE_CORRECTED` | n/a |

Found in the standard itself (files keep the standard's code; see the TEST01 README):
- AVERAGE never adds XIN to its sum;
- DIFFEQ's `A[1]` multiplies `XOUT(k-2)`.

Still open, by design, for later plans:
- jumps and labels, TYPE / STRUCT, RETAIN, SFC (problem 8);
- arrays of FB instances;
- open arrays (Ed.3);
- AND / OR / XOR / NOT in function-call form;
- the ST engine still lets ST read an FB input (`T1.IN`).

## Questions (answered 2026-10-27, see Decisions)

1. **Read access beyond contacts:** should `instance.output` also work as an operand in compare, move
   source, box inputs and block pins (e.g. `CMD_TMR.ET >= T#2s`)? Proposed: **yes**, read-only. It costs
   little and GRAVEL / MIX_2_BRIX could then drop their helper BOOLs.
2. **FB inputs too?** IEC 2.5.2 makes inputs accessible as well (`FWD_MON.ACK`). Proposed: **outputs
   only** for now, since the drawings only read outputs; inputs can follow on request.
3. **Order of steps:** 4d-1 first, then 4d-2 … 4d-5 as listed? Or another order?
4. **After 4d-1, should I redraw F07 GRAVEL / F05 MIX_2_BRIX** with `BLINK.Q`, `RUN_IN_T.Q`,
   `MIX_TMR.Q` contacts, closer to the IEC text? Proposed: yes, as part of 4d-1.
