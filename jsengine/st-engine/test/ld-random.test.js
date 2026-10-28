// Random rung tests (planB-Phase 6, step 6c). With a fixed seed, so every run makes
// the same rungs, the test builds 500 random rungs (NO / NC contacts, compare boxes,
// series and parallel groups nested up to 3 levels) and checks them three ways:
//   1. the engine runs the generated ST (ld-codegen -> compile -> one scan);
//   2. the live view works out the power itself (ld-live.evaluate), from the values;
//   3. this file evaluates the rung tree directly.
// All three must agree on every coil, and the layout must place every element of a
// rung without two elements overlapping. A failure prints the rung and the values.
// Run: node --test test/ld-random.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../engine-js");
const check = require("../web-ide/ladder/ld-check");
const live = require("../web-ide/ladder/ld-live");
const layout = require("../web-ide/ladder/ld-layout");

const SEED = 20261028;
const RUNGS = 500;
const VECTORS = 6;                 // input combinations tried per program
const BOOLS = ["A", "B", "C", "D", "E", "F"];
const INTS = ["N1", "N2"];
const OUTS = ["Y1", "Y2", "Y3"];
const OPS = { GT: (a, b) => a > b, GE: (a, b) => a >= b, EQ: (a, b) => a === b, NE: (a, b) => a !== b, LT: (a, b) => a < b, LE: (a, b) => a <= b };

// mulberry32: a small seeded generator, the same numbers on every machine.
function random(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), pick: list => list[Math.floor(next() * list.length)] };
}

// ------------------------------------------------------------- random rung trees

function makeTree(rnd, depth, ids) {
  const id = () => `n${++ids.n}`;
  const r = rnd.next();
  if (depth < 3 && r < 0.35) {
    const kind = rnd.next() < 0.5 ? "series" : "parallel";
    const count = kind === "series" ? rnd.int(2, 4) : rnd.int(2, 3);
    const children = [];
    for (let i = 0; i < count; i++) children.push(makeTree(rnd, depth + 1, ids));
    return { id: id(), [kind]: children };
  }
  if (r < 0.85) return { id: id(), contact: rnd.next() < 0.6 ? "NO" : "NC", var: rnd.pick(BOOLS) };
  const right = rnd.next() < 0.5 ? rnd.pick(INTS) : String(rnd.int(-3, 3));
  return { id: id(), compare: rnd.pick(Object.keys(OPS)), left: rnd.pick(INTS), right };
}

function makeProgram(rnd, index) {
  const ids = { n: 0 };
  const count = rnd.int(1, 3);
  const rungs = [];
  for (let i = 0; i < count; i++) {
    const logic = rnd.next() < 0.05 ? null : makeTree(rnd, 0, ids);
    rungs.push({ id: `r${i + 1}`, logic, outputs: [{ id: `o${i + 1}`, coil: rnd.next() < 0.75 ? "normal" : "negated", var: OUTS[i] }] });
  }
  return {
    format: "st-ide-ladder", version: 2, program: `RANDOM_${index}`,
    variables: BOOLS.map(n => ({ name: n, type: "BOOL", section: "VAR" }))
      .concat(INTS.map(n => ({ name: n, type: "INT", section: "VAR" })))
      .concat(OUTS.map(n => ({ name: n, type: "BOOL", section: "VAR" }))),
    rungs
  };
}

// Answer 3: the tree evaluated here, from the input values.
function evaluate(node, values) {
  if (node === null) return true;
  if (node.series) return node.series.every(c => evaluate(c, values));
  if (node.parallel) return node.parallel.some(c => evaluate(c, values));
  if (node.contact) return node.contact === "NO" ? values[node.var] : !values[node.var];
  const value = text => (/^-?\d+$/.test(text) ? Number(text) : values[text]);
  return OPS[node.compare](value(node.left), value(node.right));
}

function depth(node) {
  if (!node) return 0;
  const kids = node.series || node.parallel;
  return kids ? 1 + Math.max(...kids.map(depth)) : 0;
}

// Element boxes of one rung must not overlap (groups are outlines around elements).
function overlaps(items) {
  const boxes = items.filter(i => i.kind !== "group");
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.rung !== b.rung) continue;
      if (a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01) return [a.id, b.id];
    }
  }
  return null;
}

// ------------------------------------------------------------------ the test

test(`${RUNGS} random rungs: engine, live view and direct evaluation agree; layout without overlaps`, () => {
  const rnd = random(SEED);
  const stats = { rungs: 0, programs: 0, vectors: 0, deep: 0, nc: 0, compare: 0, parallel: 0, unpowered: 0, powered: 0 };
  while (stats.rungs < RUNGS) {
    const doc = makeProgram(rnd, stats.programs + 1);
    stats.programs++;
    stats.rungs += doc.rungs.length;
    const where = `program ${stats.programs}: ${JSON.stringify(doc.rungs)}`;

    const r = check.checkObject(JSON.parse(JSON.stringify(doc)));
    assert.equal(r.ok, true, `${where}\n${check.formatErrors(r.errors || [])}`);
    assert.equal(r.runnable, true, `${where}\n${JSON.stringify(r.compile.errors)}`);

    const l = layout.layoutProject(r.project);
    const clash = overlaps(l.items);
    assert.equal(clash, null, `${where}\nelements overlap: ${clash}`);
    for (const w of l.wires) assert.ok(w[4], `${where}\na wire without a power key`);

    const rt = new E.Runtime({ clock: () => 0 });
    rt.load(r.compile.generated.st);
    for (let v = 0; v < VECTORS; v++) {
      const values = {};
      for (const n of BOOLS) values[n] = rnd.next() < 0.5;
      for (const n of INTS) values[n] = rnd.int(-3, 3);
      for (const n of Object.keys(values)) rt.write(n, typeof values[n] === "boolean" ? (values[n] ? "TRUE" : "FALSE") : String(values[n]));
      rt.vm.scan({}, { now: 100 * v });
      const data = rt.vars();
      const seen = live.evaluate(r.project, r.compile.generated, data);
      stats.vectors++;

      for (const rung of r.project.rungs) {
        const out = rung.outputs[0];
        const direct = evaluate(rung.logic, values);
        const expectCoil = out.coil === "negated" ? !direct : direct;
        const engine = data[out.var] === "TRUE";
        const power = seen.power.get(`rung:${rung.id}`);
        const msg = `${where}\nrung ${rung.id}, values ${JSON.stringify(values)}`;
        assert.equal(engine, expectCoil, `${msg}\nengine: ${out.var} = ${engine}, direct evaluation gives ${expectCoil}`);
        assert.equal(power, direct, `${msg}\nlive view: rung power ${power}, direct evaluation gives ${direct}`);
        if (direct) stats.powered++; else stats.unpowered++;
      }
    }
    for (const rung of doc.rungs) {
      if (depth(rung.logic) >= 3) stats.deep++;
      JSON.stringify(rung.logic, (k, x) => {
        if (x && x.contact === "NC") stats.nc++;
        if (x && x.compare) stats.compare++;
        if (x && x.parallel) stats.parallel++;
        return x;
      });
    }
  }
  // The generator must actually produce the hard cases.
  assert.ok(stats.deep >= 20, `rungs nested 3 levels: ${stats.deep}`);
  assert.ok(stats.nc >= 200 && stats.compare >= 100 && stats.parallel >= 100, JSON.stringify(stats));
  assert.ok(stats.powered > 300 && stats.unpowered > 300, `both outcomes: ${JSON.stringify(stats)}`);
  console.log(`random rungs: ${JSON.stringify(stats)}`);
});
