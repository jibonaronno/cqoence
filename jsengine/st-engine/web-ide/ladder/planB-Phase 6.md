# Plan B, Phase 6: hardening and docs, then freeze format v2 and move to v1.1

Status: **answered, "proceed" (2026-10-28).** **Phase 6 done** (6a–6f, 2026-10-28).
Replaces `planB.md` items 25–26. Left out on purpose (user, 2026-10-28): the two open live view
limits (one-scan pulses, array elements above 99) and FUNCTION_BLOCK bodies drawn in ladder.

## Where we are

- 166 Node tests. TEST01 (IEC 61131-3 Annex F, 20 files) opens, compiles and behaves as the
  standard's code says.
- Thin spots found while planning (files of `test/ld-*.test.js` naming them): `F_TRIG`, `CTD`,
  `CTUD`, `SR` in one file each; `negated` coils, `move` and `func` outputs in one file each. Most
  are checked for "compiles", few for behaviour.
- There is no `ladder/README.md` for developers; the knowledge is spread over plans and summaries.
- `FORMAT-v2.md` says "draft until the IEC example programs have been tested" (they have, TEST01).

## CODESYS examples: what is possible

- CODESYS examples are on CODESYS Forge (`forge.codesys.com`), mostly under the Unlicense.
- **This session cannot reach them:** `forge.codesys.com`, `store.codesys.com` and
  `content.helpme-codesys.com` are refused by the session's network policy.
- Even when reachable, the examples are CODESYS project archives (`.project`,
  `.projectarchive`): binary files that need the CODESYS IDE to open. Their ladder networks cannot be
  read as text. The readable route is PLCopen XML: in CODESYS, *Project → Export PLCopenXML*.
- So, proposed (question 1): **TEST02 = 12 basic examples written here**, on the classic topics
  that CODESYS tutorials and most PLC courses use, with no CODESYS code copied. Each file says it is
  an original example on a common topic.

## Steps

| Step | Content | Checked by |
|---|---|---|
| **6a** | **TEST02:** 12 basic examples as `.ld.json` files in `tests/TEST02/`, a README with what each shows and how to run it, a builder `tools/ladder-test02.js` (like TEST01's) | Node: every file opens, round-trips, compiles, and **behaves** (VM scans with expected outputs over time) |
| **6b** | **Element coverage:** a behaviour test for every contact kind, coil kind, output kind, compare operator, every standard block (TON, TOF, TP, R_TRIG, F_TRIG, CTU, CTD, CTUD, SR, RS), function boxes with EN / ENO, nested series / parallel 3 levels deep, blocks inside parallels; validator refusals for each rule in FORMAT-v2 §7 | Node |
| **6c** | **Two independent answers must agree:** random rung trees (contacts, branches, compares; fixed seed) run in the VM, and the live view's own power evaluation (`ld-live.evaluate`) on the same values must give the same coil results; layout must place every element without overlap | Node (property tests, 500 random rungs) |
| **6d** | **`ladder/README.md`** for developers: the file map, the data flow (file → schema → validate → codegen → ST → engine; layout → render → editor; stsync, live, help), and **how to extend each part**: a new logic or output node kind, a standard block or function, a palette entry, a property field, a description in `ld-help.js`, a format change after the freeze, adding tests and examples | review |
| **6e** | **Freeze format v2:** `FORMAT-v2.md` status *frozen*; the rule for later changes (anything that makes a v2 file invalid or changes its meaning needs version 3); golden tests that pin the generated ST of the examples, TEST01 and TEST02 | Node |
| **6f** | **v1.1:** see question 4; the session summary | n/a |

## TEST02: the 12 examples (proposed)

| # | File | Shows |
|---|---|---|
| 1 | `B01_START_STOP` | Motor start / stop with seal-in and overload trip (NO, NC, parallel) |
| 2 | `B02_FWD_REV_INTERLOCK` | Forward / reverse with electrical interlock and stop |
| 3 | `B03_STAR_DELTA` | Star-delta starter: star, timed change-over (TON), delta, interlock |
| 4 | `B04_TOGGLE` | One push button toggles a lamp (R_TRIG / P contact, set / reset coils) |
| 5 | `B05_FLASHER` | Flashing lamp from two TONs, enable input |
| 6 | `B06_STAIRWAY_LIGHT` | Stairway light, off after a delay (TOF), re-trigger |
| 7 | `B07_TRAFFIC_LIGHT` | Traffic light sequence (red, red-amber, green, amber) with TONs |
| 8 | `B08_PARTS_COUNTER` | Parts counter with batch done and reset (CTU), up / down car park (CTUD) |
| 9 | `B09_TANK_LEVEL` | Tank fill / drain with hysteresis (compare boxes, SR latch), high alarm |
| 10 | `B10_PUMP_ALTERNATION` | Duty / standby pump alternation on each start (F_TRIG, RS) |
| 11 | `B11_ALARM_ACK` | Alarm: flash until acknowledged, steady while active, clear when gone |
| 12 | `B12_ANALOG_SCALING` | 0–27648 raw input scaled to 0–100.0 % (function boxes INT_TO_REAL, MUL, DIV, LIMIT), low / high limit alarms |

All use located I/O (`%IX…`, `%QX…`, `%IW…`) from the default I/O profile, so they can be run in the
simulator with the I/O panel and the live view.

## Questions

1. **Examples:** (a) the 12 above, written here (proposed); (b) you export some CODESYS Forge
   examples as PLCopen XML and add them to the repo, and I convert them by hand; (c) both. For (b)
   the session also needs `forge.codesys.com` allowed in the network settings if I am to look at
   them myself.
2. **The list:** keep the 12, or change / add topics?
3. **Freeze:** freeze v2 as it is after 6a–6e pass? Things not in v2 today (jumps and labels,
   TYPE / STRUCT, `VAR RETAIN`, SFC, arrays of FB instances, FUNCTION_BLOCK bodies in ladder) would
   then need version 3.
4. **v1.1:** what should "move the project to v1.1" change? (a) version numbers only:
   `package.json` 1.1.0, the IDE shows "v1.1", a `CHANGELOG.md` entry (proposed); (b) also a git tag
   `v1.1` on this branch; (c) also a new branch for the hardware integration work. Tags and new
   branches need your explicit go.
5. **Property tests (6c):** include them (proposed), or skip?

## Answers (user, 2026-10-28)

1. **(a)** The 12 TEST02 examples are written here (the CODESYS hosts stayed unreachable).
2. **Keep the 12, and add 100 basic tests:** 100 small behaviour tests, one ladder each, on top of
   the 12 examples. They take the place of 6b's element coverage (each element and block kind gets
   several).
3. **No freeze:** format v2 stays a draft; 6e only adds the golden tests that pin the generated ST.
4. **(a)** v1.1 = version numbers only: `package.json` 1.1.0, "v1.1" in the IDE, a `CHANGELOG.md`.
5. **Yes**, random rung tests, as the third step.

Order: **6a** TEST02 (12 examples) → **6b** 100 basic tests → **6c** random rung tests → **6d**
`ladder/README.md` → **6e** golden ST tests (no freeze) → **6f** v1.1 and the session summary.

## Step 6a: done

- `tests/TEST02/`: the 12 examples and a README (what each shows, inputs and outputs, what to expect,
  how to run it). Builder: `tools/ladder-test02.js`.
- `test/ld-test02.test.js`: every file opens, round-trips, compiles, and behaves as the README says
  (VM scans of 100 ms; 12 behaviour tests).
- **Changed from the plan:** B09 and B12 use the board's 12-bit analog range 0..4095 (the simulator's
  `%IW2` slider and the ESP32-S3 ADC), not 0..1000 and 0..27648. B04 toggles with a P contact and an
  XOR drawn as two branches (no set / reset coils; B11 has those).
- Browser: each file opened in the IDE, ran in the simulator with the live view, every element
  selected (property panel and "What it does"): no page errors.

## Step 6b: done

- `test/ld-basic.test.js`: **100 tests**, one small program each, built in the test from a short
  spec, run in the engine with 100 ms scans (or refused by the load checks):

| Group | Tests | Covers |
|---|---|---|
| A contacts and coils | 12 | NO, NC, P, N; normal, negated, set, reset coils; set / reset order |
| B series / parallel | 10 | AND / OR truth tables, nesting 3 levels (all 32 input combinations), rungs without logic, several outputs, rung order within a scan, seal-in |
| C compare | 8 | GT, GE, EQ, NE, LT, LE on INT; REAL; TIME (`T1.ET`) |
| D outputs | 8 | move, function output, execute, ST condition, each with and without power |
| E standard blocks | 20 | TON, TOF, TP, R_TRIG, F_TRIG, CTU, CTD, CTUD, SR, RS: two behaviours each |
| F function boxes | 12 | EN / ENO, out kept when EN is FALSE, result into its own input, `@` chains, extensible ADD, SEL, LIMIT, MUX, conversion, SHL, ST and LD FUNCTIONs |
| G variables and data | 10 | `T1.Q`, array elements (literal and variable subscripts, out of range stops), initial values, located I/O and analog words, VAR_GLOBAL, block outputs copied |
| H refusals | 20 | undeclared, wrong type, duplicate ids and names, `LD_` names, keywords, unknown type, address checks, bad initial values, writing a block output, an instance placed twice or of another type, unknown block / function, `@` wire to a later box, statements in an ST condition, edge contact in a FUNCTION, INT compared with TIME |

- **The tests can fail:** with a planted bug (NC contacts generated as NO) 6 of them fail; with
  another (rungs without logic unpowered) 1 fails. The code was restored.
- No product bug found; one test pattern was corrected (a duplicate variable is reported at
  `variables[1]`, not `variables[1].name`).
- **As files (user request):** `node tools/ladder-basic-export.js` writes the programs of the 100
  tests to `tests/TEST03/` (92 runnable files, 20 refused files in `TEST03/refused/`; some tests use
  several programs) with a generated README listing what to do and expect for each. The test file
  stays the reference: the script runs it with `LD_BASIC_EXPORT` set and copies exactly the programs
  the tests ran; the files are copies and edits to them are not tested.

## Step 6c: done

- `test/ld-random.test.js`: 500 random rungs (252 programs of 1–3 rungs, fixed seed 20261028),
  each run with 6 random input combinations (1512 runs). Pieces: NO / NC contacts on six BOOLs,
  compare boxes (all six operators, INT variables and literals), series of 2–4 and parallel of 2–3,
  nested up to 3 levels (91 rungs reach 3 levels), rungs without logic, normal and negated coils.
- Three answers must agree on every coil: the engine running the generated ST, the live view's own
  power (`ld-live.evaluate`), and a direct evaluation of the tree in the test. The layout must place
  every element of a rung without overlap, and every wire must carry a power key.
- Runs in under half a second. A failure prints the program, the rung, the values and which answer
  differed.
- **The test can fail:** each of three planted bugs made it fail: AND written without brackets in
  the code generator, a parallel evaluated as AND in the live view, series neighbours drawn 20 px
  into each other. The code was restored.
- No product bug found.
- Left out on purpose (they are not independent of the engine): edge contacts, blocks, function
  boxes and `expr` boxes, whose live values come from the engine's hidden variables. They are covered
  by the 100 basic tests.

## Step 6d: done

- `ladder/README.md`, the developer guide, in plain words with commands: quick start, the file map
  (what each file does, which are generated), how a drawing becomes a running program (the load
  stages, the line map, the hidden `LD_` names, what happens on every edit), nine recipes (standard
  function, standard block, palette button, new element kind, property field, "What it does", format
  change, board profile, examples and tests), which test checks what, a browser check script, and
  the rules to remember.
- New tool for it: `tools/ladder-st.js FILE [--map] [--run N --set A=TRUE --show Y]`: checks a file
  like the IDE, prints its ST and line map, runs it for N scans.
- Checked: recipe 4.1 (HYPOT) was followed on the real files and its test passed, then undone; the
  Node one-liner and the browser script in the guide were run as written.
- Linked from the repo `README.md`.

## Step 6e: done (no freeze)

- `tools/ladder-golden.js` saves the ST that every ladder file in `examples/`, `tests/TEST01/` and
  `tests/TEST02/` generates as `golden/NAME.st` next to it (37 files).
- `test/ld-golden.test.js` (37 tests) regenerates the ST and compares it line by line; a difference
  names the file, the line, the golden and the generated text, and says how to accept it.
- **Why:** a planted change that only renumbered the hidden `LD_ENO_n` names left all 113 behaviour
  tests of `ld-basic` and `ld-test02` passing, but failed 7 golden tests at the exact line. The ST
  text matters for breakpoints, error lines, users reading it in the ST Editor, and the device.
- The format stays a draft: an intended change is accepted with `node tools/ladder-golden.js` and
  reviewed with `git diff`. Developer guide updated (tools, recipe 4.7, test table).

## Step 6f: done

- `package.json` 1.1.0; the IDE toolbar shows "ST PLC v1.1" (`IDE_VERSION` in `web-ide/ide.js`);
  `CHANGELOG.md` at the repo root (v1.1, and what v1.0 was); `test/version.test.js` keeps the three
  equal. No tag and no new branch (answer 4a).
- `11.Session Summary 2026-10-28.md`: the handoff for the next session (hardware integration).
