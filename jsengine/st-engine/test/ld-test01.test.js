// TEST01: IEC 61131-3 Annex F examples drawn in ladder (web-ide/ladder/tests/TEST01).
// Files that open must round-trip and compile; the runnable ones must behave as
// the standard describes. Files listed in KNOWN wait for later Phase 4d steps.
// Run: node --test test/ld-test01.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const io = require("../web-ide/ladder/ld-io");
const check = require("../web-ide/ladder/ld-check");

const DIR = path.join(__dirname, "..", "web-ide", "ladder", "tests", "TEST01");
const read = file => fs.readFileSync(path.join(DIR, file), "utf8");

// Files that do not open or compile yet, with the Phase 4d step that fixes them.
// Every file opens now (Phase 4d done); kept for files added later that wait for a step.
const KNOWN = {};

test("TEST01: every file not waiting for a Phase 4d step opens, compiles and round-trips", () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".ld.json"));
  assert.ok(files.length >= 19);
  for (const file of files.filter(f => !KNOWN[f])) {
    const text = read(file);
    const r = io.openText(text, file);
    assert.equal(r.ok, true, `${file}: ${r.title} ${check.formatErrors(r.errors || [])}`);
    assert.deepEqual(r.compileErrors, [], file);
    assert.equal(io.saveText(r.project), text, `${file} is kept in the saved layout`);
  }
});

// A simulated PLC on one TEST01 file: set inputs by name (located variables go
// through the process image), run scans of 100 ms, read outputs by name.
function plc(file) {
  const r = check.checkText(read(file));
  assert.equal(r.runnable, true, file);
  const vm = new VirtualMachine(r.compile.generated.st);
  const address = new Map(r.project.variables.filter(v => v.address).map(v => [v.name, v.address]));
  let now = 0;
  const p = {
    set(values) {
      for (const k of Object.keys(values)) {
        if (address.has(k)) vm.image.set(address.get(k), values[k]);
        else vm.set(k, values[k]);
      }
      return p;
    },
    run(ms, values) {
      if (values) p.set(values);
      for (let t = 0; t < ms; t += 100) { vm.scan({}, { now }); now += 100; }
      return p;
    },
    get: name => (address.has(name) ? vm.image.get(address.get(name)) : vm.get(name)),
    all: (...names) => names.map(p.get)
  };
  return p;
}

test("F02 CMD_MONITOR: command, alarm after T_CMD_MAX, ACK only once the command is off", () => {
  const p = plc("F02_CMD_MONITOR.ld.json");
  p.run(100, { AUTO_MODE: true, AUTO_CMD: true });
  assert.deepEqual(p.all("CMD", "ALRM"), [true, false]);
  p.run(5100);
  assert.equal(p.get("ALRM"), true, "no FDBK within 5 s");
  p.run(100, { ACK: true });
  assert.equal(p.get("ALRM"), true, "set wins while the command is on");
  p.run(100, { AUTO_CMD: false });
  assert.deepEqual(p.all("CMD", "ALRM"), [false, false]);
  p.run(100, { ACK: false, AUTO_MODE: false, MAN_CMD: true });
  assert.equal(p.get("CMD"), true, "manual command");
  p.run(100, { MAN_CMD_CHK: true });
  assert.equal(p.get("CMD"), false, "MAN_CMD_CHK must be 0");
});

test("F03 FWD_REV_MON: FWD_MON.CMD / REV_MON.CMD contacts, contention latch, KLAXON", () => {
  const p = plc("F03_FWD_REV_MON.ld.json");
  const outs = () => p.all("KLAXON", "FWD_REV_ALRM", "FWD_CMD", "FWD_ALRM", "REV_CMD", "REV_ALRM");
  p.run(100, { AUTO: true, AUTO_FWD: true });
  assert.deepEqual(outs(), [false, false, true, false, false, false], "forward");
  p.run(100, { AUTO_REV: true });
  assert.deepEqual(outs(), [true, true, false, false, false, false], "contention cancels both");
  p.run(100, { AUTO_REV: false });
  assert.deepEqual(outs(), [true, true, false, false, false, false], "contention is latched");
  p.run(100, { AUTO_FWD: false, ACK: true });
  assert.deepEqual(outs(), [false, false, false, false, false, false], "ACK clears");
  p.run(100, { ACK: false, AUTO_FWD: true });
  p.run(5200);
  assert.deepEqual(outs(), [true, false, true, true, false, false], "no FWD_FDBK within T_FWD_MAX");
});

test("F05 MIX_2_BRIX: weighing and bricks in parallel, mix for t1, tip, raise", () => {
  const p = plc("F05_MIX_2_BRIX.ld.json");
  p.run(200, { WC: 0x0010, S0: true });
  assert.equal(p.get("DONE"), true);
  p.run(200, { ST: true });
  assert.deepEqual(p.all("VA", "MT", "DONE"), [true, true, false], "weigh A and feed bricks");
  p.run(200, { ST: false, WC: 0x0110 });
  assert.deepEqual(p.all("VA", "VB"), [false, true], "A + z reached");
  p.run(200, { WC: 0x0160 });
  assert.deepEqual(p.all("VB", "VC"), [false, true], "A + B + z reached");
  p.run(200, { d: true }).run(200, { d: false }).run(200, { d: true });
  assert.equal(p.get("MT"), false, "two bricks dropped");
  p.run(200, { d: false, WC: 0x0005 });
  assert.deepEqual(p.all("MR", "VC"), [true, false], "both branches done: mix");
  p.run(5200);
  assert.equal(p.get("MP1"), true, "tip after t1");
  p.run(200, { S0: false, S1: true });
  assert.deepEqual(p.all("MP1", "MP0", "MR"), [false, true, false], "raise");
  p.run(200, { S1: false, S0: true });
  assert.deepEqual(p.all("MP0", "DONE"), [false, true], "back to START");
});

test("F07 GRAVEL: fill to the set point, load the truck, siren and lamps", () => {
  const p = plc("F07_GRAVEL.ld.json");
  p.run(200, { ON_PB: true }).run(200, { ON_PB: false });
  assert.equal(p.get("CONTROL_LAMP"), true, "control on");
  p.run(100, { SETPOINT: 0x03, FILL_PB: true });
  assert.equal(p.get("SILO_VALVE"), true, "filling");
  p.run(3500);
  assert.deepEqual(p.all("BIN_LEVEL", "SILO_VALVE"), [3, false], "set point reached (LEVEL_CTR.Q)");
  p.run(300, { FILL_PB: false, TRUCK_ON_RAMP: true, LOAD_PB: true });
  assert.deepEqual(p.all("CONVEYOR_MOTOR", "RUN_IN"), [true, true], "run-in");
  p.run(3200, { LOAD_PB: false });
  assert.deepEqual(p.all("BIN_VALVE", "CONVEYOR_MOTOR"), [true, true], "dump after RUN_IN_TIME");
  p.run(200, { BIN_EMPTY_LS: true });
  assert.deepEqual(p.all("BIN_VALVE", "BIN_LEVEL", "CONVEYOR_MOTOR"), [false, 0, true], "run-out, counter reset");
  p.run(5300);
  assert.deepEqual(p.all("CONVEYOR_MOTOR", "START"), [false, true], "back to START after RUNOUT_TIME");
  p.run(100, { SILO_EMPTY_LS: true });
  assert.equal(p.get("SIREN"), true, "silo empty");
  p.run(100, { SIREN_ACK: true }).run(100, { SIREN_ACK: false });
  assert.equal(p.get("SIREN"), false, "acknowledged");
  let blinks = 0;
  for (let i = 0, last = false; i < 30; i++) {
    p.run(100);
    const lamp = p.get("SILO_EMPTY_LAMP");
    if (lamp && !last) blinks++;
    last = lamp;
  }
  assert.ok(blinks >= 2, `SILO_EMPTY_LAMP blinks with BLINK.Q (${blinks} times in 3 s)`);
  p.run(100, { OFF_PB: true });
  assert.equal(p.get("CONTROL_LAMP"), false, "control off");
});

test("F08 AGV: single cycle, non-repeat, double cycle", () => {
  const p = plc("F08_AGV.ld.json");
  const motors = () => p.all("FWD_MOTOR", "REV_MOTOR");
  p.run(200, { LEFT_LS: true }).run(300, { SINGLE_PB: true });
  assert.deepEqual(motors(), [true, false], "forward");
  p.run(100, { LEFT_LS: false }).run(200, { RIGHT_LS: true });
  assert.deepEqual(motors(), [false, true], "reverse at the right end");
  p.run(100, { RIGHT_LS: false }).run(300, { LEFT_LS: true });
  assert.deepEqual(motors(), [false, false], "back on the left");
  p.run(500);
  assert.deepEqual(motors(), [false, false], "no repeat while SINGLE_PB is held");
  p.run(300, { SINGLE_PB: false }).run(300, { DOUBLE_PB: true });
  let runs = 0;
  for (let i = 0, last = false; i < 60; i++) {
    const fwd = p.get("FWD_MOTOR");
    p.set({ RIGHT_LS: fwd, LEFT_LS: !fwd });
    if (fwd && !last) runs++;
    last = fwd;
    p.run(100);
  }
  assert.equal(runs, 2, "DOUBLE_PB: two cycles");
});

// F.6.6 to F.6.13 use the BOOL literals 0 and 1 (Ed.2 2.2.1; Phase 4d-2).

test("F06_06 HYSTERESIS: on above XIN2 + EPS, off below XIN2 - EPS", () => {
  const p = plc("F06_06_HYSTERESIS.ld.json");
  const q = xin1 => p.run(100, { XIN1: xin1 }).get("Q");
  assert.deepEqual([0, 56, 50, 46, 44, 54, 56].map(q), [false, true, true, true, false, false, true]);
});

test("F06_07 LIMITS_ALARM: high and low flags with EPS/2 hysteresis", () => {
  const p = plc("F06_07_LIMITS_ALARM.ld.json");            // H 80, L 20, EPS 4
  const flags = x => p.run(100, { X: x }).all("QH", "Q", "QL");
  assert.deepEqual(flags(50), [false, false, false]);
  assert.deepEqual(flags(81), [true, true, false], "above H");
  assert.deepEqual(flags(77), [true, true, false], "still above H - EPS");
  assert.deepEqual(flags(75), [false, false, false], "below H - EPS");
  assert.deepEqual(flags(19), [false, true, true], "below L");
  assert.deepEqual(flags(23), [false, true, true], "still below L + EPS");
  assert.deepEqual(flags(25), [false, false, false], "above L + EPS");
});

test("F06_09 ANALOG_MONITOR: warning, alarm, measurement and signal errors", () => {
  const p = plc("F06_09_ANALOG_MONITOR.ld.json");          // HS 100, HM 95, HA 90, HW 80, LW 20, LA 10, LM 5, LS 0
  const out = x => p.run(100, { X: x }).all("SE", "ME", "ALRM", "WARN", "QH");
  assert.deepEqual(out(50), [false, false, false, false, false]);
  assert.deepEqual(out(85), [false, false, false, true, true], "warning high");
  assert.deepEqual(out(92), [false, false, true, true, true], "alarm high");
  assert.deepEqual(out(97), [false, true, true, true, true], "measurement range");
  assert.deepEqual(out(102), [true, true, true, true, true], "signal range");
  assert.deepEqual(out(50), [false, false, false, false, false]);
  assert.deepEqual(out(15), [false, false, false, true, false], "warning low: QH stays FALSE");
});

test("F06_12 RAMP: track X0, ramp to X1 over TR, then track X1", () => {
  const p = plc("F06_12_RAMP.ld.json");                    // X0 0, X1 100, TR 10 s, CYCLE 100 ms
  assert.deepEqual(p.run(300).all("XOUT", "BUSY"), [0, false], "tracks X0");
  p.run(5000, { RUN: true });
  assert.equal(p.get("BUSY"), true);
  assert.ok(Math.abs(p.get("XOUT") - 49) < 1e-9, `half way: ${p.get("XOUT")}`);
  p.run(5200);
  assert.deepEqual(p.all("XOUT", "BUSY"), [100, false], "done");
});

test("F06_13 TRANSFER: AUTO tracks XIN, manual ramps up and holds", () => {
  const p = plc("F06_13_TRANSFER.ld.json");                // XIN 50, FAST_RATE 0.01 per ms, CYCLE 100 ms
  assert.deepEqual(p.run(200, { AUTO: true }).all("XOUT", "TRACKING"), [50, true], "AUTO: XOUT = XIN");
  p.run(1000, { AUTO: false, FAST_UP: true });
  assert.ok(Math.abs(p.get("XOUT") - 60) < 1e-9, `FAST_UP for 1 s: ${p.get("XOUT")}`);
  p.run(500, { FAST_UP: false });
  assert.ok(Math.abs(p.get("XOUT") - 60) < 1e-9, "hold");
});

// F.6.2 and F.6.3 use MOD(a, b) as a function (Table 24 #16a; Phase 4d-3).

test("F06_02 DELAY: XOUT is XIN delayed by N samples", () => {
  const p = plc("F06_02_DELAY.ld.json");                   // N 5
  p.run(100, { XIN: 1.0 });
  const out = [];
  for (let i = 0; i < 7; i++) out.push(p.run(100, { RUN: true, XIN: 2.0 }).get("XOUT"));
  assert.deepEqual(out, [1, 1, 1, 1, 1, 2, 2]);
});

// As printed in Annex F (1996 and Ed.2 alike), AVERAGE subtracts the old FIFO
// output and adds the new one, so SUM never takes in XIN: after a step from 10 to
// 20 with N = 4 it settles at (4 * 10 - 10 + 20) / 4 = 12.5, not 20. The engine runs
// the standard's code as written; see tests/TEST01/README.md.
test("F06_03 AVERAGE: runs the Annex F code as written", () => {
  const p = plc("F06_03_AVERAGE.ld.json");                 // N 4
  assert.equal(p.run(100, { XIN: 10.0 }).get("XOUT"), 10, "reset: XOUT = XIN");
  const out = [];
  for (let i = 0; i < 8; i++) out.push(p.run(100, { RUN: true, XIN: 20.0 }).get("XOUT"));
  assert.deepEqual(out, [10, 10, 10, 10, 12.5, 12.5, 12.5, 12.5]);
});

// F.6.11 DIFFEQ, Ed.2 text: whole arrays A_COEF / B_COEF wired to array pins (Phase 4d-5).
// As written, A[I] multiplies XO[I] before the history shifts, so with A[1] = 0.5,
// B[0] = 0.5, M = 1, N = 0: XOUT(k) = 0.5 * XIN(k) + 0.5 * XOUT(k-2).
test("F06_11 DIFFEQ: runs the Ed.2 code with the program's coefficient arrays", () => {
  const p = plc("F06_11_DIFFEQ.ld.json");
  assert.equal(p.run(100, { XIN: 0.0 }).get("XOUT"), 0, "reset: XOUT = B[0] * XIN");
  const out = [];
  for (let i = 0; i < 7; i++) out.push(p.run(100, { RUN: true, XIN: 1.0 }).get("XOUT"));
  assert.deepEqual(out, [0.5, 0.5, 0.75, 0.75, 0.875, 0.875, 0.9375]);
  assert.equal(p.run(100, { RUN: false, XIN: 2.0 }).get("XOUT"), 1, "reset again: B[0] * XIN");
});

test("F06_03 AVERAGE corrected: the mean of the last N samples", () => {
  const p = plc("F06_03_AVERAGE_CORRECTED.ld.json");       // N 4
  assert.equal(p.run(100, { XIN: 10.0 }).get("XOUT"), 10, "reset: XOUT = XIN");
  const out = [];
  for (let i = 0; i < 6; i++) out.push(p.run(100, { RUN: true, XIN: 20.0 }).get("XOUT"));
  assert.deepEqual(out, [12.5, 15, 17.5, 20, 20, 20], "step 10 -> 20 reaches 20 after N samples");
  const mixed = [4, 8, 0, 12].map(x => p.run(100, { XIN: x }).get("XOUT"));
  assert.deepEqual(mixed, [16, 13, 8, 6], "mean of (20 20 20 4), (20 20 4 8), (20 4 8 0), (4 8 0 12)");
});

// F.4 STACK_INT: ARRAY variable STK and STK[PTR] operands (Phase 4d-5). Expected values
// follow the standard's ST body.
test("F04 STACK_INT: reset, push, pop (LIFO), empty, overflow at N, R1 overrides", () => {
  const p = plc("F04_STACK_INT.ld.json");
  const pulse = (input, values) => { p.run(100, Object.assign({ [input]: true }, values || {})); p.run(100, { [input]: false }); };
  const state = () => p.all("EMPTY", "OFLO", "OUT");
  p.run(100, { N: 4 });
  pulse("R1");
  assert.deepEqual(state(), [true, false, 0], "reset");
  assert.equal(p.get("NI"), 4, "NI := LIMIT(1, N, 128)");
  for (const x of [10, 20, 30]) pulse("PUSH", { IN: x });
  assert.deepEqual(state(), [false, false, 30], "three pushes");
  p.run(300);
  assert.equal(p.get("OUT"), 30, "PUSH is edge-triggered");
  pulse("POP");
  assert.deepEqual(state(), [false, false, 20]);
  pulse("POP");
  assert.deepEqual(state(), [false, false, 10]);
  pulse("POP");
  assert.deepEqual(state(), [true, false, 0], "empty");
  pulse("POP");
  assert.deepEqual([...state(), p.get("PTR")], [true, false, 0, -1], "pop on an empty stack does nothing");
  for (const x of [1, 2, 3, 4]) pulse("PUSH", { IN: x });
  assert.deepEqual(state(), [false, false, 4], "N values pushed");
  pulse("PUSH", { IN: 5 });
  assert.deepEqual(state(), [false, true, 0], "overflow: OFLO, OUT = 0");
  pulse("PUSH", { IN: 6 });
  assert.deepEqual([...state(), p.get("PTR")], [false, true, 0, 4], "no push while OFLO");
  pulse("POP");
  assert.deepEqual(state(), [false, false, 4], "pop after overflow");
  p.run(100, { R1: true, PUSH: true, IN: 9 });
  assert.deepEqual([...state(), p.get("PTR")], [true, false, 0, -1], "R1 overrides PUSH");
});
