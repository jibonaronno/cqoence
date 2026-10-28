# TEST01: IEC 61131-3 Annex F examples as ladder files

Every example in IEC 61131-3 Annex F (the 1996 examples, `03.annex_f_examples.pdf`) drawn as an
equivalent ladder file in format v2. Open them in the Ladder tab with **Open… → This computer** and run
them in the simulator. Any failure goes to **Phase 4d**.

## How the examples were turned into ladder

- **LD or FBD figure in the standard** (F.1, F.2, F.3, F.4, F.6.7, F.6.9, the actions of F.7): drawn
  rung by rung from the figure.
- **Function block bodies:** ladder FUNCTION_BLOCK bodies are not supported yet. So the body is drawn
  as the **program**: the FB's VAR_INPUT / VAR_OUTPUT become the program's inputs and outputs, and
  BOOL inputs and outputs get `%IX` / `%QX` addresses so they can be switched in the simulator.
- **Body given in ST only** (F.6.1 to F.6.13, except the FBD ones): the FB stays ST in `pous`, copied
  from the standard. A ladder program puts it on a rung: a contact feeds the FB's power input, and
  numeric pins come from program variables with example initial values.
- **SFC** (F.5, F.7, F.8): one BOOL per step. The rungs come in three groups, in this order:
  1. transition rungs, computed from the step states at the start of the scan; at a divergence the
     left branch wins;
  2. firing rungs: R the source steps, S the target steps;
  3. action rungs: N actions are normal coils, S and R actions are set and reset coils.

  Initial steps have `init: TRUE`. A step time `X.T >= t` is a TON on the step, placed in the
  transition rung. Block outputs are read directly, as in the standard (`BLINK.Q`, `LEVEL_CTR.Q`).
- Text kept exactly as the standard wrote it, even where it fails today, so the test shows the gap.
  Examples: `ARRAY` variables, `Q := 0` for a BOOL, `MOD(a, b)`. DIFFEQ follows the Ed.2 text. The only corrections are obvious typos in the standard; each one is named in
  that file's `comment`.

## Files

| File | Annex F | Drawing |
|---|---|---|
| F01_WEIGH | F.1 function WEIGH | LD FUNCTION body: BCD_TO_INT → SUB → INT_TO_BCD chained by EN/ENO, called from a rung (same as `examples/weigh-ld-body`) |
| F02_CMD_MONITOR | F.2 FB CMD_MONITOR | LD figure: parallel branches → CMD; ACK → (R) ALRM; CMD → TON → /FDBK → (S) ALRM |
| F03_FWD_REV_MON | F.3 FB FWD_REV_MON | LD figure: two CMD_MONITOR blocks (ST FB), contention latch with S/R coils, contacts on `FWD_MON.CMD` / `REV_MON.CMD` |
| F04_STACK_INT | F.4 FB STACK_INT | LD figure without jumps: dispatch flags instead of `>>RESET` / `>>POP_STK` / `>>PUSH_STK`; MOVE, LIMIT, SUB, LT, ADD, EQ boxes; `STK : ARRAY[0..127] OF INT` |
| F05_MIX_2_BRIX | F.5 FB MIX_2_BRIX | SFC with a parallel divergence (weighing ∥ bricks) and convergence |
| F06_01_LAG1 | F.6.1 | ST FB on a rung |
| F06_02_DELAY | F.6.2 | ST FB (ARRAY, `MOD(...)`) on a rung |
| F06_03_AVERAGE | F.6.3 | ST FB using DELAY, on a rung (the standard declares `EN` but uses `RUN`; declared `RUN`) |
| F06_03_AVERAGE_CORRECTED | F.6.3, corrected | Same rung and DELAY; AVERAGE keeps the sum of the last N samples: after the FIFO call, `SUM := SUM + XIN - FIFO.XOUT`. Not in the standard; see the note below |
| F06_04_INTEGRAL | F.6.4 | ST FB on a rung; power out of `Q` |
| F06_05_DERIVATIVE | F.6.5 | ST FB on a rung |
| F06_06_HYSTERESIS | F.6.6 | ST FB with no BOOL input, on the rung through `EN` |
| F06_07_LIMITS_ALARM | F.6.7 | FBD figure: DIV / SUB / ADD boxes with an `@` wire, two HYSTERESIS blocks, `>=1` as a parallel |
| F06_09_ANALOG_MONITOR | F.6.8 + F.6.9 | FBD figure: four LIMITS_ALARM blocks, `>=1` of their QH. No STRUCT yet, so `L : ANALOG_LIMITS` is ten inputs `L_HS` … `L_LS` |
| F06_10_PID | F.6.10 | ST FB PID (uses INTEGRAL, DERIVATIVE) on a rung |
| F06_11_DIFFEQ | F.6.11 | ST FB, Ed.2 text with fixed arrays, on a rung; the program's arrays `A_COEF`, `B_COEF` (with initial coefficients) wired to the `A` and `B` pins |
| F06_12_RAMP | F.6.12 | ST FB on a rung; power out of `BUSY` |
| F06_13_TRANSFER | F.6.13 | ST FB (uses INTEGRAL) on a rung |
| F07_GRAVEL | F.7 program GRAVEL | Three SFCs and the FBD action of figure F.6: the blinker `/BLANK.Q → BLINK → BLANK` and `PULSE → LEVEL_CTR` as chained blocks, `BLINK.Q`, `LEVEL_CTR.Q` and `LEVEL_CTR.CV` read directly. Addresses from figure F.8. Timer presets are example values |
| F08_AGV | F.8 program AGV | Two SFCs of figure F.12. Addresses from figure F.11 |

## Status (Node: open → validate → generate → compile; `test/ld-test01.test.js`)

After Phase 4d-5a (2026-10-27): **all files open, compile and behave as the standard's code says** (VM
scans for each one in `test/ld-test01.test.js`).

**Note on F06_03 AVERAGE.** The standard's own code is wrong, both in Annex F 1996 and in Ed.2. It runs
`SUM := SUM - FIFO.XOUT; FIFO(...); SUM := SUM + FIFO.XOUT;`, which subtracts the old FIFO output and
adds the new one, so SUM never takes in XIN. After a step from 10 to 20 with N = 4, XOUT settles at
12.5 instead of 20. A running average would be `SUM := SUM + XIN - FIFO.XOUT` after the FIFO call.
The file keeps the standard's code, and the test checks that the engine runs it exactly as written.
**`F06_03_AVERAGE_CORRECTED`** is the corrected version. A step from 10 to 20 gives 12.5, 15, 17.5,
then 20 from the N-th sample on.

**Note on F06_11 DIFFEQ.** The file uses the Ed.2 text, with fixed arrays `A : ARRAY[1..127] OF REAL` and
`B : ARRAY[0..127] OF REAL`; the 1996 annex had open arrays. In the body, `XOUT := XOUT + A[I] * XO[I]`
reads `XO[I]` before `XO[I] := XO[I-1]` shifts the history. So `A[1]` multiplies the output from two
scans back: with `A[1] = 0.5`, `B[0] = 0.5`, `XOUT(k) = 0.5 XIN(k) + 0.5 XOUT(k-2)`, and a step 0 → 1 gives
0.5, 0.5, 0.75, 0.75, 0.875 … This may be intended (Ed.2 keeps it), but it differs from the usual
`y(k-1)` form. The test checks that the engine runs it as written.

`test/ld-test01.test.js` lists the files still waiting for a Phase 4d step; every other file must open,
compile and keep its saved layout.

Problems found (candidates for Phase 4d), with the example files that show each one:

| # | Problem | Example files |
|---|---|---|
| 1 | ~~**Contacts on FB outputs** (`FWD_MON.CMD`), as the IEC drawing shows them, are refused: "undeclared variable"~~ **Done in 4d-1:** `instance.output` reads (FORMAT-v2 §4.1) | `F03_FWD_REV_MON.ld.json` (also used now by F05, F07) |
| 2 | ~~**ARRAY variables and operands** (`STK : ARRAY[0..127] OF INT`, `STK[PTR]` in a move): unknown type and "not a variable name"~~ **Done in 4d-5a:** ARRAY variables, `name[i]` elements, whole arrays on array pins (FORMAT-v2 §3, §4.1) | `F04_STACK_INT.ld.json` (unchanged), `F06_11_DIFFEQ.ld.json` |
| 3 | ~~**A function box whose result is also its input** (`PTR := SUB(PTR, 1)`, drawn in STACK_INT) is refused with "Duplicate declaration of PTR"~~ **Done in 4d-4:** `out` may be one of the box's inputs; the next box reads the new value | `F04_STACK_INT.ld.json` |
| 4 | ~~**BOOL literals `0` and `1`** (`Q : BOOL := 0`, `BUSY := 0`, `RUN := 1`) do not compile~~ **Done in 4d-2:** `0` / `1` are FALSE / TRUE where a BOOL is expected (initial values, assignments, call arguments). Ed.2 2.2.1: "Boolean data shall be represented by integer literals with the value zero (0) or one (1), or the keywords FALSE or TRUE" | `F06_06_HYSTERESIS.ld.json`, `F06_07_LIMITS_ALARM.ld.json`, `F06_09_ANALOG_MONITOR.ld.json` (HYSTERESIS: `Q := 0`), `F06_12_RAMP.ld.json` (RAMP: `BUSY := 0`), `F06_13_TRANSFER.ld.json` (TRANSFER: `RUN := 1`) |
| 5 | ~~**`MOD(a, b)` as a function call** (Table 24 #16a) does not parse; only the operator `a MOD b` works~~ **Done in 4d-3:** `MOD(a, b)` and `MOD(IN1 := a, IN2 := b)` call the standard function | `F06_02_DELAY.ld.json`, `F06_03_AVERAGE.ld.json` (both through DELAY) |
| 6 | ~~**Crash:** a block whose ST FUNCTION_BLOCK does not parse makes code generation throw a TypeError in `ld-catalog.powerPin`~~ **Done in 4d-3:** a user POU whose ST does not parse (block, function box, wired box, `func`, `expr`) is reported at its own source line, never a crash | `F06_02_DELAY.ld.json`, `F06_11_DIFFEQ.ld.json` |
| 7 | ~~**Open arrays `ARRAY[1..] OF REAL`** as VAR_INPUT~~ **Resolved in 4d-5a:** Ed.2 gives DIFFEQ fixed arrays (`ARRAY[1..127]`, `ARRAY[0..127]`); the file uses the Ed.2 text. Open arrays (`ARRAY[*]`, Ed.3) stay out | `F06_11_DIFFEQ.ld.json` |
| 8a | **Jumps, labels and `<RETURN>`** are not in format v2; the file uses dispatch flags instead | `F04_STACK_INT.ld.json` |
| 8b | **TYPE / STRUCT** are not in format v2; the structure is ten REAL inputs instead | `F06_09_ANALOG_MONITOR.ld.json` (`L : ANALOG_LIMITS`, F.6.8) |
| 8c | **`VAR RETAIN`** is not in format v2; LEVEL_CTR is an ordinary variable | `F07_GRAVEL.ld.json` |
| 8d | **SFC** is not in format v2; the steps are drawn as BOOLs in ladder | `F05_MIX_2_BRIX.ld.json`, `F07_GRAVEL.ld.json`, `F08_AGV.ld.json` |

## Run it (live view, Phase 5)

1. Open the IDE (`web-ide/index.html`), choose **Target: Simulator**, and open the Ladder tab.
2. **Open… → This computer** and pick a file from this folder.
3. Press **Run** in the Ladder tab. The ST Editor gets the diagram's ST. If it held other ST, choose
   **Replace ST and run**.
4. The diagram is now live and read-only (**LIVE · read-only**): green wires carry power, green
   contacts conduct, green coils are energised, and box pins show `name=value`.
5. Located inputs (`%IX…`) are switched in the side panel's **I/O** tab: a click toggles an input,
   Shift + press works as a push button (on while held). Other inputs (such as F04's `IN` and `N`)
   are set in the **Watch** tab: double-click the value.
6. Press **Stop** to edit again. To see more of the diagram, fold away the properties, the console /
   problems and the side panels (▾ / ▸, » / «).

**F04 STACK_INT** (stack of depth `N` = 4):

| Do | You see |
|---|---|
| Start | `NI = 128` (its initial value), `PTR = -1` |
| R1 on and off | Rung 4 runs once: `NI = LIMIT(1, N, 128) = 4`, `PTR = -1`, EMPTY on |
| `IN` = 10, PUSH on and off | Rung 8 adds 1: `PTR = 0`, `STK[0] = 10`, `OUT = 10`, EMPTY off |
| Push 20, 30, 40 the same way | `PTR = 3`, `STK[0..3] = 10, 20, 30, 40` |
| Push 50 | `PTR = 4 = NI`: OFLO on, `OUT = 0`, 50 is not stored |
| POP on and off, five times | `OUT` = 40, 30, 20, 10, then 0 with EMPTY on and `PTR = -1` |

PUSH and POP are rising-edge contacts, so their rungs are powered for one scan only; the live view
reads values 4 times a second and usually does not show that scan. The values that rung writes
(`PTR`, `OUT`, `STK[…]`) stay and are shown.

**F03 FWD_REV_MON:** switch AUTO and AUTO_FWD on. The AUTO_FWD contact turns green, the FWD_MON box
shows `AUTO=TRUE` and `CMD = TRUE`, and the *Forward command* rung drives FWD_CMD. Then follow
the F03 checks below (AUTO_REV, ACK, the 5 s alarm).

**F07 GRAVEL:** follow the F07 checks below; the step BOOLs and timers show which part of the
sequence is active.

## Quick manual checks

The scan period should match `CYCLE` (100 ms) for the F.6 examples.

- **F03:** AUTO + AUTO_FWD → FWD_CMD. Add AUTO_REV → both commands off, FWD_REV_ALRM and KLAXON
  latched. Both off + ACK → clear. AUTO_FWD with no FWD_FDBK for 5 s → FWD_ALRM and KLAXON.
- **F02:** AUTO_MODE + AUTO_CMD → CMD. Without FDBK, ALRM comes on after 5 s. ACK does not clear ALRM
  while CMD is on, but does once CMD is off.
- **F05:**
  1. WC is BCD in `%IW2`. Set S0 and WC = 16#0010, then press ST: VA and MT come on.
  2. WC ≥ 16#0110 → VB. WC ≥ 16#0160 → VC.
  3. d on / off / on → MT off.
  4. WC ≤ 16#0010 with d off → MR. After t1 (5 s) → MP1.
  5. S1 → MP0 and MR off. S0 → DONE.
- **F06_01:** RUN off: XOUT = XIN. Then XIN = 0 with RUN on: XOUT decays (90.9 after one scan).
- **F07:**
  1. ON_PB → CONTROL_LAMP.
  2. SETPOINT `%IB2` = 16#03, hold FILL_PB → SILO_VALVE until BIN_LEVEL = 3.
  3. TRUCK_ON_RAMP + LOAD_PB → conveyor run-in 3 s, then BIN_VALVE.
  4. BIN_EMPTY_LS → run-out 5 s → START.
  5. SILO_EMPTY_LS → SIREN; SIREN_ACK silences it.
- **F08:**
  1. LEFT_LS on, then SINGLE_PB → FWD_MOTOR.
  2. RIGHT_LS → REV_MOTOR. LEFT_LS → stop; no repeat while the button is held.
  3. DOUBLE_PB gives two cycles.
