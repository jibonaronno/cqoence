// Ladder format v2: IEC 61131-3 EN/ENO (FORMAT-v2.md §4.2, §9a, §11).
// Block power through EN/ENO, `call` function boxes, and reading v1 files.
// Run: node --test test/ld-en-eno.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const check = require("../web-ide/ladder/ld-check");

const LADDER = path.join(__dirname, "..", "web-ide", "ladder");
const read = name => fs.readFileSync(path.join(LADDER, name), "utf8");
const statements = st => st.split("\n").map(l => l.trimEnd()).filter(l => l.trim() !== "" && !l.trim().startsWith("(*"));

function body(st) {
  const lines = st.split("\n");
  let i = lines.findIndex(l => l.startsWith("PROGRAM "));
  for (let k = i; k < lines.length; k++) if (lines[k] === "END_VAR") i = k;
  return statements(lines.slice(i + 1).join("\n"));
}

function load(doc) {
  const r = check.checkText(typeof doc === "string" ? doc : JSON.stringify(doc));
  assert.equal(r.ok, true, check.formatErrors(r.errors));
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  return r;
}

// "path: message" lines of a file that must be rejected.
function rejected(doc) {
  const r = check.checkObject(doc);
  assert.equal(r.ok, false, "expected the file to be rejected");
  return { stage: r.stage, text: check.formatErrors(r.errors) };
}

const v = (name, type, extra) => Object.assign({ name, type, section: "VAR" }, extra);
const project = (variables, rungs, extra) =>
  Object.assign({ format: "st-ide-ladder", version: 2, program: "Main", variables, rungs }, extra);
const no = (id, name) => ({ id, contact: "NO", var: name });
const coil = (id, name) => ({ id, coil: "normal", var: name });
const rung = (logic, outputs) => ({ id: "r1", logic, outputs: outputs || [coil("o1", "Y")] });

// ------------------------------------------------------- spec example

test("FORMAT-v2.md §9a and examples/weigh-en-eno: generated ST matches and compiles", () => {
  const md = read("FORMAT-v2.md");
  const json = /## 9a\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1];
  const st = /## 9a\.[\s\S]*?```st\n([\s\S]*?)```/.exec(md)[1];
  assert.deepEqual(JSON.parse(json), JSON.parse(read("examples/weigh-en-eno.ld.json")), "doc and example file agree");
  const r = load(json);
  assert.deepEqual(body(r.compile.generated.st), body(st));
  assert.deepEqual(body(r.compile.generated.st), body(read("examples/weigh-en-eno.st")));
});

test("WEIGH chain behaves like IEC 61131-3 Annex F, errors give ENO = FALSE", () => {
  const vm = new VirtualMachine(load(read("examples/weigh-en-eno.ld.json")).compile.generated.st);
  const scan = command => { vm.image.set("%IX0.0", command); vm.scan({}, { now: 0 }); };

  scan(true);
  assert.equal(vm.get("gross_int"), 250);
  assert.equal(vm.get("net_weight"), 0x230, "250 - 20 = 230 in BCD");
  assert.equal(vm.image.get("%QX0.0"), true, "weigh_ok");

  vm.set("tare_weight", 300);
  scan(true);
  assert.equal(vm.image.get("%QX0.0"), false, "negative net weight: INT_TO_BCD fails, ENO FALSE");
  assert.equal(vm.get("net_int"), -50, "SUB ran");
  assert.equal(vm.get("net_weight"), 0x230, "out keeps its last good value");

  vm.set("tare_weight", 20);
  vm.set("gross_weight", 0x0300);
  scan(false);
  assert.equal(vm.image.get("%QX0.0"), false, "no command: no weighing");
  assert.equal(vm.get("gross_int"), 250, "boxes did not run, outputs unchanged");
});

test("TON with powerIn EN freezes while the rung is off", () => {
  const vm = new VirtualMachine(load(read("examples/weigh-en-eno.ld.json")).compile.generated.st);
  let now = 0;
  const run = (ready, ms) => {
    for (let t = 0; t <= ms; t += 100) {
      vm.image.set("%IX0.0", true);
      vm.image.set("%IX0.1", ready);
      vm.scan({}, { now });
      now += 100;
    }
  };
  run(false, 300);
  assert.equal(vm.get("timer_ok"), false, "EN off: ENO FALSE");
  assert.equal(vm.get("T1.ET"), 0, "EN off: TON body did not run");
  run(true, 2100);
  assert.equal(vm.get("settled"), true);
  assert.equal(vm.get("timer_ok"), true);
  run(false, 100);
  assert.equal(vm.get("timer_ok"), false);
  assert.equal(vm.get("T1.Q"), true, "outputs frozen while EN is off");
});

// --------------------------------------------------------- generation

test("call boxes: no power before, user FUNCTION outs and defaults, inside a parallel", () => {
  const pous = [{ id: "p1", name: "Split", kind: "FUNCTION",
    source: "FUNCTION Split : INT\nVAR_INPUT X : INT; K : INT := 10; END_VAR\nVAR_OUTPUT Rest : INT; END_VAR\nSplit := X / K;\nRest := X MOD K;\nEND_FUNCTION" }];
  const doc = project([v("A", "BOOL"), v("N", "INT", { init: "47" }), v("Q", "INT"), v("R", "INT"), v("S", "INT"), v("Y", "BOOL")], [
    rung({ id: "n1", call: "Split", args: { X: "N" }, out: "Q", outs: { Rest: "R" } }),
    { id: "r2", logic: { id: "n2", parallel: [no("n3", "A"), { id: "n4", call: "ADD", args: { IN1: "N", IN2: "1", IN3: "2" }, out: "S" }] },
      outputs: [coil("o2", "Y")] }
  ], { pous });
  const r = load(doc);
  assert.deepEqual(body(r.compile.generated.st), [
    "LD_R_1 := Split(EN := TRUE, X := N, Rest => R, ENO => LD_ENO_1);",
    "IF LD_ENO_1 THEN Q := LD_R_1; END_IF;",
    "Y := LD_ENO_1;",
    "LD_P_1 := A;",
    "LD_R_2 := ADD(EN := TRUE, IN1 := N, IN2 := 1, IN3 := 2, ENO => LD_ENO_2);",
    "IF LD_ENO_2 THEN S := LD_R_2; END_IF;",
    "Y := LD_P_1 OR LD_ENO_2;",
    "END_PROGRAM"
  ]);
  const vm = new VirtualMachine(r.compile.generated.st);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("Q"), vm.get("R"), vm.get("S")], [4, 7, 50], "K kept its default 10");
});

test("a FUNCTION_BLOCK with no BOOL pins sits on a rung through EN/ENO", () => {
  const pous = [{ id: "p1", name: "Scale", kind: "FUNCTION_BLOCK",
    source: "FUNCTION_BLOCK Scale\nVAR_INPUT Raw : INT; END_VAR\nVAR_OUTPUT Pct : INT; END_VAR\nPct := Raw / 40;\nEND_FUNCTION_BLOCK" }];
  const doc = project([v("A", "BOOL"), v("S1", "Scale"), v("P", "INT"), v("Y", "BOOL")], [
    rung({ id: "n1", series: [no("n2", "A"), { id: "n3", block: "Scale", instance: "S1", pins: { Raw: "4000" }, outs: { Pct: "P" } }] })
  ], { pous });
  const r = load(doc);
  assert.deepEqual(body(r.compile.generated.st), ["S1(EN := A, Raw := 4000);", "P := S1.Pct;", "Y := S1.ENO;", "END_PROGRAM"]);
  const vm = new VirtualMachine(r.compile.generated.st);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("P"), vm.get("Y")], [0, false], "A off: body skipped");
  vm.set("A", true);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("P"), vm.get("Y")], [100, true]);
});

// --------------------------------------------------------- validation

test("call boxes: meaning errors", () => {
  const pous = [
    { id: "p1", name: "Inc", kind: "FUNCTION", source: "FUNCTION Inc\nVAR_IN_OUT N : INT; END_VAR\nN := N + 1;\nEND_FUNCTION" },
    { id: "p2", name: "Log", kind: "FUNCTION", source: "FUNCTION Log\nVAR_INPUT X : INT; END_VAR\nEND_FUNCTION" },
    { id: "p3", name: "FB", kind: "FUNCTION_BLOCK", source: "FUNCTION_BLOCK FB\nVAR_INPUT I : BOOL; END_VAR\nVAR_OUTPUT O : BOOL; END_VAR\nEND_FUNCTION_BLOCK" }
  ];
  const vars = [v("A", "BOOL"), v("N", "INT"), v("Y", "BOOL")];
  const one = (node, extra) => rejected(project(vars, [rung(node)], Object.assign({ pous }, extra))).text;

  assert.match(one({ id: "n1", call: "NOPE", args: {}, out: "N" }), /call: unknown function "NOPE"/);
  assert.match(one({ id: "n1", call: "FB", args: {} }), /"FB" is a FUNCTION_BLOCK; place it as a block/);
  assert.match(one({ id: "n1", call: "SUB", args: { IN1: "N" }, out: "N" }), /SUB needs IN2 \(a function box names every argument\)/);
  assert.match(one({ id: "n1", call: "ADD", args: { IN1: "N", IN2: "1", EN: "A" }, out: "N" }), /args\.EN: EN carries the rung power/);
  assert.match(one({ id: "n1", call: "ADD", args: { IN1: "N", IN2: "1" }, out: "A" }), /cannot assign/i);
  assert.match(one({ id: "n1", call: "ADD", args: { IN1: "N", IN2: "Nope" }, out: "N" }), /undeclared variable "Nope"/);
  assert.match(one({ id: "n1", call: "Inc", args: { N: "N" } }), /Inc has VAR_IN_OUT N and cannot be a function box/);
  assert.match(one({ id: "n1", call: "Log", args: { X: "1" }, out: "N" }), /out: Log returns no value/);
  assert.match(one({ id: "n1", call: "Log", args: { Z: "1" } }), /args\.Z: Log has no input "Z"/);
  assert.match(one({ id: "n1", call: "Log", args: { X: "TRUE" } }), /args\.X: .*INT/);
});

test("call boxes: out is optional (the result may only be wired on)", () => {
  load(project([v("N", "INT"), v("Y", "BOOL")], [rung({ id: "n1", call: "ABS", args: { IN: "N" } })]));
});

test("blocks: EN/ENO only as power pins", () => {
  const vars = [v("A", "BOOL"), v("T1", "TON"), v("Y", "BOOL"), v("Q", "BOOL")];
  const one = node => rejected(project(vars, [rung(node)])).text;
  assert.match(one({ id: "n1", block: "TON", instance: "T1", pins: { EN: "A", PT: "T#1s" } }), /pins\.EN: EN only takes rung power: set powerIn to EN/);
  assert.match(one({ id: "n1", block: "TON", instance: "T1", pins: { PT: "T#1s" }, outs: { ENO: "Q" } }), /outs\.ENO: ENO only carries rung power: set powerOut to ENO/);
  assert.match(one({ id: "n1", block: "TON", instance: "T1", powerIn: "XYZ" }), /powerIn: TON has no input "XYZ"/);
  assert.match(one({ id: "n1", block: "TON", instance: "T1", powerIn: "PT" }), /powerIn: TON\.PT is TIME, power needs BOOL/);
  // EN as power with the default power output Q is fine; lower case works like ST.
  load(project(vars, [rung({ id: "n1", block: "TON", instance: "T1", powerIn: "en", pins: { IN: "A", PT: "T#1s" } })]));
});

// ------------------------------------------------------------ versions

test("version 1 files are read and upgraded; v2 features need version 2", () => {
  const v1 = project([v("A", "BOOL"), v("Y", "BOOL")], [rung(no("n1", "A"))], { version: 1 });
  const r = load(v1);
  assert.equal(r.upgradedFrom, 1);
  assert.equal(r.project.version, 2);
  assert.equal(v1.version, 1, "the input object is not changed");
  assert.equal(load(Object.assign({}, v1, { version: 2 })).upgradedFrom, null);

  const withCall = project([v("N", "INT"), v("Y", "BOOL")], [rung({ id: "n1", call: "ABS", args: { IN: "N" }, out: "N" })], { version: 1 });
  assert.deepEqual(rejected(withCall), { stage: 3, text: 'rungs[0].logic: "call" boxes need "version": 2' });

  const withEn = project([v("A", "BOOL"), v("T1", "TON"), v("Y", "BOOL")],
    [rung({ id: "n1", block: "TON", instance: "T1", powerIn: "EN", powerOut: "ENO", pins: { IN: "A", PT: "T#1s" } })], { version: 1 });
  assert.deepEqual(rejected(withEn), {
    stage: 3,
    text: 'rungs[0].logic.powerIn: EN as power input needs "version": 2\nrungs[0].logic.powerOut: ENO as power output needs "version": 2'
  });
});
