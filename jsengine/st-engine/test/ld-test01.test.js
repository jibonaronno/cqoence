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
const KNOWN = {
  "F04_STACK_INT.ld.json": "4d-4, 4d-5",
  "F06_02_DELAY.ld.json": "4d-3",
  "F06_03_AVERAGE.ld.json": "4d-3",
  "F06_06_HYSTERESIS.ld.json": "4d-2",
  "F06_07_LIMITS_ALARM.ld.json": "4d-2",
  "F06_09_ANALOG_MONITOR.ld.json": "4d-2",
  "F06_11_DIFFEQ.ld.json": "4d-3, 4d-5",
  "F06_12_RAMP.ld.json": "4d-2",
  "F06_13_TRANSFER.ld.json": "4d-2"
};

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
