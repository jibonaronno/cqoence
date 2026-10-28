# TEST02: 12 basic ladder examples

Basic examples on the classic topics of PLC courses and of the tutorials of most PLC tools
(start / stop, star-delta, traffic light, counters, …). They were written for this project
(`planB-Phase 6.md`, step 6a). No CODESYS or other vendor code was copied: the CODESYS Forge
examples could not be reached from the build session, and they are CODESYS project archives that
need the CODESYS IDE to read.

- **Format:** ladder format v2 (`FORMAT-v2.md`), located I/O from the default I/O profile
  (`%IX0.x`, `%QX0.x`, `%IW2`), so every file runs in the simulator with the I/O panel and the live
  view.
- **Builder:** `node tools/ladder-test02.js` (from `jsengine/st-engine/`) writes the files. The
  `.ld.json` files are the reference: change the builder only to redraw an example, then check that
  `git diff` shows only the intended change.
- **Tests:** `test/ld-test02.test.js` opens, round-trips and compiles every file, then runs each one
  in the engine with 100 ms scans and checks its outputs over time (the "Expect" column).

## The examples

| File | What it shows | Inputs → outputs | Expect |
|---|---|---|---|
| `B01_START_STOP` | Seal-in (a contact of the output in parallel with START), NC contacts | START, STOP, OVERLOAD → MOTOR, TRIP_LAMP | START latches MOTOR; STOP or OVERLOAD drops it; no restart when the overload clears; STOP wins over START |
| `B02_FWD_REV_INTERLOCK` | Interlocks by contactor and by push button | FWD_PB, REV_PB, STOP → FWD, REV | never both; the other direction's button switches over; both buttons give neither |
| `B03_STAR_DELTA` | TON, change-over, star / delta interlock | START, STOP, T_SWITCH (5 s) → MAIN, STAR, DELTA | MAIN + STAR for 5 s, then MAIN + DELTA; STOP drops all |
| `B04_TOGGLE` | P contact (one-scan pulse), XOR drawn as two branches | PB → LAMP | each press changes LAMP; holding or releasing does not |
| `B05_FLASHER` | Two TONs, a timer read on another rung (`T_ON.Q`) | ENABLE, ON_TIME, OFF_TIME (500 ms) → LAMP | dark 500 ms, lit 500 ms while ENABLE |
| `B06_STAIRWAY_LIGHT` | TOF (off delay), two buttons in parallel | PB_DOWN, PB_UP, LIGHT_TIME (30 s) → LIGHT | on with either button; off 30 s after the last release; a new press restarts the time |
| `B07_TRAFFIC_LIGHT` | A self-restarting TON, compare boxes on `T_CYCLE.ET` | RUN → RED, AMBER, GREEN | red 0–5 s, red + amber 5–7 s, green 7–12 s, amber 12–14 s, repeat |
| `B08_PARTS_COUNTER` | CTU, CTUD, block outputs copied to variables, compare | PART, RESET, CAR_IN, CAR_OUT → BATCH_DONE, FULL, FREE, PARTS, CARS | BATCH_DONE at 10 parts; FULL at 5 cars; RESET clears both |
| `B09_TANK_LEVEL` | Analog input, compare boxes, SR latch (hysteresis) | AUTO, LEVEL (`%IW2`, raw 0..4095) → PUMP, HIGH_ALARM | pump starts below 1200, stops above 2900, holds in between; alarm at 3700; AUTO off stops |
| `B10_PUMP_ALTERNATION` | F_TRIG, RS latch, standby on fault | DEMAND, FAULT_1, FAULT_2 → PUMP_1, PUMP_2, LEAD_2 | the lead pump changes at the end of every demand; a faulty lead pump is replaced by the other |
| `B11_ALARM_ACK` | Flash from a self-restarting TON, set / reset coils, P contact | FAULT, ACK → ALARM_LAMP, HORN | a new fault flashes the lamp and sounds the horn; ACK silences the horn, the lamp is steady while the fault lasts and goes out when it is gone |
| `B12_ANALOG_SCALING` | Function boxes chained by `@` wires (INT_TO_REAL → MUL → DIV → LIMIT), REAL compares | RAW (`%IW2`, 0..4095) → PERCENT, LOW_ALARM, HIGH_ALARM | 819 → 20 %, 4095 → 100 %; limited to 0..100 %; alarms below 10 % and above 90 % |

## Run it

As for TEST01 (`../TEST01/README.md`, *Run it*): open the file from this computer, press **Run** in
the Ladder tab, switch the `%IX` inputs in the **I/O** tab (click toggles, Shift + press is a push
button), set the other inputs in the **Watch** tab, and watch the live view. `%IW2` (B09, B12) is an
analog input, 0..4095 like the board's 12-bit ADC: drag its slider in the I/O tab.
