// Rung layout (web-ide/ladder/ld-layout.js): the geometry rules of FORMAT-v2.md §10.
// Run: node --test test/ld-layout.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../web-ide/ladder/ld-layout");

const md = fs.readFileSync(path.join(__dirname, "..", "web-ide", "ladder", "FORMAT-v2.md"), "utf8");
const spec = () => JSON.parse(/## 9\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1]);
const byId = (layout, id) => layout.items.find(i => i.id === id);
const inside = (a, b) => a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.x + a.w <= b.x + b.w + 0.01 && a.y + a.h <= b.y + b.h + 0.01;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("every element of the spec example is laid out once", () => {
  const p = spec();
  const l = L.layoutProject(p);
  const ids = [];
  for (const r of p.rungs) {
    const walk = n => { if (!n) return; ids.push(n.id); for (const c of n.series || n.parallel || []) walk(c); };
    walk(r.logic);
    for (const o of r.outputs) ids.push(o.id);
  }
  assert.deepEqual(l.items.map(i => i.id).sort(), ids.sort());
  assert.deepEqual(l.rungs.map(r => r.id), ["r1", "r2", "r3", "r4", "r5"]);
});

test("one right rail: every rung's first output ends at it", () => {
  const l = L.layoutProject(spec());
  const { right } = l.rails;
  for (const r of spec().rungs) {
    const o = byId(l, r.outputs[0].id);
    assert.equal(Math.round(o.x + o.w), Math.round(right - L.C.STUB), r.id);
    assert.equal(o.wy, l.rungs.find(x => x.id === r.id).wy, `${r.id} output on the rung wire`);
  }
});

test("series neighbours share the wire; elements never overlap", () => {
  const l = L.layoutProject(spec());
  for (const r of l.rungs) {
    const leaves = l.items.filter(i => i.rung === r.id && i.kind !== "group");
    for (let i = 0; i < leaves.length; i++) {
      for (let j = i + 1; j < leaves.length; j++) {
        assert.equal(overlap(leaves[i], leaves[j]), false, `${leaves[i].id} / ${leaves[j].id}`);
      }
    }
    const series = l.items.filter(i => i.rung === r.id && i.kind === "group" && i.group === "series");
    for (const s of series) {
      for (const child of s.node.series) {
        const c = byId(l, child.id);
        assert.ok(inside(c, s), `${child.id} inside ${s.id}`);
        if (child.contact || child.block || child.expr || child.compare) assert.equal(c.wy, s.wy, `${child.id} on the wire`);
      }
    }
  }
});

test("parallel branches stack and are padded to the same width", () => {
  const l = L.layoutProject(spec());
  const par = byId(l, "n2");
  const [a, b] = [byId(l, "n3"), byId(l, "n4")];
  assert.equal(a.x, b.x);
  assert.ok(b.y >= a.y + a.h, "second branch below the first");
  // Wires close each branch to the parallel's right edge.
  for (const branch of [a, b]) {
    assert.ok(l.wires.some(w => w[1] === branch.wy && w[3] === branch.wy && Math.abs(w[2] - (par.x + par.w)) < 0.01), branch.id);
  }
  // Vertical rails of the parallel join the branch wires.
  assert.ok(l.wires.some(w => w[0] === par.x && w[2] === par.x && w[1] === a.wy && w[3] === b.wy));
});

test("text boxes grow with their text; blocks list their pins", () => {
  const l = L.layoutProject(spec());
  const exec = byId(l, "o5");
  assert.equal(exec.lines.length, 2);
  assert.ok(exec.box.h > byId(l, "o4").box.h - 0.01);
  const ctu = byId(l, "n11");
  assert.deepEqual(ctu.inputs.map(p => [p.name, p.value, Boolean(p.power)]), [["CU", "", true], ["R", "", false], ["PV", "Limit", false]]);
  assert.deepEqual(ctu.outputs.map(p => [p.name, p.value]), [["Q", ""], ["CV", "Count"]]);
  assert.equal(ctu.inputs[0].y, ctu.wy, "power pin on the rung wire");
  const long = { format: "st-ide-ladder", version: 2, program: "P", variables: [], rungs: [
    { id: "r1", logic: { id: "n1", expr: "A".repeat(80) }, outputs: [{ id: "o1", execute: Array(12).fill("X := 1;").join("\n") }] }] };
  const l2 = L.layoutProject(long);
  assert.ok(byId(l2, "n1").lines[0].endsWith("…"), "long lines are cut");
  assert.equal(byId(l2, "o1").lines.length, L.C.MAX_LINES);
});

test("rungs without logic or outputs still lay out", () => {
  const p = { format: "st-ide-ladder", version: 2, program: "P", variables: [], rungs: [
    { id: "r1", logic: null, outputs: [{ id: "o1", coil: "normal", var: "Y" }] },
    { id: "r2", logic: { id: "n1", contact: "NO", var: "A" }, outputs: [] }] };
  const l = L.layoutProject(p);
  assert.ok(l.wires.some(w => w[0] === l.rails.left && w[1] === l.rungs[0].wy), "rail straight to the coil");
  assert.equal(byId(l, "r2:add-output").kind, "placeholder");
  assert.deepEqual(L.order(l, "r2"), ["n1"]);
  assert.equal(L.layoutProject({ variables: [], rungs: [] }).rungs.length, 0);
});

test("left-to-right order for keyboard selection", () => {
  const l = L.layoutProject(spec());
  assert.deepEqual(L.order(l, "r1"), ["n3", "n4", "n5", "o1"]);
  assert.deepEqual(L.order(l, "r4"), ["n13", "n14", "n15", "o5", "o4"].sort((a, b) => byId(l, a).x - byId(l, b).x || byId(l, a).y - byId(l, b).y));
});

// ---------------------------------------------- function boxes (plan D, D2)

test("function boxes follow IEC 61131-3 2.5.1.1 rules 10/11; @ wires become links", () => {
  const ex = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "web-ide", "ladder", "examples", "weigh-ld-body.ld.json"), "utf8"));
  const fn = ex.pous[0];
  const l = L.layoutProject({ variables: fn.variables, rungs: fn.rungs, pous: [] });
  const [bcd, sub, out] = ["f1n3", "f1n4", "f1n5"].map(id => byId(l, id));
  for (const box of [bcd, sub, out]) {
    assert.equal(box.kind, "call");
    assert.deepEqual([box.inputs[0].name, box.inputs[0].power, box.outputs[0].name, box.outputs[0].power], ["EN", true, "ENO", true]);
    assert.equal(box.inputs[0].y, box.wy, "EN and ENO on the rung wire");
    assert.equal(box.outputs[1].result, true, "the result is the row below ENO");
    assert.equal(box.outputs[1].name, "", "no output name is shown for the result");
    assert.equal(box.outputs[1].y, box.outputs[0].y + l.constants.PIN);
  }
  assert.deepEqual(sub.inputs.map(p => p.name), ["EN", "IN1", "IN2"]);
  assert.equal(sub.inputs[2].value, "tare_weight");
  assert.equal(out.outputs[1].value, "WEIGH");
  assert.deepEqual(l.links.map(k => [k.from, k.to, k.pin]), [["f1n3", "f1n4", "IN1"], ["f1n4", "f1n5", "IN"]]);
  for (const k of l.links) {
    assert.equal(k.points.length, 2, "result row and input row match: a straight wire");
    assert.equal(k.points[0][1], k.points[1][1]);
  }
  assert.equal(l.links[0].points[0][0], bcd.box.x + bcd.box.w, "starts at the source box edge");
  assert.equal(l.links[0].points[1][0], sub.box.x, "ends at the input pin");
});

test("a wire to another row bends once; a wire with no earlier source shows its text", () => {
  const p = { format: "st-ide-ladder", version: 2, program: "P", variables: [], rungs: [
    { id: "r1", logic: { id: "n1", series: [
      { id: "n2", call: "ABS", args: { IN: "N" } },
      { id: "n3", call: "SUB", args: { IN1: "1", IN2: "@n2" } },
      { id: "n4", call: "ABS", args: { IN: "@n9" } }] }, outputs: [{ id: "o1", coil: "normal", var: "Y" }] }] };
  const l = L.layoutProject(p);
  assert.equal(l.links.length, 1);
  const pts = l.links[0].points;
  assert.equal(pts.length, 4, "result row 1 -> IN2 row 2");
  assert.equal(pts[1][0], pts[2][0], "one vertical step");
  assert.equal(byId(l, "n4").inputs[1].value, "@n9");
});

test("palette function box: inputs pre-filled; ids stay unique across LD function bodies", () => {
  const model = require("../web-ide/ladder/ld-model");
  const edit = require("../web-ide/ladder/ld-edit");
  const p = model.createProject("Main");
  p.pous = [{ id: "f1", name: "F", kind: "FUNCTION", language: "LD", variables: [],
    rungs: [{ id: "r1", logic: { id: "n1", contact: "NO", var: "X" }, outputs: [{ id: "o1", coil: "normal", var: "ENO" }] }] }];
  assert.deepEqual(edit.create(p, { kind: "call", call: "LIMIT" }).node, { id: "n2", call: "LIMIT", args: { MN: "", IN: "", MX: "" } });
  assert.equal(model.newId(p, "r"), "r2", "r1 is taken inside F");
});
