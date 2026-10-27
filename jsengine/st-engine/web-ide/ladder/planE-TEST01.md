# Plan E: TEST01, a set of example LD files for testing (before Phase 5)

Status: **superseded** (2026-10-27). Its questions were never answered. Instead, the user asked for
every example of IEC 61131-3 Annex F as a ladder file:
- **TEST01:** `tests/TEST01/` (20 files and a README), built by `tools/ladder-test01.js` and run by
  `test/ld-test01.test.js`;
- **Phase 4d:** the failures were fixed there (`planE-Phase4d.md`).

The generic case list below (T01–T18, B01–B09) was not built. It stays here as ideas for a later
TEST02.

If any TEST01 case fails, we do not patch it on the spot. The failure is recorded, and a
modification phase **Phase 4d** is planned to make every case pass. Phase 5 starts only after that.

## Goal

A set of ladder files that tests the whole chain (open → validate → generate ST → compile → run →
save → open again) on realistic IEC 61131-3 ladder drawings. Every file states what it should
do, so a failure points to one stage and one rung.

The existing `examples/` cover a few cases (toggle, edge latch, WEIGH). TEST01 covers every node
kind, every coil kind, the standard FBs, EN/ENO, LD functions and the error paths.

## Layout

```
web-ide/ladder/tests/TEST01/
  README.md                 what each case covers and how to run the suite
  T01-contacts.ld.json      the drawing (canonical saved layout)
  T01-contacts.expect.json  what must happen (see below)
  …
  bad/B01-….ld.json         files that must be refused, with the expected problems
test/ld-test01.test.js      Node runner (part of `node --test`)
tools/ld-test01.js          prints a pass/fail table per case and stage, writes TEST01-report.md
```

### `.expect.json` (data, so new cases need no JavaScript)

```json
{
  "covers": ["series", "parallel", "NC contact", "negated coil"],
  "st": "T01-contacts.st",
  "scans": [
    { "set": { "%IX0.0": true, "%IX0.1": false }, "ms": 10,
      "expect": { "%QX0.0": true, "Lamp": false } },
    { "set": { "%IX0.1": true }, "ms": 10, "expect": { "%QX0.0": false } }
  ]
}
```

- `set`: inputs (addresses or variable names) before the scan(s). `ms`: run scans for this long in
  10 ms steps (timers). `expect`: values checked after the step.
- `st` (optional): a hand-written `.st` the generated body must match, as for the current examples.
- The expected values are worked out **by hand from the drawing**, not copied from the generator's
  output. Otherwise the test would only confirm what the code already does.
- For `bad/` files: `{ "stage": 3, "problems": [{ "path": "rungs[0].logic", "match": "…" }] }`.

### Stages checked for every good file

| Stage | Check |
|---|---|
| S1 open | `ld-io.openText` is ok, with no problems and no unexpected notes |
| S2 round trip | `saveText(open(text)) === text`, and open → save → open gives the same model |
| S3 generate | ST is generated and matches `st` when one is given; hidden names as expected |
| S4 compile | `STEngine.compile` has no errors |
| S5 run | every `scans` step gives the `expect` values in the VM |
| S6 draw (browser) | opens in the Ladder tab from Examples or a file, draws with no console errors, every node has a box, nothing overlaps; one screenshot per case |

S1–S5 run in Node (`node --test`). S6 runs as a Playwright script (Chromium is installed). It is
kept out of `node --test`, so the normal test run stays fast.

## Proposed cases

Good files (behaviour checked):

| # | Name | Covers |
|---|---|---|
| T01 | contacts | NO / NC, series, parallel, nested series in parallel, `logic: null` |
| T02 | coils | normal, negated, set, reset, several outputs on one rung (`LD_P_n`) |
| T03 | seal-in | classic start/stop motor latch with overload NC (`%IX`, `%QX`) |
| T04 | edges | P and N contacts, the same variable on two rungs |
| T05 | timers | TON, TOF, TP with `outs: { ET }`, timer driven by a timer |
| T06 | counters | CTU, CTD, CTUD, reset and load, `CV` to a variable, `PV` from a variable |
| T07 | bistables | SR and RS: set and reset both TRUE |
| T08 | compare | GT/GE/EQ/NE/LT/LE on INT, DINT, REAL, TIME; `%IW` analog in |
| T09 | move-func | `move`, `func` outputs (ADD, SEL, LIMIT), `%QW` analog out |
| T10 | expr-execute | `expr` contact and `execute` box with IF / CASE / FOR |
| T11 | call-chain | `call` boxes chained by ENO, `@id` wires, `out` kept while ENO is FALSE |
| T12 | call-errors | division by zero and a bad BCD digit in a box: ENO FALSE, PLC keeps running |
| T13 | block-en-eno | TON and CTU with `powerIn: EN`; outputs held while EN is FALSE |
| T14 | user-fb | ST FUNCTION_BLOCK used as a block (BOOL pins, and numeric-only pins through EN/ENO) |
| T15 | ld-function | LD FUNCTION calling an earlier LD and ST function; set/reset coils inside; `ENO` coil |
| T16 | traffic-light | a small real program: sequence with TONs and a step counter |
| T17 | conveyor | a small real program: two sensors, counter, jam timer, alarm latch |
| T18 | v1-file | a version 1 file that is upgraded on open and saved as v2 |

Bad files (must be refused, with the right path and message):

| # | Problem |
|---|---|
| B01 | unknown variable in a contact |
| B02 | a contact on a non-BOOL variable; a coil on an input |
| B03 | a block instance placed twice |
| B04 | a P contact and a block inside a FUNCTION |
| B05 | a function calling a function defined below it; a `@id` wire to a later box |
| B06 | EN/ENO in `pins` / `outs`; a standard function with a missing input |
| B07 | duplicate ids across the program and a function body |
| B08 | a v1 file that uses a v2 feature |
| B09 | not JSON / wrong `format` / version 3 |

## Questions

1. **Where should TEST01 live?** (a) `web-ide/ladder/tests/TEST01/`, not in the Examples menu
   (proposed); (b) also listed in the Examples menu under a "TEST01" group, so you can open them
   in the IDE without the file dialog.
2. **Who draws them?** (a) I write all the files from the list above (proposed); (b) you supply
   some drawings (as you did for WEIGH) and I turn them into files. Tell me if there are any
   specific IEC figures you want included.
3. **Bad files:** include B01–B09 in TEST01 (proposed), or keep TEST01 to good files only?
4. **S6 browser stage:** part of TEST01 (proposed), or Node stages only for now?
5. **On failure:** I commit TEST01 with the failing cases marked as *expected to fail*, with a
   reference to Phase 4d, so `node --test` stays green (proposed). Or should they fail the test
   run until Phase 4d fixes them?
