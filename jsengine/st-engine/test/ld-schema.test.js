// Ladder load stages 1-3: JSON parse, format/version and shape (web-ide/ladder/ld-schema.js).
// Run: node --test test/ld-schema.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const check = require("../web-ide/ladder/ld-check");

const base = () => ({
  format: "st-ide-ladder", version: 2, program: "Main",
  variables: [{ name: "A", type: "BOOL", section: "VAR" }, { name: "Y", type: "BOOL", section: "VAR" }],
  rungs: [{ id: "r1", logic: { id: "n1", contact: "NO", var: "A" }, outputs: [{ id: "o1", coil: "normal", var: "Y" }] }]
});

function errorsOf(doc) {
  const r = check.checkText(typeof doc === "string" ? doc : JSON.stringify(doc));
  return { stage: r.stage, ok: r.ok, text: check.formatErrors(r.errors) };
}

test("a minimal file passes", () => {
  const r = errorsOf(base());
  assert.equal(r.ok, true, r.text);
});

test("stage 1: broken JSON is rejected with a position", () => {
  const r = errorsOf('{ "format": "st-ide-ladder", }');
  assert.equal(r.ok, false);
  assert.equal(r.stage, 1);
  assert.match(r.text, /^Invalid JSON at position \d+$/);
});

test("stage 2: format and version", () => {
  assert.equal(errorsOf({ version: 1 }).text, 'Not a ladder file (missing "format")');
  assert.equal(errorsOf([]).text, "Not a ladder file (top level is not an object)");
  assert.equal(errorsOf({ format: "other", version: 1 }).text, 'Not a ladder file (format is "other")');
  const v3 = Object.assign(base(), { version: 3 });
  const r = errorsOf(v3);
  assert.equal(r.stage, 2);
  assert.equal(r.text, "Unsupported version 3");
});

test("stage 3: unknown node kind and unknown keys", () => {
  const doc = base();
  doc.rungs[0].logic = { id: "n1", series: [{ id: "n2", contakt: "NO", var: "A" }, { id: "n3", contact: "NO", var: "A" }] };
  doc.extra = 1;
  doc.variables[0].adress = "%IX0.0";
  const r = errorsOf(doc);
  assert.equal(r.stage, 3);
  assert.match(r.text, /^extra: unknown key "extra"$/m);
  assert.match(r.text, /^variables\[0\]\.adress: unknown key "adress"$/m);
  assert.match(r.text, /^rungs\[0\]\.logic\.series\[0\]: unknown node kind "contakt"$/m);
});

test("stage 3: all problems are listed together", () => {
  const doc = base();
  doc.program = 5;
  doc.variables[1].section = "VAR_TEMP";
  doc.rungs[0].outputs = [];
  doc.rungs[0].logic = { id: "n1", parallel: [{ id: "n2", contact: "XX", var: "A" }] };
  const lines = errorsOf(doc).text.split("\n");
  assert.deepEqual(lines, [
    "program: must be a string, got number",
    'variables[1].section: must be one of "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_GLOBAL", got "VAR_TEMP"',
    "rungs[0].logic.parallel: needs at least 2 items, got 1",
    'rungs[0].logic.parallel[0].contact: must be one of "NO", "NC", "P", "N", got "XX"',
    "rungs[0].outputs: needs at least 1 output"
  ]);
});

test("stage 3: node kind rules", () => {
  const doc = base();
  doc.rungs[0].logic = { id: "n1", coil: "normal", var: "Y" };
  doc.rungs[0].outputs = [{ id: "o1", contact: "NO", var: "A" }, { id: "o2", coil: "set", var: "Y", contact: "NO" }, { id: "o3" }];
  const lines = errorsOf(doc).text.split("\n");
  assert.deepEqual(lines, [
    'rungs[0].logic: "coil" is not allowed in rung logic',
    'rungs[0].outputs[0]: "contact" is not allowed in rung outputs',
    'rungs[0].outputs[1].contact: unknown key "contact"',
    'rungs[0].outputs[2]: node has no kind (expected one of "coil", "move", "func", "execute")'
  ]);
});

test("stage 3: required keys, nulls and field types", () => {
  const doc = base();
  delete doc.rungs[0].logic;
  doc.rungs.push({ id: "r2", logic: null, outputs: [{ coil: "normal", var: "Y" }, { id: "o3", func: "ADD", args: ["A", 1], out: "Y" }] });
  doc.rungs.push({ id: "r3", logic: { id: "n9", block: "TON", instance: "T", pins: { PT: 5 } }, outputs: [{ id: "o4", execute: "" }] });
  const lines = errorsOf(doc).text.split("\n");
  assert.deepEqual(lines, [
    'rungs[0]: missing "logic"',
    'rungs[1].outputs[0]: missing "id"',
    "rungs[1].outputs[1].args[1]: must be a string, got number",
    "rungs[2].logic.pins.PT: must be a string, got number"
  ]);
});

test("meta may hold anything", () => {
  const doc = Object.assign(base(), { meta: { editor: "x", zoom: 2, open: [1, 2] } });
  assert.equal(errorsOf(doc).ok, true);
});

test("stage 3: a version 1 file may not read instance.output (FORMAT-v2 §4.1)", () => {
  const doc = base();
  doc.version = 1;
  doc.variables.push({ name: "T1", type: "TON", section: "VAR" });
  doc.rungs[0].logic = { id: "n1", contact: "NO", var: "T1.Q" };
  doc.rungs[0].outputs.push({ id: "o2", move: "T1.ET", to: "A" });
  const r = errorsOf(doc);
  assert.equal(r.stage, 3);
  assert.equal(r.text, 'rungs[0].logic: "instance.output" reads need "version": 2\nrungs[0].outputs[1]: "instance.output" reads need "version": 2');
});

test("stage 3: a version 1 file may not use arrays (FORMAT-v2 §3, §4.1)", () => {
  const doc = base();
  doc.version = 1;
  doc.variables.push({ name: "F", type: "ARRAY[0..3] OF BOOL", section: "VAR" });
  doc.rungs[0].logic = { id: "n1", contact: "NO", var: "F[1]" };
  doc.rungs[0].outputs[0].var = "F[2]";
  const r = errorsOf(doc);
  assert.equal(r.stage, 3);
  assert.equal(r.text, [
    'rungs[0].logic: array elements need "version": 2',
    'rungs[0].outputs[0]: array elements need "version": 2',
    'variables[2].type: ARRAY types need "version": 2'].join("\n"));
});
