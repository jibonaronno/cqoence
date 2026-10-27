# Plan E2: Phase 4d, making the TEST01 (Annex F) files pass

Status: **4d-1 done** (2026-10-27). Next: 4d-2, waiting for "proceed".
Input: `tests/TEST01/README.md`, problems 1–8. Format v2 stays a draft; nothing here needs `version: 3`.

## Steps

| Step | Problem (README #) | Files fixed | Size |
|---|---|---|---|
| **4d-1** | FB instance outputs on rungs: `FWD_MON.CMD` (1) | F03 | small; designed below |
| 4d-2 | BOOL literals `0` / `1` in ST (4) | F06_06, F06_07, F06_09, F06_12, F06_13 | small (engine) |
| 4d-3 | `MOD(a, b)` as a function (5); a broken ST FB is a problem, not a crash (6) | F06_02, F06_03 (+ crash) | small |
| 4d-4 | A function box whose `out` is also its input: `PTR := SUB(PTR, 1)` (3) | part of F04 | small |
| 4d-5 | ARRAY variables and `A[i]` operands (2), open arrays `ARRAY[*]` (7) | F04, F06_11 | medium (format + editor) |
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

## Questions (answered 2026-10-27, see Decisions)

1. **Read access beyond contacts:** should `instance.output` also work as an operand in compare, move
   source, box inputs and block pins (e.g. `CMD_TMR.ET >= T#2s`)? Proposed: **yes**, read-only. It costs
   little and GRAVEL / MIX_2_BRIX could then drop their helper BOOLs.
2. **FB inputs too?** IEC 2.5.2 makes inputs accessible as well (`FWD_MON.ACK`). Proposed: **outputs
   only** for now, since the drawings only read outputs; inputs can follow on request.
3. **Order of steps:** 4d-1 first, then 4d-2 … 4d-5 as listed? Or another order?
4. **After 4d-1, should I redraw F07 GRAVEL / F05 MIX_2_BRIX** with `BLINK.Q`, `RUN_IN_T.Q`,
   `MIX_TMR.Q` contacts, closer to the IEC text? Proposed: yes, as part of 4d-1.
