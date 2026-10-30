// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Ladder format v2: FUNCTION bodies drawn in ladder and `@box` wires
// (FORMAT-v2.md §2, §4.1, §9b; planD-LD-Functions.md phase D1).
// Run: node --test test/ld-functions.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const check = require("../web-ide/ladder/ld-check");

const LADDER = path.join(__dirname, "..", "web-ide", "ladder");
const read = name => fs.readFileSync(path.join(LADDER, name), "utf8");
const statements = st => st.split("\n").map(l => l.trimEnd()).filter(l => l.trim() !== "" && !l.trim().startsWith("(*"));

// Statement lines between `FUNCTION <name>`'s last END_VAR and END_FUNCTION.
function functionBody(st, name) {
  const lines = st.split("\n");
  const from = lines.findIndex(l => l.startsWith(`FUNCTION ${name}`));
  const to = lines.indexOf("END_FUNCTION", from);
  let i = from;
  for (let k = from; k < to; k++) if (lines[k] === "END_VAR") i = k;
  return statements(lines.slice(i + 1, to).join("\n"));
}

function load(doc) {
  const r = check.checkText(typeof doc === "string" ? doc : JSON.stringify(doc));
  assert.equal(r.ok, true, check.formatErrors(r.errors));
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  return r;
}

function rejected(doc) {
  const r = check.checkObject(doc);
  assert.equal(r.ok, false, "expected the file to be rejected");
  return check.formatErrors(r.errors);
}

const v = (name, type, section, extra) => Object.assign({ name, type, section: section || "VAR" }, extra);
const no = (id, name) => ({ id, contact: "NO", var: name });
const coil = (id, name) => ({ id, coil: "normal", var: name });
const ldFunction = (id, name, returnType, variables, rungs) =>
  Object.assign({ id, name, kind: "FUNCTION", language: "LD", variables, rungs }, returnType ? { returnType } : {});
const project = (pous, variables, rungs) =>
  ({ format: "st-ide-ladder", version: 2, program: "Main", pous, variables, rungs });

// ------------------------------------------------------------ WEIGH

// The weigh station scans of examples/weigh-function (ST body) and
// examples/weigh-ld-body (LD body) must give the same results.
function weighRuns(file) {
  const vm = new VirtualMachine(load(read(file)).compile.generated.st);
  const scan = (cmd, ready, gross, tare) => {
    vm.image.set("%IX0.0", cmd);
    vm.image.set("%IX0.1", ready);
    vm.image.set("%IW2", gross);
    if (tare !== undefined) vm.set("tare", tare);
    vm.scan({}, { now: 0 });
    return [vm.get("net_weight"), vm.image.get("%QX0.0"), vm.image.get("%QX0.1")];
  };
  return [
    scan(true, true, 0x250), scan(true, false, 0x260), scan(false, true, 0x260),
    scan(true, true, 0x2A0), scan(true, true, 0x250, 300), scan(true, true, 0x999, 20)
  ];
}

test("examples/weigh-ld-body: WEIGH body in ladder generates the IEC chain and matches the .st", () => {
  const r = load(read("examples/weigh-ld-body.ld.json"));
  assert.deepEqual(functionBody(r.compile.generated.st, "WEIGH"), [
    "LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);",
    "LD_R_2 := SUB(EN := LD_ENO_1, IN1 := LD_R_1, IN2 := tare_weight, ENO => LD_ENO_2);",
    "LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := LD_R_2, ENO => LD_ENO_3);",
    "IF LD_ENO_3 THEN WEIGH := LD_R_3; END_IF;",
    "ENO := LD_ENO_3;"
  ]);
  assert.deepEqual(statements(r.compile.generated.st), statements(read("examples/weigh-ld-body.st")));
});

test("FORMAT-v2.md §9b shows the example's WEIGH function and its generated ST", () => {
  const md = read("FORMAT-v2.md");
  const json = /## 9b\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1];
  const st = /## 9b\.[\s\S]*?```st\n([\s\S]*?)```/.exec(md)[1];
  assert.deepEqual(JSON.parse(json), JSON.parse(read("examples/weigh-ld-body.ld.json")).pous[0]);
  const generated = load(read("examples/weigh-ld-body.ld.json")).compile.generated.st;
  assert.deepEqual(statements(st), statements(generated.slice(generated.indexOf("FUNCTION WEIGH"), generated.indexOf("END_FUNCTION") + 12)));
});

test("WEIGH with a ladder body behaves exactly like WEIGH written in ST", () => {
  const ld = weighRuns("examples/weigh-ld-body.ld.json");
  assert.deepEqual(ld, weighRuns("examples/weigh-function.ld.json"));
  assert.deepEqual(ld[0], [0x230, true, false], "250 - 20 = 230 in BCD");
  assert.deepEqual(ld[3], [0x230, false, true], "bad BCD digit: ENO FALSE, net kept");
  assert.deepEqual(ld[4], [0x230, false, true], "negative net: ENO FALSE, net kept");
});

// --------------------------------------------------- scopes and calls

test("LD functions: locals, outputs, calls to earlier ST and LD functions, wires in the program", () => {
  const pous = [
    { id: "p1", name: "Twice", kind: "FUNCTION", source: "FUNCTION Twice : INT\nVAR_INPUT X : INT; END_VAR\nTwice := X * 2;\nEND_FUNCTION" },
    ldFunction("f1", "Scale", "INT", [v("X", "INT", "VAR_INPUT"), v("K", "INT", "VAR_INPUT", { init: "3" }),
      v("Big", "BOOL", "VAR_OUTPUT"), v("T", "INT")], [
      { id: "f1r1", logic: { id: "f1n1", call: "Twice", args: { X: "X" }, out: "T" },
        outputs: [{ id: "f1o1", move: "T", to: "Scale" }] },
      { id: "f1r2", logic: { id: "f1n2", compare: "GT", left: "Scale", right: "K" }, outputs: [coil("f1o2", "Big")] }
    ]),
    ldFunction("f2", "Both", "INT", [v("A", "INT", "VAR_INPUT")], [
      { id: "f2r1", logic: { id: "f2n1", series: [
        { id: "f2n2", call: "Scale", args: { X: "A" } },
        { id: "f2n3", call: "ADD", args: { IN1: "@f2n2", IN2: "1" }, out: "Both" }] }, outputs: [coil("f2o1", "ENO")] }
    ])
  ];
  const doc = project(pous, [v("N", "INT", "VAR", { init: "5" }), v("R", "INT"), v("Hi", "BOOL"), v("Y", "BOOL")], [
    { id: "r1", logic: { id: "n1", series: [
      { id: "n2", call: "Scale", args: { X: "N" }, outs: { Big: "Hi" } },
      { id: "n3", compare: "GE", left: "@n2", right: "10" }] },
      outputs: [coil("o1", "Y"), { id: "o2", move: "@n2", to: "R" }] }
  ]);
  const r = load(doc);
  const st = r.compile.generated.st;
  assert.deepEqual(functionBody(st, "Scale"), [
    "LD_R_1 := Twice(EN := TRUE, X := X, ENO => LD_ENO_1);",
    "IF LD_ENO_1 THEN T := LD_R_1; END_IF;",
    "IF LD_ENO_1 THEN Scale := T; END_IF;",
    "Big := (Scale > K);"
  ]);
  assert.match(st, /LD_R_1 := Scale\(EN := TRUE, X := N, Big => Hi, ENO => LD_ENO_1\);\nLD_P_1 := LD_ENO_1 AND \(LD_R_1 >= 10\);/);
  const vm = new VirtualMachine(st);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("R"), vm.get("Hi"), vm.get("Y")], [10, true, true]);
});

test("a compile error inside an LD function body points into that function", () => {
  const doc = project([ldFunction("f1", "F", "BOOL", [v("X", "INT", "VAR_INPUT")], [
    { id: "f1r1", logic: { id: "f1n1", expr: "X > Nope" }, outputs: [coil("f1o1", "F")] }])],
  [v("Y", "BOOL")], [{ id: "r1", logic: { id: "n1", call: "F", args: { X: "1" }, out: "Y" }, outputs: [coil("o1", "Y")] }]);
  const r = check.checkObject(doc);
  assert.equal(r.ok, true, check.formatErrors(r.errors));
  assert.equal(r.runnable, false);
  const e = r.compile.errors[0];
  assert.equal(e.path, "pous[0].rungs[0].logic.expr");
  assert.equal(e.converterBug, false);
  assert.match(e.message, /Nope/);
});

// ---------------------------------------------------------- validation

test("LD function rules: no memory, own scope, call order", () => {
  const prog = [v("Y", "BOOL")];
  const progRungs = [{ id: "r1", logic: null, outputs: [coil("o1", "Y")] }];
  const one = (fnVars, fnRungs, extraPous) =>
    rejected(project([ldFunction("f1", "F", "BOOL", fnVars, fnRungs)].concat(extraPous || []), prog, progRungs));
  const rungOf = (logic, outputs) => [{ id: "f1r1", logic, outputs: outputs || [coil("f1o1", "F")] }];

  assert.match(one([v("T1", "TON")], rungOf(no("f1n1", "F"))), /variables\[0\]\.type: a FUNCTION cannot hold function block instances \("TON"\)/);
  assert.match(one([v("A", "BOOL", "VAR_INPUT")], rungOf({ id: "f1n1", contact: "P", var: "A" })),
    /edge contacts need memory and cannot be used in FUNCTION F/);
  assert.match(one([v("A", "BOOL", "VAR_INPUT"), v("T1", "BOOL")], rungOf({ id: "f1n1", block: "TON", instance: "T1" })),
    /function blocks cannot be used in FUNCTION F/);
  assert.match(one([v("A", "BOOL", "VAR_INPUT", { address: "%IX0.0" })], rungOf(no("f1n1", "A"))), /a FUNCTION variable cannot have an address/);
  assert.match(one([v("A", "BOOL", "VAR_GLOBAL")], rungOf(no("f1n1", "A"))), /section: must be one of VAR_INPUT, VAR_OUTPUT, VAR in a FUNCTION/);
  assert.match(one([v("ENO", "BOOL", "VAR_OUTPUT")], rungOf(no("f1n1", "F"))), /"ENO" is the implicit ENO of every FUNCTION/);
  assert.match(one([v("F", "BOOL")], rungOf(no("f1n1", "F"))), /"F" is the function's own name/);
  assert.match(one([], rungOf(no("f1n1", "Y"))), /undeclared variable "Y"/, "program variables are not visible");
  assert.match(one([], rungOf({ id: "f1n1", call: "F", args: {} })), /"F" is listed after FUNCTION F \(or is that function\)/);
  const later = ldFunction("f2", "G", "BOOL", [], [{ id: "f2r1", logic: null, outputs: [coil("f2o1", "G")] }]);
  assert.match(one([], rungOf({ id: "f1n1", call: "G", args: {} }), [later]), /"G" is listed after FUNCTION F/);
});

test("LD POU shape and kind", () => {
  const base = () => project([ldFunction("f1", "F", "INT", [], [])], [v("Y", "BOOL")], [{ id: "r1", logic: null, outputs: [coil("o1", "Y")] }]);
  let doc = base();
  doc.pous[0].source = "FUNCTION F : INT END_FUNCTION";
  assert.match(rejected(doc), /pous\[0\]\.source: not allowed in an LD POU/);
  doc = base();
  delete doc.pous[0].rungs;
  assert.match(rejected(doc), /pous\[0\]: missing "rungs"/);
  doc = base();
  doc.pous[0].returnType = "TON";
  assert.match(rejected(doc), /returnType: must be an elementary type, got "TON"/);
  doc = base();
  doc.pous[0].kind = "FUNCTION_BLOCK";
  delete doc.pous[0].returnType;
  assert.match(rejected(doc), /pous\[0\]\.kind: ladder bodies are supported for FUNCTIONs only/);
  doc = base();
  doc.pous[0] = { id: "p1", name: "G", kind: "FUNCTION", language: "ST", source: "FUNCTION G : INT\nG := 1;\nEND_FUNCTION", rungs: [] };
  assert.match(rejected(doc), /pous\[0\]\.rungs: not allowed in an ST POU/);
});

test("@box wires: must name an earlier box of the same rung that returns a value", () => {
  const pous = [ldFunction("f1", "Log", null, [v("X", "INT", "VAR_INPUT")], [{ id: "f1r1", logic: null, outputs: [{ id: "f1o1", move: "X", to: "ENO" }] }])];
  const vars = [v("N", "INT"), v("B", "BOOL"), v("Y", "BOOL")];
  const one = (logic, outputs) => rejected(project(pous, vars, [{ id: "r1", logic, outputs: outputs || [coil("o1", "Y")] }]));
  assert.match(one({ id: "n1", call: "ABS", args: { IN: "@n9" } }), /args\.IN: "@n9" is not a function box earlier in this rung/);
  assert.match(one({ id: "n1", series: [{ id: "n2", call: "ABS", args: { IN: "@n3" } }, { id: "n3", call: "ABS", args: { IN: "N" } }] }),
    /"@n3" is not a function box earlier in this rung/);
  assert.match(one({ id: "n1", series: [{ id: "n2", call: "Log", args: { X: "N" } }, { id: "n3", call: "ABS", args: { IN: "@n2" } }] }),
    /function box "n2" returns no value/);
  assert.match(one({ id: "n2", call: "ABS", args: { IN: "N" } }, [{ id: "o1", move: "@n2", to: "B" }]),
    /move: needs BOOL, box "n2" gives INT/);
  assert.match(one({ id: "n1", series: [{ id: "n2", call: "NOPE", args: { IN: "N" } }, { id: "n3", call: "ABS", args: { IN: "@n2" } }] }),
    /call: unknown function "NOPE"/, "a broken source box is reported once");
});

test("version 1 files cannot use LD functions or @box wires", () => {
  const doc = project([ldFunction("f1", "F", "BOOL", [], [{ id: "f1r1", logic: null, outputs: [coil("f1o1", "F")] }])],
    [v("N", "INT"), v("Y", "BOOL")], [{ id: "r1", logic: null, outputs: [{ id: "o1", move: "@x", to: "N" }] }]);
  doc.version = 1;
  assert.equal(rejected(doc), 'rungs[0].outputs[0]: "@" box wires need "version": 2\npous[0].language: "language" needs "version": 2');
});

// ------------------------------------------------- scopes (plan D, D3)

test("model.scopeView edits an LD FUNCTION body with the program's helpers; ids stay file-unique", () => {
  const model = require("../web-ide/ladder/ld-model");
  const edit = require("../web-ide/ladder/ld-edit");
  const p = JSON.parse(read("examples/weigh-ld-body.ld.json"));
  const view = model.scopeView(p, { kind: "function", id: "f1" });
  assert.equal(view.rungs, p.pous[0].rungs);
  assert.equal(view.variables, p.pous[0].variables);
  assert.equal(model.scopeView(p, { kind: "program" }), p);
  const made = edit.create(view, { kind: "contact", mode: "NC" });
  edit.insert(view, { id: "f1n2" }, made.node, made.side, "after");
  assert.equal(p.pous[0].rungs[0].logic.series[1], made.node, "inserted into WEIGH's body");
  assert.equal(model.allIds(p).size, model.allIds(view).size, "one id space for the whole file");
  model.addVariable(view, { name: "limit", type: "INT", section: "VAR" });
  assert.equal(p.pous[0].variables[3].name, "limit");
  assert.equal(p.variables.length, 7, "program variables untouched");
});

test("model: add, rename, find users of and move FUNCTIONs", () => {
  const model = require("../web-ide/ladder/ld-model");
  const p = JSON.parse(read("examples/weigh-ld-body.ld.json"));
  const st = model.addFunction(p, "Clamp", "ST");
  const ld = model.addFunction(p, "Scale", "LD");
  assert.equal(st.source.split("\n")[0], "FUNCTION Clamp : INT");
  assert.deepEqual([ld.language, ld.returnType, ld.variables.length, ld.rungs.length], ["LD", "INT", 1, 0]);
  assert.deepEqual(model.pouUsers(p, "f1"), ["program"]);
  assert.deepEqual(model.pouUsers(p, st.id), []);
  model.renamePou(p, "f1", "WEIGH2");
  assert.equal(p.rungs[0].logic.series[1].call, "WEIGH2", "the program's call follows");
  assert.equal(p.pous[0].rungs[0].logic.series[3].out, "WEIGH2", "the result inside its own body follows");
  assert.equal(model.movePou(p, ld.id, -1), true);
  assert.deepEqual(p.pous.map(x => x.name), ["WEIGH2", "Scale", "Clamp"]);
  assert.equal(model.movePou(p, "f1", -1), false);
  model.renameVariable(p, "tare", "tare_w");
  assert.equal(p.rungs[0].logic.series[1].args.tare_weight, "tare_w", "function box inputs follow a variable rename");
  const r = check.checkObject(p);
  assert.equal(r.ok, true, check.formatErrors(r.errors));
});

// ------------------------------------------ palette functions (plan D, D4)

test("palette: callable FUNCTIONs per scope, user boxes start unwired, standard picker groups", () => {
  const catalog = require("../web-ide/ladder/ld-catalog");
  const model = require("../web-ide/ladder/ld-model");
  const edit = require("../web-ide/ladder/ld-edit");
  const p = JSON.parse(read("examples/weigh-ld-body.ld.json"));
  const calc = model.addFunction(p, "Calc", "ST");
  const names = view => catalog.callableFunctions(view).map(x => x.name);
  assert.deepEqual(names(p), ["WEIGH", "Calc"], "the PROGRAM may call all of them");
  assert.deepEqual(names(model.scopeView(p, { kind: "function", id: "f1" })), [], "WEIGH may call none (none above it)");
  model.movePou(p, calc.id, -1);
  assert.deepEqual(names(model.scopeView(p, { kind: "function", id: "f1" })), ["Calc"]);
  assert.deepEqual(edit.create(p, { kind: "call", call: "WEIGH" }).node.args, {}, "a FUNCTION of the file: inputs keep their default");
  assert.deepEqual(edit.create(p, { kind: "call", call: "SUB" }).node.args, { IN1: "", IN2: "" }, "a standard function: all inputs listed");
  const groups = catalog.standardFunctionGroups();
  assert.deepEqual(groups.map(g => g[0]),
    ["Arithmetic", "Numeric", "Comparison", "Selection", "Bitwise", "Bit shift", "Time", "Conversion", "String"]);
  for (const [, list] of groups) for (const n of list) assert.equal(catalog.isStandardFunction(n), true, n);
  assert.ok(groups.find(g => g[0] === "Conversion")[1].includes("BCD_TO_INT"));
  assert.ok(groups.find(g => g[0] === "Time")[1].includes("MUL_TIME"));
});

test("the palette offers every standard function of the engine, and a function box suggests every conversion", () => {
  const catalog = require("../web-ide/ladder/ld-catalog");
  const listed = [].concat(...catalog.standardFunctionGroups().map(g => g[1]));
  for (const name of require("../engine-js/functions").names()) assert.ok(listed.includes(name), `${name} is in no picker group`);
  const suggested = catalog.functionSuggestions();
  for (const name of listed) assert.ok(suggested.includes(name), name);
  for (const name of ["INT_TO_REAL", "TIME_TO_DINT", "WORD_TO_BYTE", "LREAL_TO_TIME", "STRING_TO_DINT"]) assert.ok(suggested.includes(name), name);
  assert.equal(new Set(suggested).size, suggested.length, "no duplicates");
  for (const name of suggested) assert.equal(catalog.isStandardFunction(name), true, name);
});

test("function boxes newly offered: AND on WORDs, MAX and GT on TIME, MUL_TIME, NOT", () => {
  const call = (id, fn, args, out) => Object.assign({ id, call: fn, args }, out ? { out } : {});
  const doc = project([], [
    v("W1", "WORD", "VAR", { init: "16#FF0F" }), v("W2", "WORD", "VAR", { init: "16#0FF0" }), v("W", "WORD"), v("NW", "WORD"),
    v("Steps", "INT", "VAR", { init: "0" }), v("Step", "TIME", "VAR", { init: "T#500ms" }), v("MinTime", "TIME", "VAR", { init: "T#500ms" }),
    v("Half", "TIME"), v("Long", "BOOL"), v("Y1", "BOOL"), v("Y2", "BOOL"), v("Y3", "BOOL")
  ], [
    { id: "r1", logic: { id: "s1", series: [call("b1", "AND", { IN1: "W1", IN2: "W2" }, "W"), call("b2", "NOT", { IN: "@b1" }, "NW")] },
      outputs: [coil("o1", "Y1")] },
    { id: "r2", logic: { id: "s2", series: [call("b3", "MUL_TIME", { IN1: "Step", IN2: "Steps" }), call("b4", "MAX", { IN1: "@b3", IN2: "MinTime" }, "Half")] },
      outputs: [coil("o2", "Y2")] },
    { id: "r3", logic: call("b5", "GT", { IN1: "Half", IN2: "T#1s" }, "Long"), outputs: [coil("o3", "Y3")] }
  ]);
  const vm = new VirtualMachine(load(doc).compile.generated.st);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("W"), vm.get("NW"), vm.get("Y1")], [0x0F00, 0xF0FF, true]);
  assert.deepEqual([vm.get("Half"), vm.get("Long")], [500, false], "0 steps: MAX keeps the 0.5 s minimum");
  vm.set("Steps", 3);
  vm.scan({}, { now: 100 });
  assert.deepEqual([vm.get("Half"), vm.get("Long")], [1500, true]);
});
