// Editor operations (ld-edit.js), undo history (ld-history.js) and
// problem-path lookup (ld-model.locatePath).
// Run: node --test test/ld-edit.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../web-ide/ladder/ld-model");
const edit = require("../web-ide/ladder/ld-edit");
const History = require("../web-ide/ladder/ld-history");
const codegen = require("../web-ide/ladder/ld-codegen");
const check = require("../web-ide/ladder/ld-check");

function project() {
  const p = M.createProject("Main");
  for (const n of ["Start", "Stop", "Motor", "Y"]) M.addVariable(p, { name: n, type: "BOOL" });
  return p;
}

// Inserts a palette element and sets one field, like the editor and property panel do.
function put(p, sel, spec, mode, fields) {
  const made = edit.create(p, spec);
  const next = edit.insert(p, sel, made.node, made.side, mode);
  if (fields) M.updateNode(p, next.id, fields);
  return next;
}

const rungLines = p => {
  const g = codegen.generate(p);
  const r = g.map.filter(m => m.kind === "rung");
  return r.map(m => g.st.split("\n").slice(m.start, m.end).join("\n"));
};

test("build the motor latch the way the editor does", () => {
  const p = project();
  const start = put(p, null, { kind: "contact", mode: "NO" }, "after", { var: "Start" });
  put(p, start, { kind: "coil", mode: "normal" }, "after", { var: "Motor" });
  put(p, start, { kind: "contact", mode: "NO" }, "branch", { var: "Motor" });
  const group = edit.parent(p, start);
  assert.equal(M.findNode(p, group.id).node.parallel.length, 2, "Parent of a branch leaf is the parallel");
  put(p, group, { kind: "contact", mode: "NC" }, "after", { var: "Stop" });
  assert.deepEqual(rungLines(p), ["Motor := (Start OR Motor) AND NOT Stop;"]);
  const r = check.checkText(M.toJSON(p));
  assert.equal(r.ok && r.runnable, true, check.formatErrors(r.errors));
});

test("insert positions: before, after, branch, rung and outputs", () => {
  const p = project();
  const a = put(p, null, { kind: "contact" }, "after", { var: "Start" });
  const rung = { id: p.rungs[0].id };
  put(p, a, { kind: "contact", mode: "NC" }, "before", { var: "Stop" });
  put(p, rung, { kind: "contact", mode: "P" }, "before", { var: "Motor" });     // rung + before = left end
  const o1 = put(p, rung, { kind: "coil" }, "after", { var: "Y" });
  put(p, o1, { kind: "coil", mode: "set" }, "before", { var: "Motor" });
  put(p, o1, { kind: "coil", mode: "reset" }, "branch", { var: "Stop" });       // outputs: branch = after
  assert.deepEqual(p.rungs[0].outputs.map(o => o.coil), ["set", "normal", "reset"]);
  assert.match(rungLines(p)[0], /LD_P_1 := LD_RT_1\.Q AND NOT Stop AND Start;/);
  // A logic element with an output selected goes to the end of the rung's logic.
  put(p, o1, { kind: "compare" }, "after", { left: "1" });
  assert.equal(p.rungs[0].logic.series.slice(-1)[0].compare, "GT");
  // An output with nothing selected starts an always-powered rung.
  put(p, null, { kind: "execute" }, "after");
  assert.equal(p.rungs[1].logic, null);
});

test("a block declares a fresh instance each time", () => {
  const p = project();
  const t1 = put(p, null, { kind: "block", block: "TON" }, "after");
  put(p, t1, { kind: "block", block: "TON" }, "after");
  assert.deepEqual(p.variables.filter(v => v.type === "TON").map(v => v.name), ["TON1", "TON2"]);
  assert.deepEqual(p.rungs[0].logic.series.map(n => n.instance), ["TON1", "TON2"]);
  assert.throws(() => edit.create(p, { kind: "nope" }), /Unknown palette element/);
});

test("remove, parent and rung moves", () => {
  const p = project();
  const a = put(p, null, { kind: "contact" }, "after", { var: "Start" });
  const b = put(p, a, { kind: "contact" }, "after", { var: "Stop" });
  put(p, a, { kind: "coil" }, "after", { var: "Y" });
  const second = put(p, null, { kind: "coil" }, "after", { var: "Motor" });
  assert.deepEqual(edit.remove(p, b), { id: p.rungs[0].id }, "deleting an element selects its rung");
  assert.equal(p.rungs[0].logic.id, a.id, "1-item series collapses");
  assert.deepEqual(edit.parent(p, a), { id: p.rungs[0].id });
  assert.equal(edit.moveRung(p, second, -1), true);
  assert.equal(p.rungs[0].outputs[0].var, "Motor");
  assert.equal(edit.moveRung(p, second, -1), false, "already first");
  const next = edit.remove(p, { id: p.rungs[0].id });
  assert.deepEqual(next, { id: p.rungs[0].id }, "deleting a rung selects the next one");
  assert.equal(edit.remove(p, { id: "nope" }), null);
});

test("history: undo and redo restore saved text", () => {
  const h = new History(3);
  assert.equal(h.undo("now"), null);
  h.record("s1", "a");
  h.record("s1", "dup");                     // identical state is kept once
  h.record("s2", "b");
  assert.equal(h.undoLabel, "b");
  assert.equal(h.undo("s3"), "s2");
  assert.equal(h.redoLabel, "b");
  assert.equal(h.redo("s2"), "s3");
  h.record("s3", "c");
  h.record("s4", "d");
  assert.equal(h.past.length, 3, "limited");
  h.undo("s5");
  h.record("s4b", "e");
  assert.equal(h.canRedo, false, "a new change drops the redo list");
});

test("locatePath maps validation paths to rungs and elements", () => {
  const p = project();
  const a = put(p, null, { kind: "block", block: "TON" }, "after", { pins: { PT: "x" } });
  put(p, a, { kind: "coil" }, "after", { var: "Y" });
  assert.deepEqual(M.locatePath(p, "rungs[0].logic.pins.PT"), { rungId: "r1", id: a.id, path: "rungs[0].logic" });
  assert.equal(M.locatePath(p, "rungs[0].outputs[0].var").id, p.rungs[0].outputs[0].id);
  assert.equal(M.locatePath(p, "rungs[0]").id, "r1");
  assert.equal(M.locatePath(p, "variables[0].name"), null);
  assert.equal(M.locatePath(p, "rungs[9]"), null);
});
