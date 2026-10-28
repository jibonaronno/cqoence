// TEST02: 12 basic ladder examples (web-ide/ladder/tests/TEST02, planB-Phase 6 step 6a).
// Every file opens, round-trips and compiles, and behaves as its README says:
// inputs are set by name, scans of 100 ms are run, outputs are read by name.
// Run: node --test test/ld-test02.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const io = require("../web-ide/ladder/ld-io");
const check = require("../web-ide/ladder/ld-check");

const DIR = path.join(__dirname, "..", "web-ide", "ladder", "tests", "TEST02");
const read = file => fs.readFileSync(path.join(DIR, file), "utf8");

test("TEST02: all 12 files open, compile and round-trip", () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".ld.json"));
  assert.equal(files.length, 12);
  for (const file of files) {
    const text = read(file);
    const r = io.openText(text, file);
    assert.equal(r.ok, true, `${file}: ${r.title} ${check.formatErrors(r.errors || [])}`);
    assert.deepEqual(r.compileErrors, [], file);
    assert.equal(io.saveText(r.project), text, `${file} is kept in the saved layout`);
  }
});

// A simulated PLC on one file (as in ld-test01.test.js).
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
    // One scan with the inputs on, one with them off: a push button press.
    press(...names) {
      const on = {};
      const off = {};
      for (const n of names) { on[n] = true; off[n] = false; }
      return p.run(100, on).run(100, off);
    },
    get: name => (address.has(name) ? vm.image.get(address.get(name)) : vm.get(name)),
    all: (...names) => names.map(p.get)
  };
  return p;
}

test("B01 START_STOP: seal-in, stop, overload", () => {
  const p = plc("B01_START_STOP.ld.json").run(100);
  assert.equal(p.get("MOTOR"), false);
  p.press("START");
  assert.equal(p.get("MOTOR"), true, "latched after START is released");
  p.press("STOP");
  assert.equal(p.get("MOTOR"), false, "STOP drops it");
  p.press("START").run(100, { OVERLOAD: true });
  assert.deepEqual(p.all("MOTOR", "TRIP_LAMP"), [false, true], "overload trips");
  p.run(100, { OVERLOAD: false });
  assert.deepEqual(p.all("MOTOR", "TRIP_LAMP"), [false, false], "no restart after the overload clears");
  p.run(100, { START: true, STOP: true });
  assert.equal(p.get("MOTOR"), false, "STOP wins over START");
});

test("B02 FWD_REV_INTERLOCK: never both, direct change-over, stop", () => {
  const p = plc("B02_FWD_REV_INTERLOCK.ld.json");
  p.press("FWD_PB");
  assert.deepEqual(p.all("FWD", "REV"), [true, false]);
  p.press("REV_PB");
  assert.deepEqual(p.all("FWD", "REV"), [false, true], "the reverse button switches over");
  p.run(100, { FWD_PB: true, REV_PB: true });
  assert.deepEqual(p.all("FWD", "REV"), [false, false], "both buttons: neither");
  p.run(100, { FWD_PB: false, REV_PB: false });
  p.press("FWD_PB").press("STOP");
  assert.deepEqual(p.all("FWD", "REV"), [false, false]);
  for (let i = 0; i < 20; i++) {
    p.run(100, { FWD_PB: i % 3 === 0, REV_PB: i % 2 === 0, STOP: i % 7 === 0 });
    assert.ok(!(p.get("FWD") && p.get("REV")), `never both (step ${i})`);
  }
});

test("B03 STAR_DELTA: star for T_SWITCH, then delta; stop", () => {
  const p = plc("B03_STAR_DELTA.ld.json");
  p.press("START");
  assert.deepEqual(p.all("MAIN", "STAR", "DELTA"), [true, true, false]);
  p.run(4500);
  assert.deepEqual(p.all("MAIN", "STAR", "DELTA"), [true, true, false], "still star before 5 s");
  p.run(600);
  assert.deepEqual(p.all("MAIN", "STAR", "DELTA"), [true, false, true], "delta after 5 s");
  p.press("STOP");
  assert.deepEqual(p.all("MAIN", "STAR", "DELTA"), [false, false, false]);
  p.press("START");
  assert.deepEqual(p.all("STAR", "DELTA"), [true, false], "a new start begins in star again");
});

test("B04 TOGGLE: each press changes the lamp, holding the button does not", () => {
  const p = plc("B04_TOGGLE.ld.json").run(100);
  assert.equal(p.get("LAMP"), false);
  p.run(100, { PB: true });
  assert.equal(p.get("LAMP"), true, "on at the press");
  p.run(1000);
  assert.equal(p.get("LAMP"), true, "held: no further change");
  p.run(100, { PB: false });
  assert.equal(p.get("LAMP"), true, "release: no change");
  p.press("PB");
  assert.equal(p.get("LAMP"), false);
  p.press("PB");
  assert.equal(p.get("LAMP"), true);
});

test("B05 FLASHER: 500 ms dark, 500 ms lit, while ENABLE", () => {
  const p = plc("B05_FLASHER.ld.json").run(100);
  assert.equal(p.get("LAMP"), false);
  p.set({ ENABLE: true });
  // Sample 4 s at 100 ms: count lit samples and changes.
  let lit = 0;
  let changes = 0;
  let last = p.get("LAMP");
  for (let i = 0; i < 40; i++) {
    p.run(100);
    if (p.get("LAMP")) lit++;
    if (p.get("LAMP") !== last) { changes++; last = p.get("LAMP"); }
  }
  assert.ok(changes >= 6 && changes <= 8, `about 4 changes a second over 4 s, got ${changes}`);
  assert.ok(lit >= 16 && lit <= 22, `lit about half the time, got ${lit} / 40`);
  p.run(200, { ENABLE: false });
  assert.equal(p.get("LAMP"), false, "off when disabled");
});

test("B06 STAIRWAY_LIGHT: on with either button, off LIGHT_TIME after release, re-trigger", () => {
  const p = plc("B06_STAIRWAY_LIGHT.ld.json");
  p.press("PB_DOWN");
  assert.equal(p.get("LIGHT"), true);
  p.run(29000);
  assert.equal(p.get("LIGHT"), true, "still on before 30 s");
  p.press("PB_UP");
  p.run(20000);
  assert.equal(p.get("LIGHT"), true, "the second press restarted the time");
  p.run(11000);
  assert.equal(p.get("LIGHT"), false, "off 30 s after the last release");
});

test("B07 TRAFFIC_LIGHT: red, red+amber, green, amber, and again", () => {
  const p = plc("B07_TRAFFIC_LIGHT.ld.json").set({ RUN: true });
  const at = ms => { p.run(ms); return p.all("RED", "AMBER", "GREEN"); };
  assert.deepEqual(at(1000), [true, false, false], "1 s: red");
  assert.deepEqual(at(5000), [true, true, false], "6 s: red and amber");
  assert.deepEqual(at(2000), [false, false, true], "8 s: green");
  assert.deepEqual(at(4500), [false, true, false], "12.5 s: amber");
  assert.deepEqual(at(2500), [true, false, false], "15 s: red again (new cycle)");
  p.run(100, { RUN: false });
  assert.deepEqual(p.all("RED", "AMBER", "GREEN"), [false, false, false], "all off without RUN");
});

test("B08 PARTS_COUNTER: batch of 10, car park of 5, reset", () => {
  const p = plc("B08_PARTS_COUNTER.ld.json");
  for (let i = 0; i < 9; i++) p.press("PART");
  assert.deepEqual(p.all("PARTS", "BATCH_DONE"), [9, false]);
  p.press("PART");
  assert.deepEqual(p.all("PARTS", "BATCH_DONE"), [10, true]);
  for (let i = 0; i < 4; i++) p.press("CAR_IN");
  assert.deepEqual(p.all("CARS", "FULL", "FREE"), [4, false, true]);
  p.press("CAR_IN");
  assert.deepEqual(p.all("CARS", "FULL", "FREE"), [5, true, false]);
  p.press("CAR_OUT");
  assert.deepEqual(p.all("CARS", "FULL", "FREE"), [4, false, true]);
  p.press("RESET");
  assert.deepEqual(p.all("PARTS", "BATCH_DONE", "CARS"), [0, false, 0]);
});

test("B09 TANK_LEVEL: hysteresis between 1200 and 2900, alarm at 3700, AUTO off stops", () => {
  const p = plc("B09_TANK_LEVEL.ld.json").set({ AUTO: true });
  const level = (n) => { p.run(100, { LEVEL: n }); return p.get("PUMP"); };
  assert.equal(level(2000), false, "between the set points, not started");
  assert.equal(level(1000), true, "below LOW_SP: starts");
  assert.equal(level(2000), true, "keeps running between the set points");
  assert.equal(level(3000), false, "above HIGH_SP: stops");
  assert.equal(level(2000), false, "stays off between the set points");
  assert.equal(level(1000), true);
  p.run(100, { AUTO: false });
  assert.equal(p.get("PUMP"), false, "AUTO off stops the pump");
  p.run(100, { LEVEL: 3800 });
  assert.equal(p.get("HIGH_ALARM"), true);
});

test("B10 PUMP_ALTERNATION: the lead changes after each demand; standby on fault", () => {
  const p = plc("B10_PUMP_ALTERNATION.ld.json");
  p.run(300, { DEMAND: true });
  assert.deepEqual(p.all("PUMP_1", "PUMP_2"), [true, false], "first demand: pump 1");
  p.run(200, { DEMAND: false });
  assert.deepEqual(p.all("PUMP_1", "PUMP_2", "LEAD_2"), [false, false, true], "lead changed at the end");
  p.run(300, { DEMAND: true });
  assert.deepEqual(p.all("PUMP_1", "PUMP_2"), [false, true], "second demand: pump 2");
  p.run(200, { DEMAND: false });
  p.run(300, { DEMAND: true });
  assert.deepEqual(p.all("PUMP_1", "PUMP_2"), [true, false], "third demand: pump 1 again");
  p.run(100, { FAULT_1: true });
  assert.deepEqual(p.all("PUMP_1", "PUMP_2"), [false, true], "lead pump faulty: standby runs");
});

test("B11 ALARM_ACK: flash and horn until ACK, steady while active, off when gone", () => {
  const p = plc("B11_ALARM_ACK.ld.json").run(200);
  assert.deepEqual(p.all("ALARM_LAMP", "HORN"), [false, false]);
  p.run(100, { FAULT: true });
  assert.equal(p.get("HORN"), true);
  const seen = new Set();
  for (let i = 0; i < 20; i++) { p.run(100); seen.add(p.get("ALARM_LAMP")); }
  assert.deepEqual([...seen].sort(), [false, true], "the lamp flashes");
  p.press("ACK");
  assert.deepEqual(p.all("HORN"), [false], "ACK silences the horn");
  for (let i = 0; i < 10; i++) { p.run(100); assert.equal(p.get("ALARM_LAMP"), true, "steady while the fault lasts"); }
  p.run(100, { FAULT: false });
  assert.equal(p.get("ALARM_LAMP"), false, "off when gone and acknowledged");
  // A fault that goes away before ACK keeps flashing until ACK.
  p.run(100, { FAULT: true }).run(100, { FAULT: false });
  assert.equal(p.get("HORN"), true);
  p.press("ACK").run(100);
  assert.deepEqual(p.all("ALARM_LAMP", "HORN"), [false, false]);
});

test("B12 ANALOG_SCALING: 0..4095 to 0..100 %, limited, alarms", () => {
  const p = plc("B12_ANALOG_SCALING.ld.json");
  const pct = raw => { p.run(100, { RAW: raw }); return Math.round(p.get("PERCENT") * 100) / 100; };
  assert.equal(pct(0), 0);
  assert.equal(pct(819), 20);
  assert.equal(pct(4095), 100);
  assert.equal(pct(5000), 100, "limited to 100");
  assert.equal(pct(-500), 0, "limited to 0");
  assert.equal(p.get("SCALED_OK"), true);
  p.run(100, { RAW: 300 });
  assert.deepEqual(p.all("LOW_ALARM", "HIGH_ALARM"), [true, false], "7.3 %: low alarm");
  p.run(100, { RAW: 3900 });
  assert.deepEqual(p.all("LOW_ALARM", "HIGH_ALARM"), [false, true], "95.2 %: high alarm");
});
