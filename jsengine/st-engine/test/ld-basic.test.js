// 100 basic ladder tests (planB-Phase 6, step 6b): one small program each, run in the
// engine with 100 ms scans, or refused by the load checks. Groups:
//   A contacts and coils (12)   B series / parallel (10)   C compare (8)
//   D outputs (8)               E standard blocks (20)     F function boxes (12)
//   G variables and data (10)   H refusals (20)
// Run: node --test test/ld-basic.test.js
// The programs can be written out as .ld.json files: node tools/ladder-basic-export.js
// (tests/TEST03). It runs this file with LD_BASIC_EXPORT set to a file name; each
// program a test uses is then also appended to that file as one JSON line.
const nodeTest = require("node:test");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { VirtualMachine } = require("../engine-js/vm");
const check = require("../web-ide/ladder/ld-check");

// ------------------------------------------------------------- building programs

// "NAME:TYPE[=init][@address]" -> variable; %I addresses are inputs, %Q outputs.
function variable(spec) {
  const m = /^([A-Za-z_]\w*):([^=@]+?)(?:=([^@]*))?(?:@(%\S+))?$/.exec(spec);
  if (!m) throw new Error(`bad variable spec ${spec}`);
  const v = { name: m[1], type: m[2].trim(), section: "VAR" };
  if (m[3] !== undefined) v.init = m[3];
  if (m[4]) {
    v.address = m[4];
    v.section = /^%I/.test(m[4]) ? "VAR_INPUT" : /^%Q/.test(m[4]) ? "VAR_OUTPUT" : "VAR";
  }
  return v;
}

const no = name => ({ contact: "NO", var: name });
const nc = name => ({ contact: "NC", var: name });
const pc = name => ({ contact: "P", var: name });
const ne = name => ({ contact: "N", var: name });
const ser = (...items) => ({ series: items });
const par = (...items) => ({ parallel: items });
const cmp = (op, left, right) => ({ compare: op, left, right });
const expr = text => ({ expr: text });
const blk = (block, instance, extra) => Object.assign({ block, instance }, extra || {});
const call = (fn, args, extra) => Object.assign({ call: fn, args }, extra || {});
const coil = (name, kind) => ({ coil: kind || "normal", var: name });
const neg = name => coil(name, "negated");
const set = name => coil(name, "set");
const reset = name => coil(name, "reset");
const move = (src, to) => ({ move: src, to });
const func = (fn, args, out) => ({ func: fn, args, out });
const exec = text => ({ execute: text });
const rung = (logic, ...outputs) => ({ logic, outputs });

function program(vars, rungs, extra) {
  let n = 0, r = 0, o = 0;
  const node = x => {
    if (!x) return x;
    const out = Object.assign({ id: x.id || `n${++n}` }, x);
    for (const k of ["series", "parallel"]) if (out[k]) out[k] = out[k].map(node);
    return out;
  };
  const doc = Object.assign({ format: "st-ide-ladder", version: 2, program: "T",
    variables: vars.map(variable),
    rungs: rungs.map(g => Object.assign({ id: g.id || `r${++r}` }, g, {
      logic: node(g.logic), outputs: g.outputs.map(x => Object.assign({ id: x.id || `o${++o}` }, x)) })) }, extra || {});
  for (const p of doc.pous || []) {
    if (p.rungs) p.rungs = p.rungs.map(g => Object.assign({ id: `r${++r}` }, g, {
      logic: node(g.logic), outputs: g.outputs.map(x => Object.assign({ id: `o${++o}` }, x)) }));
  }
  return doc;
}

// ------------------------------------------------------------------ export hook

const EXPORT = process.env.LD_BASIC_EXPORT;
let current = "";
const test = (name, fn) => nodeTest(name, () => { current = name; return fn(); });
function record(entry) {
  if (EXPORT) fs.appendFileSync(EXPORT, JSON.stringify(Object.assign({ test: current }, entry)) + "\n");
}

// ------------------------------------------------------------------ running them

// info: what the test does with the program (for the export only).
function plc(doc, info) {
  record(Object.assign({ doc }, info || {}));
  const r = check.checkObject(JSON.parse(JSON.stringify(doc)));
  assert.equal(r.ok, true, check.formatErrors(r.errors || []));
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  const vm = new VirtualMachine(r.compile.generated.st);
  const address = new Map(r.project.variables.filter(v => v.address).map(v => [v.name, v.address]));
  let now = 0;
  const p = {
    st: r.compile.generated.st,
    set(values) {
      for (const k of Object.keys(values || {})) {
        if (address.has(k)) vm.image.set(address.get(k), values[k]);
        else vm.set(k, values[k]);
      }
      return p;
    },
    run(ms, values) {
      p.set(values);
      for (let t = 0; t < (ms || 100); t += 100) { vm.scan({}, { now }); now += 100; }
      return p;
    },
    get: name => (address.has(name) ? vm.image.get(address.get(name)) : vm.get(name))
  };
  return p;
}

// steps: [inputs, ms, expected] or [inputs, expected] (one scan). Checks after each step.
function behaves(doc, steps) {
  const p = plc(doc, { steps });
  steps.forEach((step, i) => {
    const [inputs, ms, expected] = step.length === 2 ? [step[0], 100, step[1]] : step;
    p.run(ms, inputs);
    for (const k of Object.keys(expected)) {
      const got = p.get(k);
      const want = expected[k];
      if (typeof want === "number" && typeof got === "number" && !Number.isInteger(want)) {
        assert.ok(Math.abs(got - want) < 1e-6, `step ${i + 1}: ${k} = ${got}, expected ${want}`);
      } else {
        assert.deepEqual(got, want, `step ${i + 1}: ${k}`);
      }
    }
  });
  return p;
}

// Every combination of the BOOL inputs: the coil must equal fn(values).
function truthTable(doc, inputs, output, fn) {
  const p = plc(doc, { table: { inputs, output, fn: fn.toString() } });
  for (let bits = 0; bits < 1 << inputs.length; bits++) {
    const values = {};
    inputs.forEach((name, i) => { values[name] = Boolean(bits & (1 << i)); });
    p.run(100, values);
    assert.equal(p.get(output), fn(values), JSON.stringify(values));
  }
}

// The load checks refuse the document with an error at a path matching `path`
// (and a message matching `message`), or the generated ST does not compile.
function refused(doc, path, message) {
  record({ doc, refused: { path: path.source, message: message ? message.source : null } });
  const r = check.checkObject(JSON.parse(JSON.stringify(doc)));
  const errors = r.ok ? (r.runnable ? [] : r.compile.errors) : r.errors;
  assert.ok(errors.length > 0, "expected a refusal, the file was accepted");
  const hit = errors.find(e => path.test(e.path || "") && (!message || message.test(e.message)));
  assert.ok(hit, `no error at ${path} ${message || ""}; got ${check.formatErrors(errors)}`);
}

const T = true, F = false;

// ============================================================ A contacts and coils (12)

test("A01 NO contact passes power when its variable is TRUE", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), coil("Y"))]), [[{ A: T }, { Y: T }]]));
test("A02 NO contact blocks power when its variable is FALSE", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), coil("Y"))]), [[{ A: T }, { Y: T }], [{ A: F }, { Y: F }]]));
test("A03 NC contact passes power when its variable is FALSE", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(nc("A"), coil("Y"))]), [[{ A: F }, { Y: T }]]));
test("A04 NC contact blocks power when its variable is TRUE", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(nc("A"), coil("Y"))]), [[{ A: T }, { Y: F }]]));
test("A05 P contact passes power for exactly one scan on a rising edge", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(pc("A"), coil("Y"))]),
    [[{ A: F }, { Y: F }], [{ A: T }, { Y: T }], [{}, { Y: F }], [{}, { Y: F }]]));
test("A06 P contact: holding or releasing gives no pulse, a new press does", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(pc("A"), coil("Y"))]),
    [[{ A: T }, { Y: T }], [{}, 500, { Y: F }], [{ A: F }, { Y: F }], [{ A: T }, { Y: T }]]));
test("A07 N contact passes power for one scan on a falling edge", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(ne("A"), coil("Y"))]),
    [[{ A: T }, { Y: F }], [{ A: F }, { Y: T }], [{}, { Y: F }]]));
test("A08 normal coil follows the rung power both ways", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), coil("Y"))]),
    [[{ A: T }, { Y: T }], [{ A: F }, { Y: F }], [{ A: T }, { Y: T }]]));
test("A09 negated coil is the inverse of the rung power", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), neg("Y"))]), [[{ A: T }, { Y: F }], [{ A: F }, { Y: T }]]));
test("A10 set coil latches TRUE and keeps it without power", () =>
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), set("Y"))]),
    [[{ A: F }, { Y: F }], [{ A: T }, { Y: T }], [{ A: F }, 500, { Y: T }]]));
test("A11 reset coil clears and keeps it cleared", () =>
  behaves(program(["S:BOOL", "R:BOOL", "Y:BOOL"], [rung(no("S"), set("Y")), rung(no("R"), reset("Y"))]),
    [[{ S: T }, { Y: T }], [{ S: F, R: T }, { Y: F }], [{ R: F }, 300, { Y: F }]]));
test("A12 set and reset in the same scan: the later rung wins", () => {
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), set("Y")), rung(no("A"), reset("Y"))]), [[{ A: T }, { Y: F }]]);
  behaves(program(["A:BOOL", "Y:BOOL"], [rung(no("A"), reset("Y")), rung(no("A"), set("Y"))]), [[{ A: T }, { Y: T }]]);
});

// ============================================================ B series / parallel (10)

test("B01 series of three contacts is AND", () =>
  truthTable(program(["A:BOOL", "B:BOOL", "C:BOOL", "Y:BOOL"], [rung(ser(no("A"), no("B"), no("C")), coil("Y"))]),
    ["A", "B", "C"], "Y", v => v.A && v.B && v.C));
test("B02 parallel of three branches is OR", () =>
  truthTable(program(["A:BOOL", "B:BOOL", "C:BOOL", "Y:BOOL"], [rung(par(no("A"), no("B"), no("C")), coil("Y"))]),
    ["A", "B", "C"], "Y", v => v.A || v.B || v.C));
test("B03 series inside parallel: (A AND B) OR C", () =>
  truthTable(program(["A:BOOL", "B:BOOL", "C:BOOL", "Y:BOOL"], [rung(par(ser(no("A"), no("B")), no("C")), coil("Y"))]),
    ["A", "B", "C"], "Y", v => (v.A && v.B) || v.C));
test("B04 parallel inside series: A AND (B OR NOT C)", () =>
  truthTable(program(["A:BOOL", "B:BOOL", "C:BOOL", "Y:BOOL"], [rung(ser(no("A"), par(no("B"), nc("C"))), coil("Y"))]),
    ["A", "B", "C"], "Y", v => v.A && (v.B || !v.C)));
test("B05 three levels deep: A AND ((B AND NOT C) OR (D AND (E OR NOT A)))", () =>
  truthTable(program(["A:BOOL", "B:BOOL", "C:BOOL", "D:BOOL", "E:BOOL", "Y:BOOL"],
    [rung(ser(no("A"), par(ser(no("B"), nc("C")), ser(no("D"), par(no("E"), nc("A"))))), coil("Y"))]),
  ["A", "B", "C", "D", "E"], "Y", v => v.A && ((v.B && !v.C) || (v.D && (v.E || !v.A)))));
test("B06 a rung without logic is always powered", () =>
  behaves(program(["Y:BOOL", "N:INT"], [rung(null, coil("Y"), move("7", "N"))]), [[{}, { Y: T, N: 7 }]]));
test("B07 one rung, several outputs: all get the same power", () =>
  behaves(program(["A:BOOL", "Y1:BOOL", "Y2:BOOL", "Y3:BOOL"], [rung(no("A"), coil("Y1"), neg("Y2"), set("Y3"))]),
    [[{ A: T }, { Y1: T, Y2: F, Y3: T }], [{ A: F }, { Y1: F, Y2: T, Y3: T }]]));
test("B08 a later rung sees what an earlier rung wrote in the same scan", () =>
  behaves(program(["A:BOOL", "M:BOOL", "Y:BOOL"], [rung(no("A"), coil("M")), rung(no("M"), coil("Y"))]), [[{ A: T }, { M: T, Y: T }]]));
test("B09 an earlier rung sees a later rung's value one scan late", () =>
  behaves(program(["A:BOOL", "M:BOOL", "Y:BOOL"], [rung(no("M"), coil("Y")), rung(no("A"), coil("M"))]),
    [[{ A: T }, { M: T, Y: F }], [{}, { Y: T }]]));
test("B10 seal-in: an output's own contact in parallel keeps it on", () =>
  behaves(program(["S:BOOL", "X:BOOL", "Y:BOOL"], [rung(ser(par(no("S"), no("Y")), nc("X")), coil("Y"))]),
    [[{ S: T }, { Y: T }], [{ S: F }, 300, { Y: T }], [{ X: T }, { Y: F }], [{ X: F }, { Y: F }]]));

// ============================================================ C compare (8)

const cmpProg = (op, type, a, b) => program([`A:${type}=${a}`, `B:${type}=${b}`, "Y:BOOL"], [rung(cmp(op, "A", "B"), coil("Y"))]);
const cmpCase = (op, pairs) => () => pairs.forEach(([a, b, want]) =>
  behaves(cmpProg(op, "INT", a, b), [[{}, { Y: want }]]));
test("C01 GT on INT", cmpCase("GT", [[3, 2, T], [2, 2, F], [-1, 2, F]]));
test("C02 GE on INT", cmpCase("GE", [[3, 2, T], [2, 2, T], [1, 2, F]]));
test("C03 EQ on INT", cmpCase("EQ", [[2, 2, T], [2, 3, F], [-5, -5, T]]));
test("C04 NE on INT", cmpCase("NE", [[2, 3, T], [2, 2, F]]));
test("C05 LT on INT", cmpCase("LT", [[1, 2, T], [2, 2, F], [3, 2, F]]));
test("C06 LE on INT", cmpCase("LE", [[1, 2, T], [2, 2, T], [3, 2, F]]));
test("C07 compare on REAL, with a literal", () =>
  behaves(program(["X:REAL", "Y:BOOL"], [rung(cmp("GT", "X", "2.5"), coil("Y"))]),
    [[{ X: 2.5 }, { Y: F }], [{ X: 2.51 }, { Y: T }]]));
test("C08 compare on TIME, a block output against a literal", () =>
  behaves(program(["A:BOOL", "T1:TON", "Q:BOOL", "Y:BOOL"],
    [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#10s" } })), coil("Q")), rung(cmp("GE", "T1.ET", "T#1s"), coil("Y"))]),
  [[{ A: T }, 500, { Y: F }], [{}, 600, { Y: T }]]));

// ============================================================ D outputs (8)

test("D01 move copies a literal when the rung is powered", () =>
  behaves(program(["A:BOOL", "N:INT"], [rung(no("A"), move("42", "N"))]), [[{ A: F }, { N: 0 }], [{ A: T }, { N: 42 }]]));
test("D02 move does nothing without power: the target keeps its value", () =>
  behaves(program(["A:BOOL", "S:INT", "N:INT"], [rung(no("A"), move("S", "N"))]),
    [[{ A: T, S: 5 }, { N: 5 }], [{ A: F, S: 9 }, { N: 5 }]]));
test("D03 move copies a variable to a variable of another type that fits", () =>
  behaves(program(["S:INT=7", "N:DINT"], [rung(null, move("S", "N"))]), [[{}, { N: 7 }]]));
test("D04 function output: N := MAX(A, B, C) when powered", () =>
  behaves(program(["E:BOOL", "A:INT=3", "B:INT=9", "C:INT=5", "N:INT"], [rung(no("E"), func("MAX", ["A", "B", "C"], "N"))]),
    [[{ E: F }, { N: 0 }], [{ E: T }, { N: 9 }]]));
test("D05 function output is not evaluated without power", () =>
  behaves(program(["E:BOOL", "A:INT=1", "N:INT"], [rung(no("E"), func("ADD", ["N", "A"], "N"))]),
    [[{ E: T }, 300, { N: 3 }], [{ E: F }, 300, { N: 3 }]]));
test("D06 execute box runs its ST statements while powered", () =>
  behaves(program(["E:BOOL", "N:INT", "M:INT"], [rung(no("E"), exec("N := N + 1;\nM := N * 2;"))]),
    [[{ E: T }, 300, { N: 3, M: 6 }]]));
test("D07 execute box does not run without power", () =>
  behaves(program(["E:BOOL", "N:INT"], [rung(no("E"), exec("N := N + 1;"))]), [[{ E: F }, 500, { N: 0 }]]));
test("D08 ST condition box passes power when its expression is TRUE", () =>
  behaves(program(["A:BOOL", "N:INT", "Y:BOOL"], [rung(ser(no("A"), expr("N > 3 AND N < 10")), coil("Y"))]),
    [[{ A: T, N: 5 }, { Y: T }], [{ N: 12 }, { Y: F }], [{ N: 4, A: F }, { Y: F }]]));

// ============================================================ E standard blocks (20)

const tonProg = program(["A:BOOL", "T1:TON", "Y:BOOL"], [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#1s" } })), coil("Y"))]);
test("E01 TON: Q after PT of continuous IN", () =>
  behaves(tonProg, [[{ A: T }, 900, { Y: F }], [{}, 200, { Y: T, "T1.ET": 1000 }]]));
test("E02 TON: IN FALSE resets Q and ET; a short pulse never sets Q", () =>
  behaves(tonProg, [[{ A: T }, 1200, { Y: T }], [{ A: F }, { Y: F, "T1.ET": 0 }], [{ A: T }, 500, { Y: F }], [{ A: F }, 1000, { Y: F }]]));
const tofProg = program(["A:BOOL", "T1:TOF", "Y:BOOL"], [rung(ser(no("A"), blk("TOF", "T1", { pins: { PT: "T#1s" } })), coil("Y"))]);
test("E03 TOF: Q follows IN on at once", () => behaves(tofProg, [[{ A: F }, { Y: F }], [{ A: T }, { Y: T }]]));
test("E04 TOF: Q stays on for PT after IN goes off", () =>
  behaves(tofProg, [[{ A: T }, { Y: T }], [{ A: F }, 900, { Y: T }], [{}, 200, { Y: F }]]));
const tpProg = program(["A:BOOL", "T1:TP", "Y:BOOL"], [rung(ser(no("A"), blk("TP", "T1", { pins: { PT: "T#1s" } })), coil("Y"))]);
test("E05 TP: a rising edge gives a pulse of exactly PT, even if IN drops", () =>
  behaves(tpProg, [[{ A: T }, { Y: T }], [{ A: F }, 800, { Y: T }], [{}, 200, { Y: F }]]));
test("E06 TP: a new edge during the pulse does not extend it", () =>
  behaves(tpProg, [[{ A: T }, 500, { Y: T }], [{ A: F }, { Y: T }], [{ A: T }, 300, { Y: T }], [{}, 200, { Y: F }]]));
const rtProg = program(["A:BOOL", "R1:R_TRIG", "Y:BOOL"], [rung(ser(no("A"), blk("R_TRIG", "R1")), coil("Y"))]);
test("E07 R_TRIG: Q for one scan on CLK rising", () => behaves(rtProg, [[{ A: T }, { Y: T }], [{}, { Y: F }]]));
test("E08 R_TRIG: no Q on CLK falling or steady", () => behaves(rtProg, [[{ A: T }, { Y: T }], [{}, 300, { Y: F }], [{ A: F }, { Y: F }]]));
const ftProg = program(["A:BOOL", "F1:F_TRIG", "Y:BOOL"], [rung(ser(no("A"), blk("F_TRIG", "F1")), coil("Y"))]);
test("E09 F_TRIG: Q for one scan on CLK falling", () => behaves(ftProg, [[{ A: T }, { Y: F }], [{ A: F }, { Y: T }], [{}, { Y: F }]]));
test("E10 F_TRIG: no Q on CLK rising", () => behaves(ftProg, [[{ A: F }, { Y: F }], [{ A: T }, { Y: F }], [{}, { Y: F }]]));
const ctuProg = program(["A:BOOL", "R:BOOL", "C1:CTU", "N:INT", "Y:BOOL"],
  [rung(ser(no("A"), blk("CTU", "C1", { pins: { R: "R", PV: "3" }, outs: { CV: "N" } })), coil("Y"))]);
test("E11 CTU: counts rising edges only; Q at PV", () =>
  behaves(ctuProg, [[{ A: T }, 300, { N: 1, Y: F }], [{ A: F }, { N: 1 }], [{ A: T }, { N: 2 }], [{ A: F }, {}], [{ A: T }, { N: 3, Y: T }]]));
test("E12 CTU: R clears CV and Q", () =>
  behaves(ctuProg, [[{ A: T }, {}], [{ A: F }, {}], [{ A: T }, {}], [{ A: F }, {}], [{ A: T }, { N: 3, Y: T }], [{ R: T }, { N: 0, Y: F }]]));
const ctdProg = program(["A:BOOL", "L:BOOL", "C1:CTD", "N:INT", "Y:BOOL"],
  [rung(ser(no("A"), blk("CTD", "C1", { pins: { LD: "L", PV: "2" }, outs: { CV: "N" } })), coil("Y"))]);
test("E13 CTD: LD loads PV into CV", () => behaves(ctdProg, [[{ L: T }, { N: 2, Y: F }], [{ L: F }, { N: 2 }]]));
test("E14 CTD: counts down on rising edges; Q at 0", () =>
  behaves(ctdProg, [[{ L: T }, {}], [{ L: F }, {}], [{ A: T }, { N: 1, Y: F }], [{ A: F }, {}], [{ A: T }, { N: 0, Y: T }]]));
const ctudProg = program(["U:BOOL", "D:BOOL", "R:BOOL", "C1:CTUD", "N:INT", "QU:BOOL", "QD:BOOL"],
  [rung(ser(no("U"), blk("CTUD", "C1", { pins: { CD: "D", R: "R", PV: "2" }, outs: { CV: "N", QD: "QD" } })), coil("QU"))]);
test("E15 CTUD: up and down edges; QU at PV", () =>
  behaves(ctudProg, [[{ U: T }, { N: 1 }], [{ U: F }, {}], [{ U: T }, { N: 2, QU: T, QD: F }], [{ U: F, D: T }, { N: 1, QU: F }]]));
test("E16 CTUD: QD at 0, R clears", () =>
  behaves(ctudProg, [[{}, { N: 0, QD: T }], [{ U: T }, { N: 1, QD: F }], [{ R: T, U: F }, { N: 0, QD: T }]]));
const srProg = program(["S:BOOL", "R:BOOL", "L1:SR", "Y:BOOL"], [rung(ser(no("S"), blk("SR", "L1", { pins: { R: "R" } })), coil("Y"))]);
test("E17 SR: set latches, reset clears", () =>
  behaves(srProg, [[{ S: T }, { Y: T }], [{ S: F }, 300, { Y: T }], [{ R: T }, { Y: F }], [{ R: F }, { Y: F }]]));
test("E18 SR: set wins when both are TRUE", () => behaves(srProg, [[{ S: T, R: T }, { Y: T }]]));
const rsProg = program(["S:BOOL", "R:BOOL", "L1:RS", "Y:BOOL"], [rung(ser(no("S"), blk("RS", "L1", { pins: { R1: "R" } })), coil("Y"))]);
test("E19 RS: set latches, reset clears", () =>
  behaves(rsProg, [[{ S: T }, { Y: T }], [{ S: F }, 300, { Y: T }], [{ R: T }, { Y: F }]]));
test("E20 RS: reset wins when both are TRUE", () => behaves(rsProg, [[{ S: T }, { Y: T }], [{ S: T, R: T }, { Y: F }]]));

// ============================================================ F function boxes (12)

test("F01 ADD box: result into its out variable while EN is TRUE", () =>
  behaves(program(["E:BOOL", "A:INT=2", "B:INT=3", "N:INT", "Y:BOOL"],
    [rung(ser(no("E"), call("ADD", { IN1: "A", IN2: "B" }, { out: "N" })), coil("Y"))]),
  [[{ E: F }, { N: 0, Y: F }], [{ E: T }, { N: 5, Y: T }]]));
test("F02 EN FALSE: the box does not run, out keeps its value, ENO is FALSE", () =>
  behaves(program(["E:BOOL", "A:INT=2", "N:INT=9", "Y:BOOL"], [rung(ser(no("E"), call("ADD", { IN1: "A", IN2: "1" }, { out: "N" })), coil("Y"))]),
    [[{ E: F }, { N: 9, Y: F }], [{ E: T }, { N: 3, Y: T }]]));
test("F03 a box's result into one of its own inputs: N := N + 1 each scan", () =>
  behaves(program(["E:BOOL", "N:INT", "Y:BOOL"], [rung(ser(no("E"), call("ADD", { IN1: "N", IN2: "1" }, { out: "N" })), coil("Y"))]),
    [[{ E: T }, 500, { N: 5 }]]));
test("F04 @ wires chain boxes: (A + B) * C", () =>
  behaves(program(["A:INT=2", "B:INT=3", "C:INT=4", "N:INT", "Y:BOOL"],
    [rung(ser(call("ADD", { IN1: "A", IN2: "B" }, { id: "f1" }), call("MUL", { IN1: "@f1", IN2: "C" }, { out: "N" })), coil("Y"))]),
  [[{}, { N: 20, Y: T }]]));
test("F05 extensible box: ADD with four inputs", () =>
  behaves(program(["N:INT", "Y:BOOL"], [rung(call("ADD", { IN1: "1", IN2: "2", IN3: "3", IN4: "4" }, { out: "N" }), coil("Y"))]),
    [[{}, { N: 10 }]]));
test("F06 SEL: G chooses IN0 or IN1", () =>
  behaves(program(["G:BOOL", "N:INT", "Y:BOOL"], [rung(call("SEL", { G: "G", IN0: "10", IN1: "20" }, { out: "N" }), coil("Y"))]),
    [[{ G: F }, { N: 10 }], [{ G: T }, { N: 20 }]]));
test("F07 LIMIT keeps IN between MN and MX", () =>
  behaves(program(["X:INT", "N:INT", "Y:BOOL"], [rung(call("LIMIT", { MN: "0", IN: "X", MX: "100" }, { out: "N" }), coil("Y"))]),
    [[{ X: -5 }, { N: 0 }], [{ X: 50 }, { N: 50 }], [{ X: 500 }, { N: 100 }]]));
test("F08 MUX picks input K", () =>
  behaves(program(["K:INT", "N:INT", "Y:BOOL"], [rung(call("MUX", { K: "K", IN0: "5", IN1: "6", IN2: "7" }, { out: "N" }), coil("Y"))]),
    [[{ K: 0 }, { N: 5 }], [{ K: 2 }, { N: 7 }]]));
test("F09 conversion box INT_TO_REAL, then DIV on REAL", () =>
  behaves(program(["A:INT=7", "R:REAL", "Y:BOOL"],
    [rung(ser(call("INT_TO_REAL", { IN: "A" }, { id: "f1" }), call("DIV", { IN1: "@f1", IN2: "2.0" }, { out: "R" })), coil("Y"))]),
  [[{}, { R: 3.5 }]]));
test("F10 SHL on a WORD", () =>
  behaves(program(["W:WORD=1", "N:WORD", "Y:BOOL"], [rung(call("SHL", { IN: "W", N: "3" }, { out: "N" }), coil("Y"))]), [[{}, { N: 8 }]]));
test("F11 a FUNCTION written in ST, called as a box", () =>
  behaves(program(["A:INT=4", "N:INT", "Y:BOOL"], [rung(call("TWICE", { X: "A" }, { out: "N" }), coil("Y"))], {
    pous: [{ id: "p1", name: "TWICE", kind: "FUNCTION", language: "ST",
      source: "FUNCTION TWICE : INT\nVAR_INPUT X : INT; END_VAR\nTWICE := X * 2;\nEND_FUNCTION" }]
  }), [[{}, { N: 8 }]]));
test("F12 a FUNCTION drawn in ladder, called as a box", () =>
  behaves(program(["A:BOOL", "B:BOOL", "Y:BOOL", "Z:BOOL"], [rung(call("BOTH", { X1: "A", X2: "B" }, { out: "Y" }), coil("Z"))], {
    pous: [{ id: "p1", name: "BOTH", kind: "FUNCTION", language: "LD", returnType: "BOOL",
      variables: [{ name: "X1", type: "BOOL", section: "VAR_INPUT" }, { name: "X2", type: "BOOL", section: "VAR_INPUT" }],
      rungs: [rung(ser(no("X1"), no("X2")), coil("BOTH"))] }]
  }), [[{ A: T, B: F }, { Y: F }], [{ B: T }, { Y: T }]]));

// ============================================================ G variables and data (10)

test("G01 a block output read as a contact elsewhere: T1.Q", () =>
  behaves(program(["A:BOOL", "T1:TON", "M:BOOL", "Y:BOOL"],
    [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#300ms" } })), coil("M")), rung(no("T1.Q"), coil("Y"))]),
  [[{ A: T }, 200, { Y: F }], [{}, 200, { Y: T }]]));
test("G02 array element with a literal subscript, written by move", () =>
  behaves(program(["V:ARRAY[1..3] OF INT", "Y:BOOL"], [rung(null, move("5", "V[2]"))]), [[{}, { "V[2]": 5, "V[1]": 0 }]]));
test("G03 array element with a variable subscript, read by compare", () =>
  behaves(program(["V:ARRAY[0..2] OF INT=[10, 20, 30]", "I:INT", "Y:BOOL"], [rung(cmp("EQ", "V[I]", "20"), coil("Y"))]),
    [[{ I: 0 }, { Y: F }], [{ I: 1 }, { Y: T }]]));
test("G04 a variable subscript out of range stops the PLC", () => {
  const p = plc(program(["V:ARRAY[0..2] OF INT", "I:INT", "Y:BOOL"], [rung(null, move("1", "V[I]"))]),
    { note: "Run, then set I = 5 (Watch tab): the PLC stops with \"Array index 5 out of bounds [0..2]\"." });
  p.run(100);
  p.set({ I: 5 });
  assert.throws(() => p.run(100), /out of bounds/);
});
test("G05 BOOL initial values 0 and 1", () =>
  behaves(program(["A:BOOL=1", "B:BOOL=0", "Y:BOOL"], [rung(ser(no("A"), nc("B")), coil("Y"))]), [[{}, { Y: T }]]));
test("G06 INT, REAL, TIME and STRING initial values", () =>
  behaves(program(["N:INT=-12", "R:REAL=2.5", "D:TIME=T#1m30s", "S:STRING='ok'", "Y:BOOL"], [rung(null, coil("Y"))]),
    [[{}, { N: -12, R: 2.5, D: 90000, S: "ok" }]]));
test("G07 located BOOL input and output", () =>
  behaves(program(["IN0:BOOL@%IX0.0", "OUT0:BOOL@%QX0.0"], [rung(no("IN0"), coil("OUT0"))]),
    [[{ IN0: T }, { OUT0: T }], [{ IN0: F }, { OUT0: F }]]));
test("G08 located analog input word read by a compare", () =>
  behaves(program(["AI:INT@%IW2", "Y:BOOL"], [rung(cmp("GT", "AI", "2000"), coil("Y"))]),
    [[{ AI: 1000 }, { Y: F }], [{ AI: 3000 }, { Y: T }]]));
test("G09 VAR_GLOBAL is usable from a rung", () => {
  const doc = program(["A:BOOL"], [rung(no("A"), coil("G"))]);
  doc.variables.push({ name: "G", type: "BOOL", section: "VAR_GLOBAL" });
  behaves(doc, [[{ A: T }, { G: T }], [{ A: F }, { G: F }]]);
});
test("G10 a block output copied to a variable (outs)", () =>
  behaves(program(["A:BOOL", "T1:TON", "E:TIME", "Y:BOOL"],
    [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#5s" }, outs: { ET: "E" } })), coil("Y"))]),
  [[{ A: T }, 1000, { E: 900 }]]));

// ============================================================ H refusals (20)

test("H01 undeclared variable", () => refused(program(["Y:BOOL"], [rung(no("A"), coil("Y"))]), /logic\.var$/, /undeclared/));
test("H02 a contact on an INT", () => refused(program(["N:INT", "Y:BOOL"], [rung(no("N"), coil("Y"))]), /logic\.var$/, /needs BOOL/));
test("H03 duplicate ids", () => {
  const doc = program(["A:BOOL", "Y:BOOL"], [rung(no("A"), coil("Y")), rung(no("A"), coil("Y"))]);
  doc.rungs[1].id = doc.rungs[0].id;
  refused(doc, /id$/, /duplicate id/);
});
test("H04 a variable declared twice", () => refused(program(["A:BOOL", "A:BOOL", "Y:BOOL"], [rung(no("A"), coil("Y"))]), /variables\[1\]/, /already used/));
test("H05 a user name starting with LD_", () => refused(program(["LD_X:BOOL", "Y:BOOL"], [rung(no("LD_X"), coil("Y"))]), /variables\[0\]\.name/, /LD_/));
test("H06 a keyword as a name", () => refused(program(["END_IF:BOOL", "Y:BOOL"], [rung(null, coil("Y"))]), /variables\[0\]\.name/));
test("H07 an unknown type", () => refused(program(["A:FOO", "Y:BOOL"], [rung(null, coil("Y"))]), /variables\[0\]\.type/, /unknown type/));
test("H08 an address that cannot hold the type", () => refused(program(["N:INT@%IX0.0", "Y:BOOL"], [rung(null, coil("Y"))]), /address/, /cannot hold/));
test("H09 an address on a block instance", () => {
  const doc = program(["T1:TON", "Y:BOOL"], [rung(null, coil("Y"))]);
  doc.variables[0].address = "%MW0";
  refused(doc, /variables\[0\]\.address/, /block instance/);
});
test("H10 a bad initial value", () => refused(program(["N:INT=abc", "Y:BOOL"], [rung(null, coil("Y"))]), /variables\[0\]\.init/));
test("H11 a BOOL initial value other than 0 / 1 / TRUE / FALSE", () => refused(program(["B:BOOL=2", "Y:BOOL"], [rung(null, coil("Y"))]), /variables\[0\]\.init/));
test("H12 writing a block's output from a coil (IEC Table 32: outputs are read only)", () =>
  refused(program(["A:BOOL", "T1:TON", "Y:BOOL"],
    [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#1s" } })), coil("Y")), rung(no("A"), coil("T1.Q"))]), /rungs\[1\]\.outputs\[0\]/));
test("H13 one block instance placed twice", () =>
  refused(program(["A:BOOL", "T1:TON", "Y:BOOL", "Z:BOOL"],
    [rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#1s" } })), coil("Y")),
      rung(ser(no("A"), blk("TON", "T1", { pins: { PT: "T#1s" } })), coil("Z"))]), /instance/, /already placed/));
test("H14 a block instance of another type", () =>
  refused(program(["A:BOOL", "T1:TOF", "Y:BOOL"], [rung(ser(no("A"), blk("TON", "T1")), coil("Y"))]), /instance/, /TOF/));
test("H15 an unknown block", () => refused(program(["A:BOOL", "X1:BOOL", "Y:BOOL"], [rung(ser(no("A"), blk("NOPE", "X1")), coil("Y"))]), /block$/, /unknown block/));
test("H16 an unknown function", () => refused(program(["Y:BOOL"], [rung(call("NOPE", { IN: "1" }), coil("Y"))]), /call$/, /unknown function/));
test("H17 an @ wire to a box later in the rung", () =>
  refused(program(["N:INT", "Y:BOOL"], [rung(ser(call("ADD", { IN1: "@f2", IN2: "1" }, { id: "f1" }), call("ADD", { IN1: "1", IN2: "2" }, { id: "f2", out: "N" })), coil("Y"))]),
    /args\.IN1$/, /earlier/));
test("H18 statements in an ST condition box", () => refused(program(["A:BOOL", "Y:BOOL"], [rung(expr("A; A"), coil("Y"))]), /expr$/, /one condition/));
test("H19 an edge contact inside a FUNCTION (no memory)", () =>
  refused(program(["A:BOOL", "Y:BOOL"], [rung(call("F1", { X: "A" }, { out: "Y" }), coil("Y"))], {
    pous: [{ id: "p1", name: "F1", kind: "FUNCTION", language: "LD", returnType: "BOOL",
      variables: [{ name: "X", type: "BOOL", section: "VAR_INPUT" }], rungs: [rung(pc("X"), coil("F1"))] }]
  }), /pous\[0\]\.rungs\[0\]\.logic\.contact$/, /edge contacts/));
test("H20 a compare of INT with TIME", () =>
  refused(program(["N:INT", "D:TIME", "Y:BOOL"], [rung(cmp("GT", "N", "D"), coil("Y"))]), /logic/, /cannot compare/));
