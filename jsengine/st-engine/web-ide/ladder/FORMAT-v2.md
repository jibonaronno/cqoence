<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# Ladder file format, version 2

Status: **draft** (2026-10-23). It will be frozen once the IEC 61131-3 example programs
have been tested with it. Until then it may still change.

Version 2 adds IEC 61131-3 `EN`/`ENO` to ladder diagrams (Table 20: a feature a vendor
supports must work in all its languages). §11 lists every change from version 1.
Version 1 files are still read: they mean the same in version 2 and are upgraded on load.
The editor always writes version 2.

After the freeze: any change that makes a v2 file invalid or changes its meaning needs
`version: 3` and an `upgrade()` step. Adding a new *optional* key is allowed within v2 only
if old editors may ignore it (see `meta`).

File extension: `.ld.json`. Encoding: UTF-8. MIME: `application/json`.

---

## 1. Top level

```json
{
  "format": "st-ide-ladder",
  "version": 2,
  "program": "LD_Main",
  "comment": "optional text",
  "pous": [ ... ],
  "variables": [ ... ],
  "rungs": [ ... ],
  "meta": { }
}
```

| Key | Type | Required | Rule |
|---|---|---|---|
| `format` | string | yes | exactly `"st-ide-ladder"` |
| `version` | integer | yes | `2`. A file with `1` is read and upgraded (§11); the editor writes `2`. |
| `program` | string | yes | ST identifier, not a keyword, no `LD_` prefix rule (see §8) |
| `comment` | string | no | free text |
| `pous` | array | no (default `[]`) | user FUNCTION_BLOCKs / FUNCTIONs in ST (§2) |
| `variables` | array | yes (may be empty) | §3 |
| `rungs` | array | yes (may be empty) | §4, kept in execution order |
| `meta` | object | no | free-form; the only place unknown keys are allowed (editor version, UI state, …). The IDE writes `meta.hardware`, the id of the hardware model the file was set to (e.g. `"hlpd-v2"`); opening the file selects that model. |

**Unknown keys anywhere else are an error** (catches typos such as `"contakt"`).

---

## 2. `pous[]`: user POUs written in ST or drawn in ladder

A POU's body is ST text (`"language": "ST"`, the default) or, in v2, a ladder diagram
(`"language": "LD"`, FUNCTIONs only for now; FUNCTION_BLOCKs come later).

```json
{ "id": "p1", "name": "FB_Pump", "kind": "FUNCTION_BLOCK",
  "comment": "optional",
  "source": "FUNCTION_BLOCK FB_Pump\nVAR_INPUT Run : BOOL; END_VAR\n...\nEND_FUNCTION_BLOCK" }
```

| Key | Type | Required | Rule |
|---|---|---|---|
| `id` | string | yes | unique in the file |
| `name` | string | yes | ST identifier; for ST, must equal the name inside `source` |
| `kind` | string | yes | `"FUNCTION_BLOCK"` or `"FUNCTION"` (`PROGRAM` is not allowed) |
| `language` | string | no (default `"ST"`) | `"ST"` or `"LD"` (v2) |
| `source` | string | ST: yes; LD: not allowed | ST text holding **exactly one** POU of that kind and name |
| `returnType` | string | LD only, optional | elementary result type; leave out for a function without result |
| `variables` | array | LD: yes; ST: not allowed | the function's variables (§2.1) |
| `rungs` | array | LD: yes; ST: not allowed | the function body, same shape as the program's `rungs` (§4) |
| `comment` | string | no | the POU's **Description**: what it does. The editor shows it, with the pins and their types, when one of its boxes is selected; without it, the first `(* … *)` comment of an ST `source` is used |

Rules:
- `name` must not clash with `program`, a variable, a standard block (`FB_DEFS`),
  a standard function, or another POU (case-insensitive, like ST).
- A `FUNCTION_BLOCK` may be used as a variable type and placed as a `block` node.
  To sit on a rung it needs at least one BOOL input and one BOOL output (§4.2 `block`).
- A `FUNCTION` may be called from `call`, `func`, `expr` and `execute`.
- `TYPE … END_TYPE`, `STRUCT` and `ARRAY` declarations are not part of v2.
- A `FUNCTION` with `VAR_IN_OUT` parameters cannot be a `call` box (§4.2).
- POUs are emitted before the PROGRAM in `pous` order. A POU may use POUs listed before it.
  For an LD FUNCTION this is checked: it may only `call` functions listed above it (so there is
  no recursion). The PROGRAM may call all of them.

### 2.1 FUNCTION bodies in ladder (v2)

IEC 61131-3 lets the body of any POU be written in any language (Annex F shows `WEIGH` in IL,
ST, LD and FBD). An LD FUNCTION is its own scope:

- **Variables:** sections `VAR_INPUT`, `VAR_OUTPUT` and `VAR` (locals, start from `init` on
  every call). No `address`, no `VAR_GLOBAL`, no function block types. Program variables are
  not visible. Names must not be `EN`, `ENO`, the function's own name or another POU's name.
- **Result:** the function name is a writable variable of `returnType`, as in ST: a target for
  `out`, `move`, `func`, `execute` and, if BOOL, coils.
- **`ENO`:** a writable BOOL (the drawing's `( ) ENO` coil). It starts TRUE on every call.
- **No memory:** a FUNCTION keeps nothing between calls, so its rungs may not use `block` nodes
  or `P`/`N` edge contacts. Everything else is allowed.
- **Generated:**
  ```
  FUNCTION <name> : <returnType>
  VAR_INPUT … END_VAR  VAR_OUTPUT … END_VAR  VAR … <hidden LD_ variables> END_VAR
  (* Rung … *) …
  END_FUNCTION
  ```

---

## 3. `variables[]`

```json
{ "name": "Start", "type": "BOOL", "section": "VAR_INPUT",
  "address": "%IX0.0", "init": "FALSE", "comment": "Start button" }
```

| Key | Type | Required | Rule |
|---|---|---|---|
| `name` | string | yes | ST identifier, not a keyword, unique (case-insensitive) |
| `type` | string | yes | elementary type (`STEngine.types.isElementaryType`), a standard block (`FB_DEFS`), a `FUNCTION_BLOCK` from `pous`, or (v2) `ARRAY[lo..hi {, lo..hi}] OF <elementary type>` |
| `section` | string | yes | `VAR`, `VAR_INPUT`, `VAR_OUTPUT` or `VAR_GLOBAL` |
| `address` | string | no | `%I`/`%Q`/`%M` + `X`/`B`/`W`/`D`/`L` per `parseAddress`; `fits(size, type)` must hold; not allowed on block instances or arrays |
| `init` | string | no | ST literal of the variable's type (`"TRUE"`, `"5"`, `"T#2s"`); for an array an ST array initialiser (`"[1, 2, 3]"`, `"[128(0)]"`); not allowed on block instances |
| `comment` | string | no | |

Emitted as `name AT address : type := init;`.

**Arrays (v2).** IEC 61131-3 2.3.3.1, Table 12. `"type": "ARRAY[0..127] OF INT"`, in ST syntax and saved as
typed:
- bounds are integer literals (negative allowed) with `lo <= hi`, and the engine's size limits apply;
- elements are of an elementary type (arrays of block instances come later);
- open arrays (`ARRAY[*]`, Ed.3) are not part of v2;
- arrays are allowed in the program and in LD FUNCTION variables.
Bit numbers are 0..7 per byte (32 inputs = `%IX0.0`–`%IX3.7`). Which physical pin or
expansion/Modbus module an address belongs to is defined in a separate hardware
configuration file, not in the ladder file; an address with no mapped pin is still valid here.
`VAR_GLOBAL` variables are emitted in a top-level `VAR_GLOBAL` block, so POUs can reach
them through `VAR_EXTERNAL`. The other sections go inside the PROGRAM.

---

## 4. `rungs[]`

```json
{ "id": "r1", "comment": "Motor latch", "logic": { ... }, "outputs": [ ... ] }
```

| Key | Type | Required | Rule |
|---|---|---|---|
| `id` | string | yes | unique in the file |
| `comment` | string | no | emitted as `(* Rung r1: … *)` |
| `logic` | node or `null` | yes | left side (§4.2). `null` = always powered (`TRUE`) |
| `outputs` | array | yes, ≥ 1 item | right side (§4.3), run top to bottom |

### 4.1 Common node rules

- Every logic node and every output is a JSON object with **exactly one kind key**
  (`series`, `contact`, `execute`, …), plus that kind's own fields, plus:
  - `id` (string, **required**, unique in the whole file)
  - `comment` (string, optional)
- Value fields named `var` must hold a declared variable name.
- **Operands** (`left`, `right`, `args[]`, `args` values, `pins` values, `move` source) hold a
  declared variable name **or** an ST literal (`10`, `T#5s`, `16#FF`, `'text'`, `TRUE`).
  The ST lexer decides which it is. Expressions belong in `expr` / `execute`.
- **Box wires (v2):** an operand `"@<id>"` is the result of the `call` box `<id>`, which must be
  earlier in the **same rung** (drawing order: left to right, branches top to bottom) and return
  a value. It is the data wire from one box's result to the next box's input in an IEC drawing,
  for example `{ "IN1": "@f1n3" }`. Generated as the box's hidden result `LD_R_n`.
- **Array elements (v2):** `name[s1 {, s2}]`, for example `STK[PTR]` or `M2[1, 0]`, may be used wherever a
  variable of the element type may be: the contact and coil `var`, operands, and the targets `to`, `out`
  and `outs`.
  - Each subscript is an integer literal or an integer variable; expressions such as `XO[I-1]` belong
    in `expr` / `execute`.
  - A literal subscript is checked against the bounds on load.
  - A variable subscript is checked at run time: out of range, the PLC stops with *"Array index 9 out
    of bounds [0..3]"* (IEC 61131-3 Annex E: an error), as in ST.
  - A **whole array** (a plain array name) is an operand only for a block pin, function box input or
    user function input of exactly that array type, and a target only for an `outs` of that type.
  - Copied into the ST unchanged.
- **Block outputs (v2):** where a rung *reads* a value (a contact's `var`, and every operand above)
  it may also name `<instance>.<output>`, for example `FWD_MON.CMD`, `T1.Q` or `C1.CV`. `<instance>`
  is a variable of a standard block or a `pous` FUNCTION_BLOCK; `<output>` is one of that block's
  outputs or `ENO`, in any letter case. The type is the output's type, so a contact needs a BOOL
  output. It is copied into the ST unchanged. As with `outs` (§4.2), a rung placed above the
  block's rung reads the value from the previous scan. IEC 61131-3 Table 32: outside the block,
  outputs may be read but never written, and inputs are not accessible. So `T1.IN` is refused, and
  a coil, `to`, `out` or `outs` that names `T1.Q` is refused. An LD FUNCTION has no instances.
- Targets (`to`, `out`, `outs` values) must be declared variables, never literals and never
  `<instance>.<output>`.

### 4.2 Logic nodes (left side)

| Kind | Shape | ST |
|---|---|---|
| `series` | `{ "id", "series": [node, node, …] }` (≥ 2 items) | `a AND b AND …` |
| `parallel` | `{ "id", "parallel": [node, node, …] }` (≥ 2 items) | `(a OR b OR …)` |
| `contact` | `{ "id", "contact": "NO"\|"NC"\|"P"\|"N", "var": "X" }` (BOOL `var`, or a BOOL block output such as `T1.Q`, §4.1) | `X` / `NOT X` / hidden `R_TRIG` / hidden `F_TRIG` |
| `compare` | `{ "id", "compare": "GT"\|"GE"\|"EQ"\|"NE"\|"LT"\|"LE", "left": op, "right": op }` | `(left > right)` |
| `expr` | `{ "id", "expr": "Count >= Limit AND Mode = 2" }` | hidden `LD_C_n := (<text>);`, then `LD_C_n` |
| `block` | see below | FB call; power continues from `powerOut` |
| `call` | see below (v2) | function call with `EN`/`ENO`; power continues from `ENO` |

**`expr`: inline ST condition.** One ST expression of type BOOL, kept exactly as typed.
It may use variables, literals, operators, standard functions and `pous` FUNCTIONs.
It must not contain `;` or statements. The result is first stored in a hidden BOOL `LD_C_n`
(Phase 5c), so the live view can show whether the condition is TRUE; the rung continues with
`LD_C_n`.

**`block`: function block on the rung.**

```json
{ "id": "n7", "block": "TON", "instance": "T1",
  "powerIn": "IN", "powerOut": "Q",
  "pins": { "PT": "T#5s" },
  "outs": { "ET": "Elapsed" } }
```

| Key | Required | Rule |
|---|---|---|
| `block` | yes | `FB_DEFS` name or a `FUNCTION_BLOCK` from `pous` |
| `instance` | yes | a variable of exactly that type. **Each instance is placed only once in the file.** |
| `powerIn` | no | a BOOL input, or `"EN"` (v2); default = the block's first BOOL input, else `EN` |
| `powerOut` | no | a BOOL output, or `"ENO"` (v2); default = the block's first BOOL output, else `ENO` |
| `pins` | no | other inputs → operand; may not include `powerIn`, and never `EN` |
| `outs` | no | outputs → target variable; types must match; may not include `powerOut`, and never `ENO` |

Generated: `T1(IN := <power>, PT := T#5s);` then `Elapsed := T1.ET;`, and the rung continues with `T1.Q`.
Inputs that are not wired keep their last value, as in ST.
Each `outs` copy runs right after the block call, at that rung's place in the scan, so a rung
placed above the block reads the value from the previous scan.

**`EN` / `ENO` on a block (v2).** Every block has the IEC 61131-3 execution control pins
`EN` (BOOL input) and `ENO` (BOOL output), even when its definition does not list them.
With `"powerIn": "EN"` the rung power enables the block, and the input that took power
before (for example `IN`) becomes an ordinary pin set through `pins`:

```json
{ "id": "n8", "block": "TON", "instance": "T1", "powerIn": "EN", "powerOut": "ENO",
  "pins": { "IN": "weigh_command", "PT": "T#2s" }, "outs": { "Q": "settled" } }
```

Generated: `T1(EN := <power>, IN := weigh_command, PT := T#2s);` and the rung continues
with `T1.ENO`. While the power is off the block body does not run: its outputs keep their
values, and `T1.ENO` is FALSE (IEC 61131-3 2.5.2.1a). A block with no BOOL input or output
(a user `FUNCTION_BLOCK` with only numeric pins) can sit on a rung through `EN`/`ENO`.

**`call`: function box on the rung (v2).** A standard function or a `pous` FUNCTION placed
in the rung logic, as in IEC LD: the rung power goes into `EN` and the rung continues from
`ENO`. Boxes can be chained; values pass between them through variables.

```json
{ "id": "n4", "call": "SUB", "args": { "IN1": "gross_int", "IN2": "tare_weight" }, "out": "net_int" }
```

| Key | Required | Rule |
|---|---|---|
| `call` | yes | a standard function (`STEngine.functions.isStandardFunction`) or a `pous` FUNCTION |
| `args` | yes | formal input name → operand. A standard function needs every parameter (`IN`, or `IN1`..`INn` for extensible ones such as `ADD`); a user FUNCTION's inputs that are left out keep their declared default. Never `EN`/`ENO`. |
| `out` | no | target variable for the result; the type must fit. It may be one of the box's own inputs (`PTR := SUB(PTR, 1)`, Annex F.4); boxes further on read the new value. Leave it out when the result is only wired on with `@id` |
| `outs` | no | user FUNCTION `VAR_OUTPUT` name → target variable; never `ENO` |

Generated, with a hidden BOOL `LD_ENO_n` and, when the function returns a value, a hidden
result `LD_R_n` of the result type per box (§5):

```
LD_R_2 := SUB(EN := <power>, IN1 := gross_int, IN2 := tare_weight, ENO => LD_ENO_2);
IF LD_ENO_2 THEN net_int := LD_R_2; END_IF;
```

The rung continues with `LD_ENO_2`. With no power before the box, `EN := TRUE`.
`ENO` is FALSE when the power is off, and also when the function fails at runtime
(for example `INT_TO_BCD` of a negative number, a bad BCD digit, a division by zero);
the PLC keeps running. **`out` is written only when `ENO` is TRUE**, so it keeps its last
value while the box is off or failing (IEC 61131-3 2.5.1.2 rule 4 leaves this to the
implementation). `outs` of a user FUNCTION are not written while the power is off.
Unlike the `func` output, a `call` box can sit in the middle of a rung and report errors.

### 4.3 Outputs (right side)

| Kind | Shape | ST (`P` = rung power) |
|---|---|---|
| `coil` | `{ "id", "coil": "normal"\|"negated"\|"set"\|"reset", "var": "Y" }` (BOOL) | `Y := P;` / `Y := NOT P;` / `IF P THEN Y := TRUE; END_IF;` / `… FALSE …` |
| `move` | `{ "id", "move": op, "to": "B" }` | `IF P THEN B := op; END_IF;` |
| `func` | `{ "id", "func": "ADD", "args": [op, op], "out": "Sum" }` | `IF P THEN Sum := ADD(a, b); END_IF;` |
| `execute` | `{ "id", "execute": "rResult := a + b;\n…" }` | `IF P THEN <text> END_IF;` |

- `func` names a standard function (`STEngine.functions.isStandardFunction`) or a `pous` FUNCTION.
- **`execute`: inline ST box.** Contains one or more ST **statements**, kept exactly as typed
  (newlines included). Allowed: assignments, `IF`, `CASE`, `FOR`, `WHILE`, `REPEAT`, calls
  of declared FB instances and functions. Not allowed: `VAR` declarations, POU declarations,
  and a top-level `RETURN` or `EXIT`. All variables must be in `variables`.

If a rung has more than one output, `P` is first stored in a hidden `LD_P_<n> : BOOL` variable.
If `logic` is `null`, `P` is `TRUE` and the generator leaves out the `IF P THEN … END_IF;`
wrapper (`execute` text is emitted as is, `Y := TRUE;` for a normal coil).
A `series` that sits inside a `parallel` is wrapped in parentheses, so the ST reads like the drawing.

---

## 5. Hidden names

The generator creates names with the prefix `LD_` (`LD_P_n`, `LD_RT_n`, `LD_FT_n`, and in v2 `LD_ENO_n` and
`LD_R_n`, the `ENO` and the result of a `call` box, and `LD_C_n`, the result of an `expr` box). They are numbered per scope: the PROGRAM and
every LD FUNCTION start again at 1, and each FUNCTION declares its own in its `VAR` block.
**User names (program, variables, POUs) must not start with `LD_`.**
Hidden names are not saved in the JSON. They are recalculated on every generate.

---

## 6. Generated ST layout

```
<pous[0]: its source (ST), or the FUNCTION generated from its rungs (LD, §2.1)>
<pous[1] …>
…
VAR_GLOBAL … END_VAR              (only if any VAR_GLOBAL variable exists)
PROGRAM <program>
VAR_INPUT … END_VAR
VAR_OUTPUT … END_VAR
VAR … <hidden LD_ variables> END_VAR
(* Rung r1: comment *)
…one block per rung, in order…
END_PROGRAM
```

The generator records the ST line range of every rung, every `execute` / `expr` node and
every POU, including the rungs and nodes of LD FUNCTIONs (paths `pous[i].rungs[j]…`). Compile and
runtime errors are mapped back through it.

It also returns, for the PROGRAM, the hidden names each node uses (`nodes`: node id →
`{ trig }` for a P / N contact, `{ cond }` for an `expr`, `{ eno, result }` for a `call`). None of
this is stored in the file. The editor uses the line map to show PLC compile and runtime errors at
their rung (when the text running is exactly the generated ST), and `nodes` for the live view
(`ld-live.js`), which reads those hidden variables from the PLC's values.

---

## 7. Validation on load

Checks run in this order. All problems from one stage are collected and listed together.
Paths use the JSON tree, for example `rungs[2].logic.series[1].var`.

| Stage | On failure |
|---|---|
| 1. JSON parse | reject the file: `Invalid JSON at position 214` |
| 2. `format` / `version` | reject: `Not a ladder file` / `Unsupported version 3`. Versions 1 and 2 are accepted. |
| 3. Shape (`ld-schema.js`): types, required keys, one kind key per node, unknown keys, enum values, list lengths; in a `version: 1` file, any v2 feature (`call`, `EN`/`ENO` power pins, `@` wires, `instance.output` reads, ARRAY types and elements, `language`) | reject the file |
| — Upgrade (`ld-schema.upgrade`) | a version 1 file becomes version 2 (only the number changes) |
| 4. Meaning (`ld-validate.js`): names, keywords, `LD_` prefix, duplicate names and ids, declared variables, block outputs read only (`instance.output`, §4.1), array types, bounds of literal subscripts and integer subscript variables (§3, §4.1), BOOL for contacts and coils, pin names and types, `EN`/`ENO` power pins, `call` functions, arguments and result types, `@` wires, addresses, instance used once, pou name matches source; LD FUNCTION scopes and rules (§2.1) and call order | reject the file |
| 5. Compile of generated ST (`STEngine.compile`) | **load anyway**, mark the failing `execute` / `expr` / POU in red with the message, and block Run until it is fixed |

Stage 5 does not reject the file because user-typed ST is valid file content even
when it doesn't compile yet. An error that the line map places outside user text is reported
as a converter bug.

A rejected file never replaces the current diagram.

---

## 8. Identifier rule

`^[A-Za-z_][A-Za-z0-9_]*$`, not in `STEngine.KEYWORDS`, no double underscore `__`,
does not start with `LD_`. Names are compared case-insensitively.

---

## 9. Complete example (uses every node kind)

```json
{
  "format": "st-ide-ladder",
  "version": 2,
  "program": "Main",
  "pous": [
    { "id": "p1", "name": "FB_Pump", "kind": "FUNCTION_BLOCK",
      "source": "FUNCTION_BLOCK FB_Pump\nVAR_INPUT Run : BOOL; END_VAR\nVAR_OUTPUT Ok : BOOL; Speed : INT; END_VAR\nOk := Run;\nIF Run THEN Speed := 100; ELSE Speed := 0; END_IF;\nEND_FUNCTION_BLOCK" },
    { "id": "p2", "name": "Clamp", "kind": "FUNCTION",
      "source": "FUNCTION Clamp : INT\nVAR_INPUT X : INT; END_VAR\nClamp := MIN(X, 100);\nEND_FUNCTION" }
  ],
  "variables": [
    { "name": "Start", "type": "BOOL", "section": "VAR_INPUT",  "address": "%IX0.0" },
    { "name": "Stop",  "type": "BOOL", "section": "VAR_INPUT",  "address": "%IX0.1" },
    { "name": "Motor", "type": "BOOL", "section": "VAR_OUTPUT", "address": "%QX0.0" },
    { "name": "Lamp",  "type": "BOOL", "section": "VAR_OUTPUT" },
    { "name": "Alarm", "type": "BOOL", "section": "VAR" },
    { "name": "Count", "type": "INT",  "section": "VAR" },
    { "name": "Limit", "type": "INT",  "section": "VAR", "init": "5" },
    { "name": "Speed", "type": "INT",  "section": "VAR" },
    { "name": "Total", "type": "INT",  "section": "VAR" },
    { "name": "T1",    "type": "TON",     "section": "VAR" },
    { "name": "C1",    "type": "CTU",     "section": "VAR" },
    { "name": "P1",    "type": "FB_Pump", "section": "VAR" }
  ],
  "rungs": [
    { "id": "r1", "comment": "Motor latch",
      "logic": { "id": "n1", "series": [
        { "id": "n2", "parallel": [
          { "id": "n3", "contact": "NO", "var": "Start" },
          { "id": "n4", "contact": "NO", "var": "Motor" } ] },
        { "id": "n5", "contact": "NC", "var": "Stop" } ] },
      "outputs": [ { "id": "o1", "coil": "normal", "var": "Motor" } ] },

    { "id": "r2", "comment": "Lamp after 5 s",
      "logic": { "id": "n6", "series": [
        { "id": "n7", "contact": "NO", "var": "Motor" },
        { "id": "n8", "block": "TON", "instance": "T1", "pins": { "PT": "T#5s" } } ] },
      "outputs": [ { "id": "o2", "coil": "normal", "var": "Lamp" } ] },

    { "id": "r3", "comment": "Count starts",
      "logic": { "id": "n9", "series": [
        { "id": "n10", "contact": "P", "var": "Start" },
        { "id": "n11", "block": "CTU", "instance": "C1", "powerIn": "CU",
          "pins": { "PV": "Limit" }, "outs": { "CV": "Count" } } ] },
      "outputs": [ { "id": "o3", "coil": "set", "var": "Alarm" } ] },

    { "id": "r4", "comment": "Pump with inline condition",
      "logic": { "id": "n12", "series": [
        { "id": "n13", "contact": "NO", "var": "Motor" },
        { "id": "n14", "expr": "Count >= Limit AND Limit = 5" },
        { "id": "n15", "block": "FB_Pump", "instance": "P1", "outs": { "Speed": "Speed" } } ] },
      "outputs": [
        { "id": "o4", "func": "Clamp", "args": ["Speed"], "out": "Speed" },
        { "id": "o5", "execute": "Total := Total + Speed;\nIF Total > 1000 THEN Total := 0; END_IF;" } ] },

    { "id": "r5", "comment": "Reset alarm",
      "logic": { "id": "n16", "series": [
        { "id": "n17", "contact": "NC", "var": "Motor" },
        { "id": "n18", "compare": "EQ", "left": "Count", "right": "0" } ] },
      "outputs": [
        { "id": "o6", "coil": "reset", "var": "Alarm" },
        { "id": "o7", "move": "0", "to": "Total" } ] }
  ]
}
```

Generated ST (all of it compiles with the current `st-runtime.js`):

```st
FUNCTION_BLOCK FB_Pump
VAR_INPUT Run : BOOL; END_VAR
VAR_OUTPUT Ok : BOOL; Speed : INT; END_VAR
Ok := Run;
IF Run THEN Speed := 100; ELSE Speed := 0; END_IF;
END_FUNCTION_BLOCK
FUNCTION Clamp : INT
VAR_INPUT X : INT; END_VAR
Clamp := MIN(X, 100);
END_FUNCTION
PROGRAM Main
VAR_INPUT Start AT %IX0.0 : BOOL; Stop AT %IX0.1 : BOOL; END_VAR
VAR_OUTPUT Motor AT %QX0.0 : BOOL; Lamp : BOOL; END_VAR
VAR
  Alarm : BOOL; Count : INT; Limit : INT := 5; Speed : INT; Total : INT;
  T1 : TON; C1 : CTU; P1 : FB_Pump;
  LD_RT_1 : R_TRIG; LD_C_1 : BOOL; LD_P_1 : BOOL; LD_P_2 : BOOL;
END_VAR
(* Rung r1: Motor latch *)
Motor := (Start OR Motor) AND NOT Stop;
(* Rung r2: Lamp after 5 s *)
T1(IN := Motor, PT := T#5s);
Lamp := T1.Q;
(* Rung r3: Count starts *)
LD_RT_1(CLK := Start);
C1(CU := LD_RT_1.Q, PV := Limit);
Count := C1.CV;
IF C1.Q THEN Alarm := TRUE; END_IF;
(* Rung r4: Pump with inline condition *)
LD_C_1 := (Count >= Limit AND Limit = 5);
P1(Run := Motor AND LD_C_1);
Speed := P1.Speed;
LD_P_1 := P1.Ok;
IF LD_P_1 THEN Speed := Clamp(Speed); END_IF;
IF LD_P_1 THEN
  Total := Total + Speed;
  IF Total > 1000 THEN Total := 0; END_IF;
END_IF;
(* Rung r5: Reset alarm *)
LD_P_2 := NOT Motor AND (Count = 0);
IF LD_P_2 THEN Alarm := FALSE; END_IF;
IF LD_P_2 THEN Total := 0; END_IF;
END_PROGRAM
```


## 9a. Version 2 example: EN/ENO (`examples/weigh-en-eno.ld.json`)

Rung r1 is the IEC 61131-3 Annex F `WEIGH` example as a chain of function boxes; rung r2 is a
TON enabled through `EN`. Drawn:

```
 | weigh_command    +------------+    +------------+    +------------+  weigh_ok |
 +------| |--------|EN       ENO|----|EN       ENO|----|EN       ENO|----( )-----+
 |                  | BCD_TO_INT |    |    SUB     |    | INT_TO_BCD |           |
 |  gross_weight ---|IN          |    |IN1         |    |IN          |           |
 |                  +------------+    |IN2         |    +------------+           |
 |                                    +------------+                             |
 |                                                                               |
 | scale_ready      +--------------+                                 timer_ok    |
 +------| |--------|EN   TON   ENO|---------------------------------( )----------+
 |  weigh_command --|IN          Q|-- settled                                    |
 |          T#2s ---|PT            |                                             |
 |                  +--------------+                                             |
```

Data between the boxes goes through variables: `BCD_TO_INT` writes `gross_int`; `SUB` reads
`gross_int` (`IN1`) and `tare_weight` (`IN2`) and writes `net_int`; `INT_TO_BCD` reads `net_int`
and writes `net_weight`. `weigh_ok` is TRUE only when all three boxes ran without an error.

```json
{
  "format": "st-ide-ladder",
  "version": 2,
  "program": "Scale",
  "comment": "IEC 61131-3 Annex F WEIGH as a function box chain, and a TON frozen by EN",
  "variables": [
    { "name": "weigh_command", "type": "BOOL", "section": "VAR_INPUT", "address": "%IX0.0" },
    { "name": "scale_ready",   "type": "BOOL", "section": "VAR_INPUT", "address": "%IX0.1" },
    { "name": "gross_weight",  "type": "WORD", "section": "VAR_INPUT", "init": "16#0250", "comment": "BCD" },
    { "name": "tare_weight",   "type": "INT",  "section": "VAR", "init": "20" },
    { "name": "gross_int",     "type": "INT",  "section": "VAR" },
    { "name": "net_int",       "type": "INT",  "section": "VAR" },
    { "name": "net_weight",    "type": "WORD", "section": "VAR_OUTPUT", "comment": "BCD" },
    { "name": "weigh_ok",      "type": "BOOL", "section": "VAR_OUTPUT", "address": "%QX0.0" },
    { "name": "settled",       "type": "BOOL", "section": "VAR" },
    { "name": "timer_ok",      "type": "BOOL", "section": "VAR" },
    { "name": "T1",            "type": "TON",  "section": "VAR" }
  ],
  "rungs": [
    { "id": "r1", "comment": "WEIGH: BCD gross minus tare, back to BCD",
      "logic": { "id": "n1", "series": [
        { "id": "n2", "contact": "NO", "var": "weigh_command" },
        { "id": "n3", "call": "BCD_TO_INT", "args": { "IN": "gross_weight" }, "out": "gross_int" },
        { "id": "n4", "call": "SUB", "args": { "IN1": "gross_int", "IN2": "tare_weight" }, "out": "net_int" },
        { "id": "n5", "call": "INT_TO_BCD", "args": { "IN": "net_int" }, "out": "net_weight" } ] },
      "outputs": [ { "id": "o1", "coil": "normal", "var": "weigh_ok" } ] },

    { "id": "r2", "comment": "Settling timer, frozen while the scale is not ready",
      "logic": { "id": "n6", "series": [
        { "id": "n7", "contact": "NO", "var": "scale_ready" },
        { "id": "n8", "block": "TON", "instance": "T1", "powerIn": "EN", "powerOut": "ENO",
          "pins": { "IN": "weigh_command", "PT": "T#2s" }, "outs": { "Q": "settled" } } ] },
      "outputs": [ { "id": "o2", "coil": "normal", "var": "timer_ok" } ] }
  ]
}
```

Generated rungs:

```st
(* Rung r1: WEIGH: BCD gross minus tare, back to BCD *)
LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);
IF LD_ENO_1 THEN gross_int := LD_R_1; END_IF;
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := gross_int, IN2 := tare_weight, ENO => LD_ENO_2);
IF LD_ENO_2 THEN net_int := LD_R_2; END_IF;
LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := net_int, ENO => LD_ENO_3);
IF LD_ENO_3 THEN net_weight := LD_R_3; END_IF;
weigh_ok := LD_ENO_3;

(* Rung r2: Settling timer, frozen while the scale is not ready *)
T1(EN := scale_ready, IN := weigh_command, PT := T#2s);
settled := T1.Q;
timer_ok := T1.ENO;

END_PROGRAM
```

## 9b. Version 2 example: a FUNCTION body in ladder (`examples/weigh-ld-body.ld.json`)

IEC 61131-3 Annex F `WEIGH`, with its body drawn in ladder. The boxes are connected by `@` wires,
so no local variables are needed. The program is the same as `examples/weigh-function.ld.json`
(where `WEIGH` is written in ST) and gives the same results.

```
FUNCTION WEIGH : WORD   (* body in LD *)

 |                                                                                          |
 | weigh_command    +------------+        +------------+        +------------+              |
 +------| |---------|EN       ENO|--------|EN       ENO|--------|EN       ENO|------( )-----+
 |                  | BCD_TO_INT |        |    SUB     |        | INT_TO_BCD |      ENO     |
 |                  |            |        |            |        |            |              |
 |  gross_weight ---|IN          |--------|IN1         |--------|IN          |---- WEIGH    |
 |                  +------------+        |            |        +------------+              |
 |                                        |            |                                    |
 |                  tare_weight ----------|IN2         |                                    |
 |                                        +------------+                                    |
 |                                                                                          |
END_FUNCTION
```

```json
{
  "id": "f1",
  "name": "WEIGH",
  "kind": "FUNCTION",
  "language": "LD",
  "returnType": "WORD",
  "comment": "IEC 61131-3 Annex F example function WEIGH, body in LD",
  "variables": [
    {
      "name": "weigh_command",
      "type": "BOOL",
      "section": "VAR_INPUT"
    },
    {
      "name": "gross_weight",
      "type": "WORD",
      "section": "VAR_INPUT",
      "comment": "BCD encoded"
    },
    {
      "name": "tare_weight",
      "type": "INT",
      "section": "VAR_INPUT"
    }
  ],
  "rungs": [
    {
      "id": "f1r1",
      "comment": "BCD to binary, minus tare, back to BCD",
      "logic": {
        "id": "f1n1",
        "series": [
          {
            "id": "f1n2",
            "contact": "NO",
            "var": "weigh_command"
          },
          {
            "id": "f1n3",
            "call": "BCD_TO_INT",
            "args": {
              "IN": "gross_weight"
            }
          },
          {
            "id": "f1n4",
            "call": "SUB",
            "args": {
              "IN1": "@f1n3",
              "IN2": "tare_weight"
            }
          },
          {
            "id": "f1n5",
            "call": "INT_TO_BCD",
            "args": {
              "IN": "@f1n4"
            },
            "out": "WEIGH"
          }
        ]
      },
      "outputs": [
        {
          "id": "f1o1",
          "coil": "normal",
          "var": "ENO"
        }
      ]
    }
  ]
}
```

Generated:

```st
FUNCTION WEIGH : WORD
VAR_INPUT
  weigh_command : BOOL;
  gross_weight : WORD;  (* BCD encoded *)
  tare_weight : INT;
END_VAR
VAR
  LD_ENO_1 : BOOL;  (* hidden: ENO of BCD_TO_INT in rung f1r1 *)
  LD_R_1 : INT;     (* hidden: result of BCD_TO_INT in rung f1r1 *)
  LD_ENO_2 : BOOL;  (* hidden: ENO of SUB in rung f1r1 *)
  LD_R_2 : INT;     (* hidden: result of SUB in rung f1r1 *)
  LD_ENO_3 : BOOL;  (* hidden: ENO of INT_TO_BCD in rung f1r1 *)
  LD_R_3 : WORD;    (* hidden: result of INT_TO_BCD in rung f1r1 *)
END_VAR

(* Rung f1r1: BCD to binary, minus tare, back to BCD *)
LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := LD_R_1, IN2 := tare_weight, ENO => LD_ENO_2);
LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := LD_R_2, ENO => LD_ENO_3);
IF LD_ENO_3 THEN WEIGH := LD_R_3; END_IF;
ENO := LD_ENO_3;

END_FUNCTION
```

---

## 10. Rendering notes (not stored in the file)

Layout is always computed from the tree. Nothing about position is saved.
- The left rail is shared by every rung. The right rail sits after the widest rung, and coils are right-aligned to it.
- Shorter rungs and shorter parallel branches are padded with horizontal wire.
- `execute` boxes and multi-line `expr` boxes grow taller to fit their text.
- Bridge wiring and outputs in the middle of a rung cannot be drawn. The editor never offers them.
- `EN` is drawn as the top input pin and `ENO` as the top output pin of a box when they carry
  the power (IEC 61131-3 Table 20).
- A `call` box is drawn as IEC 61131-3 2.5.1.1 rules 10 and 11 describe: `EN` / `ENO` on the top row (on the rung
  wire), the function name in the box, inputs below `EN`, the result on the row below `ENO` with no pin name, then
  the `outs` of a user FUNCTION. An `@id` input is drawn as a wire from the result pin of box `id` to that input:
  straight when both are on the same row, else with one vertical step. A wire whose source is not an earlier
  box of the rung shows its `@id` text instead.

---

Live view (Phase 5c): while the PLC runs the diagram, each wire is drawn with the power it carries
(the layout tags wires with `rail`, `in:<id>`, `out:<id>` or `rung:<id>`), and the layout leaves room
next to every box pin that names a variable for its current value. Nothing of this is stored.

## 11. Changes from version 1

| Change | Effect on v1 files |
|---|---|
| `version` is `2` | v1 files are read and upgraded on load (`ld-schema.upgrade`); only the number changes |
| `block.powerIn` may be `"EN"`, `block.powerOut` may be `"ENO"` (§4.2) | none: the defaults are unchanged |
| Default power pins fall back to `EN` / `ENO` when a block has no BOOL input / output | none: such blocks were invalid in v1 |
| New logic node `call` (§4.2) | none: new node kind |
| New hidden names `LD_ENO_n`, `LD_R_n` (§5) | none |
| Generated ST header says `(format v2)` | none |
| `pous[].language`: FUNCTION bodies drawn in ladder (§2, §2.1) | none: ST POUs are unchanged (`language` defaults to `"ST"`) |
| `@id` box wires as operands (§4.1); `out` of a `call` box is optional | none |
| Hidden `LD_` names numbered per scope (§5) | none: programs without LD FUNCTIONs generate the same ST |
| Block outputs read as `<instance>.<output>` in contacts and operands (§4.1, Phase 4d-1) | none: such names were refused in v1 |
| ARRAY variables and `name[i]` elements (§3, §4.1, Phase 4d-5) | none: such types and names were refused in v1 |

A file that says `"version": 1` but uses a v2 feature is rejected at stage 3 with a message
asking for `"version": 2`.

