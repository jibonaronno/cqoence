# TEST03: the 100 basic tests as ladder files

**Generated, do not edit.** These files are written by `tools/ladder-basic-export.js` (run
`node tools/ladder-basic-export.js` from `jsengine/st-engine/`) from the 100 tests in
`test/ld-basic.test.js` (planB-Phase 6, step 6b). The test file is the reference: it builds each
program in memory and checks it. These files are copies, so they can be opened, run and studied in
the IDE; a change made to one of them is not tested and is lost at the next export. To change a test,
change `test/ld-basic.test.js`, then run the script again.

- 92 files run in the simulator; 20 files in `refused/` are invalid on purpose: opening them shows the
  error the test expects. Some tests use more than one program (`_1`, `_2`, …).
- Variables without an address are set and read in the **Watch** tab (double-click a value); `%IX`
  inputs in the **I/O** tab. Each step is one 100 ms scan unless a time is given.

## A: Contacts and coils (12 tests)

| File | Test | Do → expect |
|---|---|---|
| `A01_NO_CONTACT_PASSES_POWER.ld.json` | A01 NO contact passes power when its variable is TRUE | 1. set A = TRUE → Y = TRUE |
| `A02_NO_CONTACT_BLOCKS_POWER.ld.json` | A02 NO contact blocks power when its variable is FALSE | 1. set A = TRUE → Y = TRUE<br>2. set A = FALSE → Y = FALSE |
| `A03_NC_CONTACT_PASSES_POWER.ld.json` | A03 NC contact passes power when its variable is FALSE | 1. set A = FALSE → Y = TRUE |
| `A04_NC_CONTACT_BLOCKS_POWER.ld.json` | A04 NC contact blocks power when its variable is TRUE | 1. set A = TRUE → Y = FALSE |
| `A05_P_CONTACT_PASSES_POWER.ld.json` | A05 P contact passes power for exactly one scan on a rising edge | 1. set A = FALSE → Y = FALSE<br>2. set A = TRUE → Y = TRUE<br>3. no change → Y = FALSE<br>4. no change → Y = FALSE |
| `A06_P_CONTACT_HOLDING_OR.ld.json` | A06 P contact: holding or releasing gives no pulse, a new press does | 1. set A = TRUE → Y = TRUE<br>2. no change, run 500 ms → Y = FALSE<br>3. set A = FALSE → Y = FALSE<br>4. set A = TRUE → Y = TRUE |
| `A07_N_CONTACT_PASSES_POWER.ld.json` | A07 N contact passes power for one scan on a falling edge | 1. set A = TRUE → Y = FALSE<br>2. set A = FALSE → Y = TRUE<br>3. no change → Y = FALSE |
| `A08_NORMAL_COIL_FOLLOWS_THE.ld.json` | A08 normal coil follows the rung power both ways | 1. set A = TRUE → Y = TRUE<br>2. set A = FALSE → Y = FALSE<br>3. set A = TRUE → Y = TRUE |
| `A09_NEGATED_COIL_IS_THE.ld.json` | A09 negated coil is the inverse of the rung power | 1. set A = TRUE → Y = FALSE<br>2. set A = FALSE → Y = TRUE |
| `A10_SET_COIL_LATCHES_TRUE.ld.json` | A10 set coil latches TRUE and keeps it without power | 1. set A = FALSE → Y = FALSE<br>2. set A = TRUE → Y = TRUE<br>3. set A = FALSE, run 500 ms → Y = TRUE |
| `A11_RESET_COIL_CLEARS_AND.ld.json` | A11 reset coil clears and keeps it cleared | 1. set S = TRUE → Y = TRUE<br>2. set S = FALSE, R = TRUE → Y = FALSE<br>3. set R = FALSE, run 300 ms → Y = FALSE |
| `A12_SET_AND_RESET_IN_1.ld.json` | A12 set and reset in the same scan: the later rung wins | 1. set A = TRUE → Y = FALSE |
| `A12_SET_AND_RESET_IN_2.ld.json` | A12 set and reset in the same scan: the later rung wins | 1. set A = TRUE → Y = TRUE |

## B: Series / parallel (10 tests)

| File | Test | Do → expect |
|---|---|---|
| `B01_SERIES_OF_THREE_CONTACTS.ld.json` | B01 series of three contacts is AND | every combination of A, B, C: Y = A AND B AND C |
| `B02_PARALLEL_OF_THREE_BRANCHES.ld.json` | B02 parallel of three branches is OR | every combination of A, B, C: Y = A OR B OR C |
| `B03_SERIES_INSIDE_PARALLEL_A.ld.json` | B03 series inside parallel: (A AND B) OR C | every combination of A, B, C: Y = (A AND B) OR C |
| `B04_PARALLEL_INSIDE_SERIES_A.ld.json` | B04 parallel inside series: A AND (B OR NOT C) | every combination of A, B, C: Y = A AND (B OR NOT C) |
| `B05_THREE_LEVELS_DEEP_A.ld.json` | B05 three levels deep: A AND ((B AND NOT C) OR (D AND (E OR NOT A))) | every combination of A, B, C, D, E: Y = A AND ((B AND NOT C) OR (D AND (E OR NOT A))) |
| `B06_A_RUNG_WITHOUT_LOGIC.ld.json` | B06 a rung without logic is always powered | 1. no change → Y = TRUE, N = 7 |
| `B07_ONE_RUNG_SEVERAL_OUTPUTS.ld.json` | B07 one rung, several outputs: all get the same power | 1. set A = TRUE → Y1 = TRUE, Y2 = FALSE, Y3 = TRUE<br>2. set A = FALSE → Y1 = FALSE, Y2 = TRUE, Y3 = TRUE |
| `B08_A_LATER_RUNG_SEES.ld.json` | B08 a later rung sees what an earlier rung wrote in the same scan | 1. set A = TRUE → M = TRUE, Y = TRUE |
| `B09_AN_EARLIER_RUNG_SEES.ld.json` | B09 an earlier rung sees a later rung's value one scan late | 1. set A = TRUE → M = TRUE, Y = FALSE<br>2. no change → Y = TRUE |
| `B10_SEAL_IN_AN_OUTPUT.ld.json` | B10 seal-in: an output's own contact in parallel keeps it on | 1. set S = TRUE → Y = TRUE<br>2. set S = FALSE, run 300 ms → Y = TRUE<br>3. set X = TRUE → Y = FALSE<br>4. set X = FALSE → Y = FALSE |

## C: Compare (8 tests)

| File | Test | Do → expect |
|---|---|---|
| `C01_GT_ON_INT_1.ld.json` | C01 GT on INT | 1. no change → Y = TRUE |
| `C01_GT_ON_INT_2.ld.json` | C01 GT on INT | 1. no change → Y = FALSE |
| `C01_GT_ON_INT_3.ld.json` | C01 GT on INT | 1. no change → Y = FALSE |
| `C02_GE_ON_INT_1.ld.json` | C02 GE on INT | 1. no change → Y = TRUE |
| `C02_GE_ON_INT_2.ld.json` | C02 GE on INT | 1. no change → Y = TRUE |
| `C02_GE_ON_INT_3.ld.json` | C02 GE on INT | 1. no change → Y = FALSE |
| `C03_EQ_ON_INT_1.ld.json` | C03 EQ on INT | 1. no change → Y = TRUE |
| `C03_EQ_ON_INT_2.ld.json` | C03 EQ on INT | 1. no change → Y = FALSE |
| `C03_EQ_ON_INT_3.ld.json` | C03 EQ on INT | 1. no change → Y = TRUE |
| `C04_NE_ON_INT_1.ld.json` | C04 NE on INT | 1. no change → Y = TRUE |
| `C04_NE_ON_INT_2.ld.json` | C04 NE on INT | 1. no change → Y = FALSE |
| `C05_LT_ON_INT_1.ld.json` | C05 LT on INT | 1. no change → Y = TRUE |
| `C05_LT_ON_INT_2.ld.json` | C05 LT on INT | 1. no change → Y = FALSE |
| `C05_LT_ON_INT_3.ld.json` | C05 LT on INT | 1. no change → Y = FALSE |
| `C06_LE_ON_INT_1.ld.json` | C06 LE on INT | 1. no change → Y = TRUE |
| `C06_LE_ON_INT_2.ld.json` | C06 LE on INT | 1. no change → Y = TRUE |
| `C06_LE_ON_INT_3.ld.json` | C06 LE on INT | 1. no change → Y = FALSE |
| `C07_COMPARE_ON_REAL_WITH.ld.json` | C07 compare on REAL, with a literal | 1. set X = 2.5 → Y = FALSE<br>2. set X = 2.51 → Y = TRUE |
| `C08_COMPARE_ON_TIME_A.ld.json` | C08 compare on TIME, a block output against a literal | 1. set A = TRUE, run 500 ms → Y = FALSE<br>2. no change, run 600 ms → Y = TRUE |

## D: Outputs (8 tests)

| File | Test | Do → expect |
|---|---|---|
| `D01_MOVE_COPIES_A_LITERAL.ld.json` | D01 move copies a literal when the rung is powered | 1. set A = FALSE → N = 0<br>2. set A = TRUE → N = 42 |
| `D02_MOVE_DOES_NOTHING_WITHOUT.ld.json` | D02 move does nothing without power: the target keeps its value | 1. set A = TRUE, S = 5 → N = 5<br>2. set A = FALSE, S = 9 → N = 5 |
| `D03_MOVE_COPIES_A_VARIABLE.ld.json` | D03 move copies a variable to a variable of another type that fits | 1. no change → N = 7 |
| `D04_FUNCTION_OUTPUT_N_MAX.ld.json` | D04 function output: N := MAX(A, B, C) when powered | 1. set E = FALSE → N = 0<br>2. set E = TRUE → N = 9 |
| `D05_FUNCTION_OUTPUT_IS_NOT.ld.json` | D05 function output is not evaluated without power | 1. set E = TRUE, run 300 ms → N = 3<br>2. set E = FALSE, run 300 ms → N = 3 |
| `D06_EXECUTE_BOX_RUNS_ITS.ld.json` | D06 execute box runs its ST statements while powered | 1. set E = TRUE, run 300 ms → N = 3, M = 6 |
| `D07_EXECUTE_BOX_DOES_NOT.ld.json` | D07 execute box does not run without power | 1. set E = FALSE, run 500 ms → N = 0 |
| `D08_ST_CONDITION_BOX_PASSES.ld.json` | D08 ST condition box passes power when its expression is TRUE | 1. set A = TRUE, N = 5 → Y = TRUE<br>2. set N = 12 → Y = FALSE<br>3. set N = 4, A = FALSE → Y = FALSE |

## E: Standard blocks (20 tests)

| File | Test | Do → expect |
|---|---|---|
| `E01_TON_Q_AFTER_PT.ld.json` | E01 TON: Q after PT of continuous IN | 1. set A = TRUE, run 900 ms → Y = FALSE<br>2. no change, run 200 ms → Y = TRUE, T1.ET = 1000 |
| `E02_TON_IN_FALSE_RESETS.ld.json` | E02 TON: IN FALSE resets Q and ET; a short pulse never sets Q | 1. set A = TRUE, run 1200 ms → Y = TRUE<br>2. set A = FALSE → Y = FALSE, T1.ET = 0<br>3. set A = TRUE, run 500 ms → Y = FALSE<br>4. set A = FALSE, run 1000 ms → Y = FALSE |
| `E03_TOF_Q_FOLLOWS_IN.ld.json` | E03 TOF: Q follows IN on at once | 1. set A = FALSE → Y = FALSE<br>2. set A = TRUE → Y = TRUE |
| `E04_TOF_Q_STAYS_ON.ld.json` | E04 TOF: Q stays on for PT after IN goes off | 1. set A = TRUE → Y = TRUE<br>2. set A = FALSE, run 900 ms → Y = TRUE<br>3. no change, run 200 ms → Y = FALSE |
| `E05_TP_A_RISING_EDGE.ld.json` | E05 TP: a rising edge gives a pulse of exactly PT, even if IN drops | 1. set A = TRUE → Y = TRUE<br>2. set A = FALSE, run 800 ms → Y = TRUE<br>3. no change, run 200 ms → Y = FALSE |
| `E06_TP_A_NEW_EDGE.ld.json` | E06 TP: a new edge during the pulse does not extend it | 1. set A = TRUE, run 500 ms → Y = TRUE<br>2. set A = FALSE → Y = TRUE<br>3. set A = TRUE, run 300 ms → Y = TRUE<br>4. no change, run 200 ms → Y = FALSE |
| `E07_R_TRIG_Q_FOR.ld.json` | E07 R_TRIG: Q for one scan on CLK rising | 1. set A = TRUE → Y = TRUE<br>2. no change → Y = FALSE |
| `E08_R_TRIG_NO_Q.ld.json` | E08 R_TRIG: no Q on CLK falling or steady | 1. set A = TRUE → Y = TRUE<br>2. no change, run 300 ms → Y = FALSE<br>3. set A = FALSE → Y = FALSE |
| `E09_F_TRIG_Q_FOR.ld.json` | E09 F_TRIG: Q for one scan on CLK falling | 1. set A = TRUE → Y = FALSE<br>2. set A = FALSE → Y = TRUE<br>3. no change → Y = FALSE |
| `E10_F_TRIG_NO_Q.ld.json` | E10 F_TRIG: no Q on CLK rising | 1. set A = FALSE → Y = FALSE<br>2. set A = TRUE → Y = FALSE<br>3. no change → Y = FALSE |
| `E11_CTU_COUNTS_RISING_EDGES.ld.json` | E11 CTU: counts rising edges only; Q at PV | 1. set A = TRUE, run 300 ms → N = 1, Y = FALSE<br>2. set A = FALSE → N = 1<br>3. set A = TRUE → N = 2<br>4. set A = FALSE<br>5. set A = TRUE → N = 3, Y = TRUE |
| `E12_CTU_R_CLEARS_CV.ld.json` | E12 CTU: R clears CV and Q | 1. set A = TRUE<br>2. set A = FALSE<br>3. set A = TRUE<br>4. set A = FALSE<br>5. set A = TRUE → N = 3, Y = TRUE<br>6. set R = TRUE → N = 0, Y = FALSE |
| `E13_CTD_LD_LOADS_PV.ld.json` | E13 CTD: LD loads PV into CV | 1. set L = TRUE → N = 2, Y = FALSE<br>2. set L = FALSE → N = 2 |
| `E14_CTD_COUNTS_DOWN_ON.ld.json` | E14 CTD: counts down on rising edges; Q at 0 | 1. set L = TRUE<br>2. set L = FALSE<br>3. set A = TRUE → N = 1, Y = FALSE<br>4. set A = FALSE<br>5. set A = TRUE → N = 0, Y = TRUE |
| `E15_CTUD_UP_AND_DOWN.ld.json` | E15 CTUD: up and down edges; QU at PV | 1. set U = TRUE → N = 1<br>2. set U = FALSE<br>3. set U = TRUE → N = 2, QU = TRUE, QD = FALSE<br>4. set U = FALSE, D = TRUE → N = 1, QU = FALSE |
| `E16_CTUD_QD_AT_0.ld.json` | E16 CTUD: QD at 0, R clears | 1. no change → N = 0, QD = TRUE<br>2. set U = TRUE → N = 1, QD = FALSE<br>3. set R = TRUE, U = FALSE → N = 0, QD = TRUE |
| `E17_SR_SET_LATCHES_RESET.ld.json` | E17 SR: set latches, reset clears | 1. set S = TRUE → Y = TRUE<br>2. set S = FALSE, run 300 ms → Y = TRUE<br>3. set R = TRUE → Y = FALSE<br>4. set R = FALSE → Y = FALSE |
| `E18_SR_SET_WINS_WHEN.ld.json` | E18 SR: set wins when both are TRUE | 1. set S = TRUE, R = TRUE → Y = TRUE |
| `E19_RS_SET_LATCHES_RESET.ld.json` | E19 RS: set latches, reset clears | 1. set S = TRUE → Y = TRUE<br>2. set S = FALSE, run 300 ms → Y = TRUE<br>3. set R = TRUE → Y = FALSE |
| `E20_RS_RESET_WINS_WHEN.ld.json` | E20 RS: reset wins when both are TRUE | 1. set S = TRUE → Y = TRUE<br>2. set S = TRUE, R = TRUE → Y = FALSE |

## F: Function boxes (12 tests)

| File | Test | Do → expect |
|---|---|---|
| `F01_ADD_BOX_RESULT_INTO.ld.json` | F01 ADD box: result into its out variable while EN is TRUE | 1. set E = FALSE → N = 0, Y = FALSE<br>2. set E = TRUE → N = 5, Y = TRUE |
| `F02_EN_FALSE_THE_BOX.ld.json` | F02 EN FALSE: the box does not run, out keeps its value, ENO is FALSE | 1. set E = FALSE → N = 9, Y = FALSE<br>2. set E = TRUE → N = 3, Y = TRUE |
| `F03_A_BOX_S_RESULT.ld.json` | F03 a box's result into one of its own inputs: N := N + 1 each scan | 1. set E = TRUE, run 500 ms → N = 5 |
| `F04_WIRES_CHAIN_BOXES_A.ld.json` | F04 @ wires chain boxes: (A + B) * C | 1. no change → N = 20, Y = TRUE |
| `F05_EXTENSIBLE_BOX_ADD_WITH.ld.json` | F05 extensible box: ADD with four inputs | 1. no change → N = 10 |
| `F06_SEL_G_CHOOSES_IN0.ld.json` | F06 SEL: G chooses IN0 or IN1 | 1. set G = FALSE → N = 10<br>2. set G = TRUE → N = 20 |
| `F07_LIMIT_KEEPS_IN_BETWEEN.ld.json` | F07 LIMIT keeps IN between MN and MX | 1. set X = -5 → N = 0<br>2. set X = 50 → N = 50<br>3. set X = 500 → N = 100 |
| `F08_MUX_PICKS_INPUT_K.ld.json` | F08 MUX picks input K | 1. set K = 0 → N = 5<br>2. set K = 2 → N = 7 |
| `F09_CONVERSION_BOX_INT_TO.ld.json` | F09 conversion box INT_TO_REAL, then DIV on REAL | 1. no change → R = 3.5 |
| `F10_SHL_ON_A_WORD.ld.json` | F10 SHL on a WORD | 1. no change → N = 8 |
| `F11_A_FUNCTION_WRITTEN_IN.ld.json` | F11 a FUNCTION written in ST, called as a box | 1. no change → N = 8 |
| `F12_A_FUNCTION_DRAWN_IN.ld.json` | F12 a FUNCTION drawn in ladder, called as a box | 1. set A = TRUE, B = FALSE → Y = FALSE<br>2. set B = TRUE → Y = TRUE |

## G: Variables and data (10 tests)

| File | Test | Do → expect |
|---|---|---|
| `G01_A_BLOCK_OUTPUT_READ.ld.json` | G01 a block output read as a contact elsewhere: T1.Q | 1. set A = TRUE, run 200 ms → Y = FALSE<br>2. no change, run 200 ms → Y = TRUE |
| `G02_ARRAY_ELEMENT_WITH_A.ld.json` | G02 array element with a literal subscript, written by move | 1. no change → V[2] = 5, V[1] = 0 |
| `G03_ARRAY_ELEMENT_WITH_A.ld.json` | G03 array element with a variable subscript, read by compare | 1. set I = 0 → Y = FALSE<br>2. set I = 1 → Y = TRUE |
| `G04_A_VARIABLE_SUBSCRIPT_OUT.ld.json` | G04 a variable subscript out of range stops the PLC | Run, then set I = 5 (Watch tab): the PLC stops with "Array index 5 out of bounds [0..2]". |
| `G05_BOOL_INITIAL_VALUES_0.ld.json` | G05 BOOL initial values 0 and 1 | 1. no change → Y = TRUE |
| `G06_INT_REAL_TIME_AND.ld.json` | G06 INT, REAL, TIME and STRING initial values | 1. no change → N = -12, R = 2.5, D = 90000, S = 'ok' |
| `G07_LOCATED_BOOL_INPUT_AND.ld.json` | G07 located BOOL input and output | 1. set IN0 = TRUE → OUT0 = TRUE<br>2. set IN0 = FALSE → OUT0 = FALSE |
| `G08_LOCATED_ANALOG_INPUT_WORD.ld.json` | G08 located analog input word read by a compare | 1. set AI = 1000 → Y = FALSE<br>2. set AI = 3000 → Y = TRUE |
| `G09_VAR_GLOBAL_IS_USABLE.ld.json` | G09 VAR_GLOBAL is usable from a rung | 1. set A = TRUE → G = TRUE<br>2. set A = FALSE → G = FALSE |
| `G10_A_BLOCK_OUTPUT_COPIED.ld.json` | G10 a block output copied to a variable (outs) | 1. set A = TRUE, run 1000 ms → E = 900 |

## H: Refusals (files the IDE must refuse to open) (20 tests)

| File | Test | Do → expect |
|---|---|---|
| `refused/H01_UNDECLARED_VARIABLE.ld.json` | H01 undeclared variable | refused when opened: error at a path matching `logic.var$`, message matching `undeclared` |
| `refused/H02_A_CONTACT_ON_AN.ld.json` | H02 a contact on an INT | refused when opened: error at a path matching `logic.var$`, message matching `needs BOOL` |
| `refused/H03_DUPLICATE_IDS.ld.json` | H03 duplicate ids | refused when opened: error at a path matching `id$`, message matching `duplicate id` |
| `refused/H04_A_VARIABLE_DECLARED_TWICE.ld.json` | H04 a variable declared twice | refused when opened: error at a path matching `variables[1]`, message matching `already used` |
| `refused/H05_A_USER_NAME_STARTING.ld.json` | H05 a user name starting with LD_ | refused when opened: error at a path matching `variables[0].name`, message matching `LD_` |
| `refused/H06_A_KEYWORD_AS_A.ld.json` | H06 a keyword as a name | refused when opened: error at a path matching `variables[0].name` |
| `refused/H07_AN_UNKNOWN_TYPE.ld.json` | H07 an unknown type | refused when opened: error at a path matching `variables[0].type`, message matching `unknown type` |
| `refused/H08_AN_ADDRESS_THAT_CANNOT.ld.json` | H08 an address that cannot hold the type | refused when opened: error at a path matching `address`, message matching `cannot hold` |
| `refused/H09_AN_ADDRESS_ON_A.ld.json` | H09 an address on a block instance | refused when opened: error at a path matching `variables[0].address`, message matching `block instance` |
| `refused/H10_A_BAD_INITIAL_VALUE.ld.json` | H10 a bad initial value | refused when opened: error at a path matching `variables[0].init` |
| `refused/H11_A_BOOL_INITIAL_VALUE.ld.json` | H11 a BOOL initial value other than 0 / 1 / TRUE / FALSE | refused when opened: error at a path matching `variables[0].init` |
| `refused/H12_WRITING_A_BLOCK_S.ld.json` | H12 writing a block's output from a coil (IEC Table 32: outputs are read only) | refused when opened: error at a path matching `rungs[1].outputs[0]` |
| `refused/H13_ONE_BLOCK_INSTANCE_PLACED.ld.json` | H13 one block instance placed twice | refused when opened: error at a path matching `instance`, message matching `already placed` |
| `refused/H14_A_BLOCK_INSTANCE_OF.ld.json` | H14 a block instance of another type | refused when opened: error at a path matching `instance`, message matching `TOF` |
| `refused/H15_AN_UNKNOWN_BLOCK.ld.json` | H15 an unknown block | refused when opened: error at a path matching `block$`, message matching `unknown block` |
| `refused/H16_AN_UNKNOWN_FUNCTION.ld.json` | H16 an unknown function | refused when opened: error at a path matching `call$`, message matching `unknown function` |
| `refused/H17_AN_WIRE_TO_A.ld.json` | H17 an @ wire to a box later in the rung | refused when opened: error at a path matching `args.IN1$`, message matching `earlier` |
| `refused/H18_STATEMENTS_IN_AN_ST.ld.json` | H18 statements in an ST condition box | refused when opened: error at a path matching `expr$`, message matching `one condition` |
| `refused/H19_AN_EDGE_CONTACT_INSIDE.ld.json` | H19 an edge contact inside a FUNCTION (no memory) | refused when opened: error at a path matching `pous[0].rungs[0].logic.contact$`, message matching `edge contacts` |
| `refused/H20_A_COMPARE_OF_INT.ld.json` | H20 a compare of INT with TIME | refused when opened: error at a path matching `logic`, message matching `cannot compare` |

