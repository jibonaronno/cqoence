// Building and editing a ladder project (web-ide/ladder/ld-model.js), and
// save -> load round trips through the full check pipeline.
// Run: node --test test/ld-model.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const M = require("../web-ide/ladder/ld-model");
const check = require("../web-ide/ladder/ld-check");
const catalog = require("../web-ide/ladder/ld-catalog");

const LADDER = path.join(__dirname, "..", "web-ide", "ladder");

function loadOk(text) {
  const r = check.checkText(text);
  assert.equal(r.ok, true, check.formatErrors(r.errors));
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  return r;
}

const rungLines = (r, id) => {
  const g = r.compile.generated;
  const m = g.map.find(e => e.kind === "rung" && e.id === id);
  return g.st.split("\n").slice(m.start, m.end);
};

test("build the motor latch with model functions", () => {
  const p = M.createProject("Main");
  M.addVariable(p, { name: "Start", type: "BOOL", section: "VAR_INPUT", address: "%IX0.0" });
  M.addVariable(p, { name: "Stop", type: "BOOL", section: "VAR_INPUT", address: "%IX0.1" });
  M.addVariable(p, { name: "Motor", type: "BOOL", section: "VAR_OUTPUT", address: "%QX0.0" });
  assert.throws(() => M.addVariable(p, { name: "motor", type: "BOOL" }), /already exists/);

  const rung = M.addRung(p, { comment: "Motor latch", outputs: [M.coil(p, "normal", "Motor")] });
  const start = M.appendLogic(p, rung.id, M.contact(p, "NO", "Start"));
  M.appendLogic(p, rung.id, M.contact(p, "NC", "Stop"));
  M.insertParallel(p, start.id, M.contact(p, "NO", "Motor"));

  const r = loadOk(M.toJSON(p));
  assert.deepEqual(rungLines(r, rung.id), ["Motor := (Start OR Motor) AND NOT Stop;"]);
  assert.deepEqual([...M.allIds(p)].sort(), ["n1", "n2", "n3", "n4", "n5", "o1", "r1"]);
});

test("insert in series and parallel keeps the tree normalized", () => {
  const p = M.createProject();
  for (const n of ["A", "B", "C", "D", "Y"]) M.addVariable(p, { name: n, type: "BOOL" });
  const rung = M.addRung(p, { outputs: [M.coil(p, "normal", "Y")] });
  const a = M.appendLogic(p, rung.id, M.contact(p, "NO", "A"));
  const b = M.insertSeries(p, a.id, M.contact(p, "NO", "B"));
  M.insertSeries(p, a.id, M.contact(p, "NO", "C"), "before");
  assert.equal(rung.logic.series.length, 3, "series into an existing series, no nesting");
  M.insertParallel(p, b.id, M.contact(p, "NO", "D"));
  M.insertParallel(p, b.id, M.contact(p, "NC", "A"));
  const par = rung.logic.series[2];
  assert.equal(par.parallel.length, 3, "parallel into an existing parallel");
  assert.deepEqual(rungLines(loadOk(M.toJSON(p)), rung.id), ["Y := C AND A AND (B OR NOT A OR D);"]);

  M.removeNode(p, par.parallel[1].id);
  M.removeNode(p, par.parallel[1].id);
  assert.equal(rung.logic.series[2].id, b.id, "a 1-item parallel collapses to its item");
  M.removeNode(p, rung.logic.series[0].id);
  M.removeNode(p, rung.logic.series[0].id);
  assert.equal(rung.logic.id, b.id, "a 1-item series collapses too");
  M.removeNode(p, b.id);
  assert.equal(rung.logic, null, "empty logic is always powered");
  assert.deepEqual(rungLines(loadOk(M.toJSON(p)), rung.id), ["Y := TRUE;"]);
});

test("normalize flattens nested groups", () => {
  const n = M.normalize({ id: "a", series: [
    { id: "b", series: [{ id: "c", contact: "NO", var: "X" }, { id: "d", contact: "NO", var: "Y" }] },
    { id: "e", parallel: [{ id: "f", parallel: [{ id: "g", contact: "NO", var: "Z" }] }, { id: "h", contact: "NO", var: "W" }] }
  ] });
  assert.deepEqual(n.series.map(x => x.id), ["c", "d", "e"]);
  assert.deepEqual(n.series[2].parallel.map(x => x.id), ["g", "h"]);
});

test("blocks, outputs, rungs and node updates", () => {
  const p = M.createProject();
  M.addVariable(p, { name: "In", type: "BOOL" });
  M.addVariable(p, { name: "Done", type: "BOOL" });
  M.addVariable(p, { name: "Elapsed", type: "TIME" });
  M.addVariable(p, { name: "Delay", type: "TIME", init: "T#2s" });
  M.addVariable(p, { name: "T1", type: "TON" });
  const r1 = M.addRung(p, { outputs: [M.coil(p, "normal", "Done")] });
  M.appendLogic(p, r1.id, M.contact(p, "NO", "In"));
  const blk = M.appendLogic(p, r1.id, M.block(p, "TON", "T1", { pins: { PT: "Delay" }, outs: {} }));
  assert.equal("outs" in blk, false, "empty maps are left out");
  M.updateNode(p, blk.id, { outs: { ET: "Elapsed" } });
  M.addOutput(p, r1.id, M.move(p, "T#0s", "Elapsed"), 0);
  const r0 = M.addRung(p, { index: 0, comment: "first", outputs: [M.execute(p, "Delay := T#3s;")] });
  assert.deepEqual(p.rungs.map(r => r.id), [r0.id, r1.id]);
  M.moveRung(p, r0.id, 1);
  assert.deepEqual(p.rungs.map(r => r.id), [r1.id, r0.id]);
  assert.throws(() => M.updateNode(p, blk.id, { id: "x" }), /cannot change/);

  const r = loadOk(M.toJSON(p));
  assert.deepEqual(rungLines(r, r1.id), [
    "T1(IN := In, PT := Delay);",
    "Elapsed := T1.ET;",
    "LD_P_1 := T1.Q;",
    "IF LD_P_1 THEN Elapsed := T#0s; END_IF;",
    "Done := LD_P_1;"
  ]);
  M.removeRung(p, r0.id);
  assert.equal(p.rungs.length, 1);
});

test("renaming a variable updates structured references and reports text boxes", () => {
  const p = M.createProject();
  M.addVariable(p, { name: "Count", type: "INT" });
  M.addVariable(p, { name: "Y", type: "BOOL" });
  M.addVariable(p, { name: "C1", type: "CTU" });
  const rung = M.addRung(p, { outputs: [M.func(p, "ADD", ["count", "1"], "Count"), M.execute(p, "Count := Count + 1;")] });
  M.appendLogic(p, rung.id, M.compare(p, "GT", "Count", "3"));
  M.appendLogic(p, rung.id, M.block(p, "CTU", "C1", { pins: { PV: "Count" }, outs: { CV: "Count" } }));
  const ex = M.appendLogic(p, rung.id, M.expr(p, "Count > 0"));
  const mentions = M.renameVariable(p, "Count", "Total");
  assert.deepEqual(mentions, [ex.id, rung.outputs[1].id], "boxes whose text still says Count");
  M.updateVariable(p, "Total", { name: "Sum" });
  const json = M.toJSON(p);
  assert.equal(/"(count|Count|Total)"/.test(json), false, json);
  assert.equal(M.findVariable(p, "sum").name, "Sum");
  M.updateVariable(p, "Sum", { init: "5", comment: "" });
  assert.equal(M.findVariable(p, "Sum").init, "5");
  M.updateVariable(p, "Sum", { init: undefined });
  assert.equal("init" in M.findVariable(p, "Sum"), false);
});

test("renaming a block instance renames its instance.output references (FORMAT-v2 §4.1)", () => {
  const p = M.createProject("Main");
  M.addVariable(p, { name: "T1", type: "TON" });
  M.addVariable(p, { name: "T", type: "TIME" });
  M.addVariable(p, { name: "Y", type: "BOOL" });
  const rung = M.addRung(p, { outputs: [M.coil(p, "normal", "Y"), M.move(p, "T1.ET", "T")] });
  M.appendLogic(p, rung.id, M.block(p, "TON", "T1", { pins: { PT: "T#1s" } }));
  M.appendLogic(p, rung.id, M.contact(p, "NO", "t1.Q"));
  M.appendLogic(p, rung.id, M.compare(p, "GT", "T1.ET", "T"));
  M.renameVariable(p, "T1", "Delay");
  const json = M.toJSON(p);
  assert.equal(/T1/i.test(json), false, json);
  assert.match(json, /"Delay\.Q"/);
  assert.equal((json.match(/"Delay\.ET"/g) || []).length, 2);
  M.renameVariable(p, "T", "Elapsed");
  assert.match(M.toJSON(p), /"Delay\.ET"/, "renaming T leaves Delay.ET alone");
  loadOk(M.toJSON(p));
});

test("new ids never repeat, even before insertion", () => {
  const p = M.createProject();
  const a = M.contact(p, "NO", "A");
  const b = M.contact(p, "NO", "B");
  assert.notEqual(a.id, b.id);
  const pou = M.addPou(p, { name: "FB_A", kind: "FUNCTION_BLOCK", source: "FUNCTION_BLOCK FB_A\nEND_FUNCTION_BLOCK" });
  assert.equal(pou.id, "p1");
  M.removePou(p, "p1");
  assert.equal("pous" in JSON.parse(M.toJSON(p)), false, "empty pous are left out of the file");
});

for (const name of ["toggle-set-reset", "edge-latch-timer"]) {
  test(`examples/${name}: save -> load round trip keeps the project`, () => {
    const text = fs.readFileSync(path.join(LADDER, "examples", `${name}.ld.json`), "utf8");
    const first = loadOk(text);
    const saved = M.toJSON(M.clone(first.project));
    const second = loadOk(saved);
    assert.deepEqual(second.project, first.project);
    assert.equal(second.compile.generated.st, first.compile.generated.st);
    assert.equal(M.toJSON(second.project), saved, "saving is stable");
  });
}

test("palette lists rung-capable blocks and hides test blocks", () => {
  const p = M.createProject();
  M.addPou(p, { name: "FB_Pump", kind: "FUNCTION_BLOCK",
    source: "FUNCTION_BLOCK FB_Pump\nVAR_INPUT Run : BOOL; END_VAR\nVAR_OUTPUT Ok : BOOL; END_VAR\nOk := Run;\nEND_FUNCTION_BLOCK" });
  const names = catalog.paletteBlocks(p).map(d => d.name);
  assert.deepEqual(names, ["TON", "TOF", "TP", "R_TRIG", "F_TRIG", "CTU", "CTD", "CTUD", "SR", "RS",
    "FB_ADC_READ", "FB_UART_PORT", "FB_RGB_LED", "FB_Pump"], "the SDK's blocks as in the IDE; FB_MOCK_PERIPH_CHIPID hidden");
});

test("renaming an array or its subscript variable renames element references (FORMAT-v2 §4.1)", () => {
  const p = M.createProject("Main");
  M.addVariable(p, { name: "STK", type: "ARRAY[0..9] OF INT" });
  M.addVariable(p, { name: "PTR", type: "INT" });
  M.addVariable(p, { name: "P", type: "INT" });
  M.addVariable(p, { name: "OUT", type: "INT" });
  M.addVariable(p, { name: "Y", type: "BOOL" });
  const rung = M.addRung(p, { outputs: [M.move(p, "STK[PTR]", "OUT"), M.move(p, "OUT", "STK[ PTR ]")] });
  M.appendLogic(p, rung.id, M.compare(p, "GT", "STK[0]", "P"));
  M.renameVariable(p, "STK", "Stack");
  M.renameVariable(p, "PTR", "Top");
  M.renameVariable(p, "P", "Q");
  const json = M.toJSON(p);
  assert.equal(/STK|PTR/.test(json), false, json);
  assert.match(json, /"Stack\[Top\]"/);
  assert.match(json, /"Stack\[ Top \]"/);
  assert.match(json, /"Stack\[0\]"/);
  assert.match(json, /"right": "Q"/);
  loadOk(json);
});
