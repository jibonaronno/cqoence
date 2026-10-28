// Writes web-ide/ladder/tests/TEST02/*.ld.json: 12 basic ladder examples on the
// classic topics of PLC courses (start / stop, star-delta, traffic light, …),
// written for this project (planB-Phase 6.md, step 6a; no CODESYS code copied).
// See tests/TEST02/README.md. The .ld.json files are the reference; run this only
// to regenerate them after changing a drawing here, then check `git diff`:
//   node tools/ladder-test02.js
const fs = require("fs");
const path = require("path");
const L = path.join(__dirname, "..", "web-ide", "ladder");
const io = require(path.join(L, "ld-io"));
const OUT = path.join(L, "tests", "TEST02");

// ------------------------------------------------- helpers (as tools/ladder-test01.js)

const v = (name, type, section, extra) => Object.assign({ name, type, section: section || "VAR" }, extra || {});
const vin = (name, type, extra) => v(name, type, "VAR_INPUT", extra);
const vout = (name, type, extra) => v(name, type, "VAR_OUTPUT", extra);
const no = (name) => ({ contact: "NO", var: name });
const nc = (name) => ({ contact: "NC", var: name });
const pc = (name) => ({ contact: "P", var: name });
const ser = (...items) => ({ series: items });
const par = (...items) => ({ parallel: items });
const cmp = (op, left, right) => ({ compare: op, left, right });
const blk = (block, instance, extra) => Object.assign({ block, instance }, extra || {});
const call = (fn, args, extra) => Object.assign({ call: fn, args }, extra || {});
const coil = (name, kind) => ({ coil: kind || "normal", var: name });
const set = (name) => coil(name, "set");
const reset = (name) => coil(name, "reset");
const rung = (comment, logic, ...outputs) => ({ comment, logic, outputs });

const KINDS = ["series", "parallel"];
function ids(doc) {
  let r = 0, n = 0, o = 0;
  const node = (x) => {
    if (!x) return x;
    const out = Object.assign({ id: x.id || `n${++n}` }, x);
    for (const k of KINDS) if (out[k]) out[k] = out[k].map(node);
    return out;
  };
  doc.rungs = doc.rungs.map(g => Object.assign({ id: `r${++r}` }, g, {
    logic: node(g.logic), outputs: g.outputs.map(x => Object.assign({ id: `o${++o}` }, x)) }));
  return doc;
}

const results = [];
function write(file, doc) {
  doc = ids(Object.assign({ format: "st-ide-ladder", version: 2 }, doc));
  const r = io.openText(JSON.stringify(doc), file);
  if (!r.ok) {
    results.push({ file, ok: false, title: r.title, errors: r.errors || [] });
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), io.saveText(r.project));
  results.push({ file, ok: true, errors: [], compileErrors: r.compileErrors || [] });
}

const ORIGIN = "Basic example written for this project (planB-Phase 6, TEST02) on a common PLC course topic.";

// ------------------------------------------------------------------ B01
write("B01_START_STOP.ld.json", {
  program: "B01_START_STOP",
  comment: `${ORIGIN} Motor start / stop: START latches the motor through its own contact (seal-in); STOP or an overload trip drops it. The trip lamp shows the overload.`,
  variables: [
    vin("START", "BOOL", { address: "%IX0.0", comment: "Start push button (normally open)" }),
    vin("STOP", "BOOL", { address: "%IX0.1", comment: "Stop push button (TRUE while pressed)" }),
    vin("OVERLOAD", "BOOL", { address: "%IX0.2", comment: "Motor overload relay tripped" }),
    vout("MOTOR", "BOOL", { address: "%QX0.0", comment: "Motor contactor" }),
    vout("TRIP_LAMP", "BOOL", { address: "%QX0.1", comment: "Overload indication" })
  ],
  rungs: [
    rung("Seal-in: START or the motor's own contact keeps it on until STOP or OVERLOAD",
      ser(par(no("START"), no("MOTOR")), nc("STOP"), nc("OVERLOAD")), coil("MOTOR")),
    rung("Overload lamp", no("OVERLOAD"), coil("TRIP_LAMP"))
  ]
});

// ------------------------------------------------------------------ B02
write("B02_FWD_REV_INTERLOCK.ld.json", {
  program: "B02_FWD_REV_INTERLOCK",
  comment: `${ORIGIN} Forward / reverse motor with interlocks: each direction is blocked by the other's contactor and push button, so both can never be on. Pressing the other direction's button switches over directly.`,
  variables: [
    vin("FWD_PB", "BOOL", { address: "%IX0.0", comment: "Forward push button" }),
    vin("REV_PB", "BOOL", { address: "%IX0.1", comment: "Reverse push button" }),
    vin("STOP", "BOOL", { address: "%IX0.2", comment: "Stop push button (TRUE while pressed)" }),
    vout("FWD", "BOOL", { address: "%QX0.0", comment: "Forward contactor" }),
    vout("REV", "BOOL", { address: "%QX0.1", comment: "Reverse contactor" })
  ],
  rungs: [
    rung("Forward: seal-in, blocked by STOP, the reverse button and the reverse contactor",
      ser(par(no("FWD_PB"), no("FWD")), nc("STOP"), nc("REV_PB"), nc("REV")), coil("FWD")),
    rung("Reverse: seal-in, blocked by STOP, the forward button and the forward contactor",
      ser(par(no("REV_PB"), no("REV")), nc("STOP"), nc("FWD_PB"), nc("FWD")), coil("REV"))
  ]
});

// ------------------------------------------------------------------ B03
write("B03_STAR_DELTA.ld.json", {
  program: "B03_STAR_DELTA",
  comment: `${ORIGIN} Star-delta starter: the main contactor and the star contactor start the motor; after T_SWITCH the star contactor drops and the delta contactor picks up. Star and delta interlock each other.`,
  variables: [
    vin("START", "BOOL", { address: "%IX0.0", comment: "Start push button" }),
    vin("STOP", "BOOL", { address: "%IX0.1", comment: "Stop push button (TRUE while pressed)" }),
    vin("T_SWITCH", "TIME", { init: "T#5s", comment: "Time in star before the change-over" }),
    vout("MAIN", "BOOL", { address: "%QX0.0", comment: "Main contactor" }),
    vout("STAR", "BOOL", { address: "%QX0.1", comment: "Star contactor" }),
    vout("DELTA", "BOOL", { address: "%QX0.2", comment: "Delta contactor" }),
    v("T_STAR", "TON", "VAR", { comment: "Star time" }),
    v("TIME_UP", "BOOL", "VAR", { comment: "Star time has run out" })
  ],
  rungs: [
    rung("Main contactor with seal-in", ser(par(no("START"), no("MAIN")), nc("STOP")), coil("MAIN")),
    rung("Star time runs while the main contactor is on",
      ser(no("MAIN"), blk("TON", "T_STAR", { pins: { PT: "T_SWITCH" } })), coil("TIME_UP")),
    rung("Star until the time is up, never together with delta", ser(no("MAIN"), nc("TIME_UP"), nc("DELTA")), coil("STAR")),
    rung("Delta after the time, never together with star", ser(no("MAIN"), no("TIME_UP"), nc("STAR")), coil("DELTA"))
  ]
});

// ------------------------------------------------------------------ B04
write("B04_TOGGLE.ld.json", {
  program: "B04_TOGGLE",
  comment: `${ORIGIN} One push button toggles a lamp: the rising edge of PB (a P contact) gives a one-scan pulse; the lamp changes state on each pulse (LAMP := PULSE XOR LAMP, drawn as two branches).`,
  variables: [
    vin("PB", "BOOL", { address: "%IX0.0", comment: "Push button" }),
    vout("LAMP", "BOOL", { address: "%QX0.0", comment: "Lamp" }),
    v("PULSE", "BOOL", "VAR", { comment: "TRUE for one scan when PB is pressed" })
  ],
  rungs: [
    rung("One-scan pulse on the rising edge of PB", pc("PB"), coil("PULSE")),
    rung("Toggle: on with a pulse while off, stays on without a pulse",
      par(ser(no("PULSE"), nc("LAMP")), ser(nc("PULSE"), no("LAMP"))), coil("LAMP"))
  ]
});

// ------------------------------------------------------------------ B05
write("B05_FLASHER.ld.json", {
  program: "B05_FLASHER",
  comment: `${ORIGIN} Flasher from two on-delay timers: T_OFF times the dark phase and switches the lamp on, T_ON times the lit phase and restarts T_OFF. ENABLE starts and stops it.`,
  variables: [
    vin("ENABLE", "BOOL", { address: "%IX0.0", comment: "Flashing on" }),
    vin("ON_TIME", "TIME", { init: "T#500ms", comment: "Lamp on" }),
    vin("OFF_TIME", "TIME", { init: "T#500ms", comment: "Lamp off" }),
    vout("LAMP", "BOOL", { address: "%QX0.0", comment: "Flashing lamp" }),
    v("T_OFF", "TON", "VAR", { comment: "Dark phase" }),
    v("T_ON", "TON", "VAR", { comment: "Lit phase" }),
    v("CYCLE_END", "BOOL", "VAR", { comment: "Lit phase over: restart" })
  ],
  rungs: [
    rung("Dark phase: after OFF_TIME the lamp goes on (until the lit phase ends)",
      ser(no("ENABLE"), nc("T_ON.Q"), blk("TON", "T_OFF", { pins: { PT: "OFF_TIME" } })), coil("LAMP")),
    rung("Lit phase: after ON_TIME, T_OFF restarts (rung 1 opens for one scan)",
      ser(no("LAMP"), blk("TON", "T_ON", { pins: { PT: "ON_TIME" } })), coil("CYCLE_END"))
  ]
});

// ------------------------------------------------------------------ B06
write("B06_STAIRWAY_LIGHT.ld.json", {
  program: "B06_STAIRWAY_LIGHT",
  comment: `${ORIGIN} Stairway light: either push button switches the light on; an off-delay timer (TOF) keeps it on for LIGHT_TIME after the button is released. Pressing again restarts the time.`,
  variables: [
    vin("PB_DOWN", "BOOL", { address: "%IX0.0", comment: "Push button downstairs" }),
    vin("PB_UP", "BOOL", { address: "%IX0.1", comment: "Push button upstairs" }),
    vin("LIGHT_TIME", "TIME", { init: "T#30s", comment: "Light stays on after release" }),
    vout("LIGHT", "BOOL", { address: "%QX0.0", comment: "Stairway light" }),
    v("T_LIGHT", "TOF", "VAR", { comment: "Off delay" })
  ],
  rungs: [
    rung("Either button, then the off delay",
      ser(par(no("PB_DOWN"), no("PB_UP")), blk("TOF", "T_LIGHT", { pins: { PT: "LIGHT_TIME" } })), coil("LIGHT"))
  ]
});

// ------------------------------------------------------------------ B07
write("B07_TRAFFIC_LIGHT.ld.json", {
  program: "B07_TRAFFIC_LIGHT",
  comment: `${ORIGIN} Traffic light: one cycle timer (14 s) restarts itself; compare boxes on its elapsed time pick the lamps: red 0-5 s, red and amber 5-7 s, green 7-12 s, amber 12-14 s.`,
  variables: [
    vin("RUN", "BOOL", { address: "%IX0.0", comment: "Traffic light on" }),
    vout("RED", "BOOL", { address: "%QX0.0" }),
    vout("AMBER", "BOOL", { address: "%QX0.1" }),
    vout("GREEN", "BOOL", { address: "%QX0.2" }),
    v("T_CYCLE", "TON", "VAR", { comment: "Cycle timer" }),
    v("CYCLE_DONE", "BOOL", "VAR", { comment: "Cycle over: the timer restarts" })
  ],
  rungs: [
    rung("Cycle timer, restarted for one scan when it runs out",
      ser(no("RUN"), nc("CYCLE_DONE"), blk("TON", "T_CYCLE", { pins: { PT: "T#14s" } })), coil("CYCLE_DONE")),
    rung("Red: 0 to 7 s (alone, then with amber)", ser(no("RUN"), cmp("LT", "T_CYCLE.ET", "T#7s")), coil("RED")),
    rung("Amber: 5 to 7 s with red, 12 to 14 s alone",
      ser(no("RUN"), par(ser(cmp("GE", "T_CYCLE.ET", "T#5s"), cmp("LT", "T_CYCLE.ET", "T#7s")), cmp("GE", "T_CYCLE.ET", "T#12s"))),
      coil("AMBER")),
    rung("Green: 7 to 12 s", ser(no("RUN"), cmp("GE", "T_CYCLE.ET", "T#7s"), cmp("LT", "T_CYCLE.ET", "T#12s")), coil("GREEN"))
  ]
});

// ------------------------------------------------------------------ B08
write("B08_PARTS_COUNTER.ld.json", {
  program: "B08_PARTS_COUNTER",
  comment: `${ORIGIN} Counters: an up counter (CTU) counts parts and signals a full batch; an up / down counter (CTUD) counts cars in a car park and signals FULL; FREE while places are left. RESET clears both.`,
  variables: [
    vin("PART", "BOOL", { address: "%IX0.0", comment: "Part sensor" }),
    vin("RESET", "BOOL", { address: "%IX0.1", comment: "Reset both counters" }),
    vin("CAR_IN", "BOOL", { address: "%IX0.2", comment: "Car at the entry" }),
    vin("CAR_OUT", "BOOL", { address: "%IX0.3", comment: "Car at the exit" }),
    vin("BATCH_SIZE", "INT", { init: "10", comment: "Parts per batch" }),
    vin("CAPACITY", "INT", { init: "5", comment: "Places in the car park" }),
    vout("BATCH_DONE", "BOOL", { address: "%QX0.0", comment: "Batch complete" }),
    vout("FULL", "BOOL", { address: "%QX0.1", comment: "Car park full" }),
    vout("FREE", "BOOL", { address: "%QX0.2", comment: "Places left" }),
    vout("PARTS", "INT", { comment: "Parts counted" }),
    vout("CARS", "INT", { comment: "Cars inside" }),
    v("C_PARTS", "CTU", "VAR"),
    v("C_CARS", "CTUD", "VAR")
  ],
  rungs: [
    rung("Parts counter: counts the rising edges of PART",
      ser(no("PART"), blk("CTU", "C_PARTS", { pins: { R: "RESET", PV: "BATCH_SIZE" }, outs: { CV: "PARTS" } })), coil("BATCH_DONE")),
    rung("Car park: up at the entry, down at the exit; QU when CAPACITY is reached",
      ser(no("CAR_IN"), blk("CTUD", "C_CARS", { pins: { CD: "CAR_OUT", R: "RESET", PV: "CAPACITY" }, outs: { CV: "CARS" } })), coil("FULL")),
    rung("Places left", cmp("LT", "CARS", "CAPACITY"), coil("FREE"))
  ]
});

// ------------------------------------------------------------------ B09
write("B09_TANK_LEVEL.ld.json", {
  program: "B09_TANK_LEVEL",
  comment: `${ORIGIN} Tank level with hysteresis: in AUTO the fill pump starts below LOW_SP and stops above HIGH_SP (an SR latch holds it in between); a high-high level gives an alarm. LEVEL is the raw analog input, 0..4095 (12-bit ADC).`,
  variables: [
    vin("AUTO", "BOOL", { address: "%IX0.0", comment: "Automatic mode" }),
    vin("LEVEL", "INT", { address: "%IW2", comment: "Tank level, raw 0..4095" }),
    vin("LOW_SP", "INT", { init: "1200", comment: "Start filling below" }),
    vin("HIGH_SP", "INT", { init: "2900", comment: "Stop filling above" }),
    vin("ALARM_SP", "INT", { init: "3700", comment: "High-high alarm at" }),
    vout("PUMP", "BOOL", { address: "%QX0.0", comment: "Fill pump" }),
    vout("HIGH_ALARM", "BOOL", { address: "%QX0.1", comment: "High-high level" }),
    v("START_REQ", "BOOL"), v("STOP_REQ", "BOOL"),
    v("FILL", "SR", "VAR", { comment: "Pump latch" })
  ],
  rungs: [
    rung("Start request: AUTO and level below LOW_SP", ser(no("AUTO"), cmp("LT", "LEVEL", "LOW_SP")), coil("START_REQ")),
    rung("Stop request: not AUTO, or level above HIGH_SP", par(nc("AUTO"), cmp("GT", "LEVEL", "HIGH_SP")), coil("STOP_REQ")),
    rung("Pump latch: set by the start request, reset by the stop request",
      ser(no("START_REQ"), blk("SR", "FILL", { pins: { R: "STOP_REQ" } })), coil("PUMP")),
    rung("High-high alarm", cmp("GE", "LEVEL", "ALARM_SP"), coil("HIGH_ALARM"))
  ]
});

// ------------------------------------------------------------------ B10
write("B10_PUMP_ALTERNATION.ld.json", {
  program: "B10_PUMP_ALTERNATION",
  comment: `${ORIGIN} Duty / standby pumps: the lead pump runs on demand; at the end of each demand (F_TRIG) the lead changes (RS latch), so both pumps wear evenly. If the lead pump has a fault, the other one runs.`,
  variables: [
    vin("DEMAND", "BOOL", { address: "%IX0.0", comment: "Pressure low: a pump is needed" }),
    vin("FAULT_1", "BOOL", { address: "%IX0.1", comment: "Pump 1 fault" }),
    vin("FAULT_2", "BOOL", { address: "%IX0.2", comment: "Pump 2 fault" }),
    vout("PUMP_1", "BOOL", { address: "%QX0.0" }),
    vout("PUMP_2", "BOOL", { address: "%QX0.1" }),
    vout("LEAD_2", "BOOL", { comment: "Pump 2 is the lead pump" }),
    v("DEMAND_END", "BOOL"), v("SET_2", "BOOL"), v("RESET_2", "BOOL"),
    v("DEMAND_FALL", "F_TRIG", "VAR"),
    v("ALTERNATE", "RS", "VAR", { comment: "Lead pump latch" })
  ],
  rungs: [
    rung("End of a demand (falling edge)", ser(no("DEMAND"), blk("F_TRIG", "DEMAND_FALL")), coil("DEMAND_END")),
    rung("Change over to pump 2 when pump 1 was the lead", ser(no("DEMAND_END"), nc("LEAD_2")), coil("SET_2")),
    rung("Change back to pump 1 when pump 2 was the lead", ser(no("DEMAND_END"), no("LEAD_2")), coil("RESET_2")),
    rung("Lead pump latch", ser(no("SET_2"), blk("RS", "ALTERNATE", { pins: { R1: "RESET_2" } })), coil("LEAD_2")),
    rung("Pump 1: lead, or standby for a faulty pump 2",
      ser(no("DEMAND"), nc("FAULT_1"), par(nc("LEAD_2"), no("FAULT_2"))), coil("PUMP_1")),
    rung("Pump 2: lead, or standby for a faulty pump 1",
      ser(no("DEMAND"), nc("FAULT_2"), par(no("LEAD_2"), no("FAULT_1"))), coil("PUMP_2"))
  ]
});

// ------------------------------------------------------------------ B11
write("B11_ALARM_ACK.ld.json", {
  program: "B11_ALARM_ACK",
  comment: `${ORIGIN} Alarm with acknowledge: a new fault makes the lamp flash and the horn sound; ACK silences the horn and makes the lamp steady while the fault is still there; the lamp goes out when the fault is gone and acknowledged.`,
  variables: [
    vin("FAULT", "BOOL", { address: "%IX0.0", comment: "Fault signal" }),
    vin("ACK", "BOOL", { address: "%IX0.1", comment: "Acknowledge push button" }),
    vout("ALARM_LAMP", "BOOL", { address: "%QX0.0" }),
    vout("HORN", "BOOL", { address: "%QX0.1" }),
    v("UNACK", "BOOL", "VAR", { comment: "Alarm not acknowledged yet" }),
    v("FLASH", "BOOL", "VAR", { comment: "1 Hz flash" }),
    v("TICK", "BOOL", "VAR", { comment: "Every 500 ms, for one scan" }),
    v("T_FLASH", "TON", "VAR")
  ],
  rungs: [
    rung("500 ms tick (the timer restarts itself)", ser(nc("TICK"), blk("TON", "T_FLASH", { pins: { PT: "T#500ms" } })), coil("TICK")),
    rung("Flash: toggles on each tick", par(ser(no("TICK"), nc("FLASH")), ser(nc("TICK"), no("FLASH"))), coil("FLASH")),
    rung("A new fault is unacknowledged", pc("FAULT"), set("UNACK")),
    rung("ACK acknowledges", no("ACK"), reset("UNACK")),
    rung("Lamp: flashing until acknowledged, then steady while the fault lasts",
      par(ser(no("UNACK"), no("FLASH")), ser(nc("UNACK"), no("FAULT"))), coil("ALARM_LAMP")),
    rung("Horn until acknowledged", no("UNACK"), coil("HORN"))
  ]
});

// ------------------------------------------------------------------ B12
write("B12_ANALOG_SCALING.ld.json", {
  program: "B12_ANALOG_SCALING",
  comment: `${ORIGIN} Analog scaling: a raw input of 0..4095 (the 12-bit ADC of the board) becomes 0.0..100.0 % with a chain of function boxes (INT_TO_REAL, MUL, DIV, LIMIT) wired by @ wires; compare boxes give low and high alarms.`,
  variables: [
    vin("RAW", "INT", { address: "%IW2", comment: "Analog input, 0..4095" }),
    vin("LOW_SP", "REAL", { init: "10.0", comment: "Low alarm below, %" }),
    vin("HIGH_SP", "REAL", { init: "90.0", comment: "High alarm above, %" }),
    vout("PERCENT", "REAL", { comment: "Scaled value, %" }),
    vout("LOW_ALARM", "BOOL", { address: "%QX0.0" }),
    vout("HIGH_ALARM", "BOOL", { address: "%QX0.1" }),
    vout("SCALED_OK", "BOOL", { comment: "The scaling ran (ENO of the chain)" })
  ],
  rungs: [
    rung("PERCENT := LIMIT(0, REAL(RAW) * 100 / 4095, 100)",
      ser(call("INT_TO_REAL", { IN: "RAW" }, { id: "s1" }),
        call("MUL", { IN1: "@s1", IN2: "100.0" }, { id: "s2" }),
        call("DIV", { IN1: "@s2", IN2: "4095.0" }, { id: "s3" }),
        call("LIMIT", { MN: "0.0", IN: "@s3", MX: "100.0" }, { id: "s4", out: "PERCENT" })),
      coil("SCALED_OK")),
    rung("Low alarm", cmp("LT", "PERCENT", "LOW_SP"), coil("LOW_ALARM")),
    rung("High alarm", cmp("GT", "PERCENT", "HIGH_SP"), coil("HIGH_ALARM"))
  ]
});

for (const r of results) {
  console.log(`${r.ok ? "OK  " : "FAIL"} ${r.file}${r.ok ? "" : `  ${r.title}`}`);
  for (const e of r.errors) console.log(`       ${e.path}: ${e.message}`);
  for (const e of r.compileErrors || []) console.log(`       compile: ${JSON.stringify(e)}`);
}
if (results.some(r => !r.ok)) process.exitCode = 1;
