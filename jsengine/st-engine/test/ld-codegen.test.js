// Ladder -> ST (web-ide/ladder/ld-codegen.js): the generated ST must match the
// spec, compile with STEngine.compile, behave like the ladder, and map errors back.
// Run: node --test test/ld-codegen.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const E = require("../engine-js/index");
const codegen = require("../web-ide/ladder/ld-codegen");
const check = require("../web-ide/ladder/ld-check");

const LADDER = path.join(__dirname, "..", "web-ide", "ladder");
const read = name => fs.readFileSync(path.join(LADDER, name), "utf8");
const statements = st => st.split("\n").map(l => l.trimEnd()).filter(l => l.trim() !== "" && !l.trim().startsWith("(*"));

// Lines after the PROGRAM's last END_VAR, without blanks and comments.
function body(st) {
  const lines = st.split("\n");
  const program = lines.findIndex(l => l.startsWith("PROGRAM "));
  let i = program;
  for (let k = program; k < lines.length; k++) if (lines[k] === "END_VAR") i = k;
  return statements(lines.slice(i + 1).join("\n"));
}

function load(doc) {
  const r = check.checkText(typeof doc === "string" ? doc : JSON.stringify(doc));
  assert.equal(r.ok, true, check.formatErrors(r.errors));
  return r;
}

const v = (name, type, extra) => Object.assign({ name, type, section: "VAR" }, extra);
const project = (variables, rungs, extra) => Object.assign({ format: "st-ide-ladder", version: 2, program: "Main", variables, rungs }, extra);
const no = (id, name) => ({ id, contact: "NO", var: name });
const coil = (id, name, kind) => ({ id, coil: kind || "normal", var: name });

test("FORMAT-v2.md §9: rungs generate exactly the documented ST, which compiles", () => {
  const md = read("FORMAT-v2.md");
  const json = /## 9\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1];
  const st = /## 9\.[\s\S]*?```st\n([\s\S]*?)```/.exec(md)[1];
  const r = load(json);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  assert.deepEqual(body(r.compile.generated.st), body(st));
  const hidden = r.compile.generated.hidden.map(h => `${h.name} : ${h.type}`);
  assert.deepEqual(hidden, ["LD_RT_1 : R_TRIG", "LD_C_1 : BOOL", "LD_P_1 : BOOL", "LD_P_2 : BOOL"]);
});

for (const name of ["toggle-set-reset", "edge-latch-timer", "weigh-function"]) {
  test(`examples/${name}: generated ST matches the hand-written .st and compiles`, () => {
    const r = load(read(`examples/${name}.ld.json`));
    assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
    assert.deepEqual(body(r.compile.generated.st), body(read(`examples/${name}.st`)));
  });
}

test("a block inside a parallel gets the power before the parallel", () => {
  const doc = project([v("A", "BOOL"), v("B", "BOOL"), v("C", "BOOL"), v("Y", "BOOL"), v("T1", "TON"), v("T2", "TOF")], [
    { id: "r1", logic: { id: "n1", series: [no("n2", "A"), { id: "n3", parallel: [
      { id: "n4", series: [no("n5", "B"), { id: "n6", block: "TON", instance: "T1", pins: { PT: "T#1s" } }] },
      no("n7", "C")] }] }, outputs: [coil("o1", "Y")] },
    { id: "r2", logic: { id: "n8", parallel: [no("n9", "C"), { id: "n10", block: "TOF", instance: "T2", pins: { PT: "T#1s" } }] },
      outputs: [coil("o2", "Y", "negated")] }
  ]);
  const r = load(doc);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  assert.deepEqual(body(r.compile.generated.st), [
    "LD_P_1 := A;",
    "T1(IN := LD_P_1 AND B, PT := T#1s);",
    "Y := T1.Q OR (LD_P_1 AND C);",
    "LD_P_2 := C;",
    "T2(IN := TRUE, PT := T#1s);",
    "Y := NOT (LD_P_2 OR T2.Q);",
    "END_PROGRAM"
  ]);
});

test("N contacts, negated coils, always-powered rungs and boxes", () => {
  const doc = project([v("A", "BOOL"), v("B", "BOOL"), v("Y", "BOOL"), v("N", "INT"), v("M", "INT")], [
    { id: "r1", logic: { id: "n1", series: [{ id: "n2", contact: "N", var: "A" }, { id: "n3", contact: "NC", var: "B" }] },
      outputs: [coil("o1", "Y", "negated")] },
    { id: "r2", logic: null, outputs: [coil("o2", "Y"), coil("o3", "B", "negated"), coil("o4", "A", "reset"),
      { id: "o5", move: "5", to: "N" }, { id: "o6", func: "ADD", args: ["N", "1"], out: "M" }, { id: "o7", execute: "N := N + 1;\nM := N;" }] },
    { id: "r3", logic: { id: "n4", compare: "GE", left: "N", right: "M" },
      outputs: [{ id: "o8", func: "MAX", args: ["N", "M"], out: "M" }] }
  ]);
  const r = load(doc);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  assert.deepEqual(body(r.compile.generated.st), [
    "LD_FT_1(CLK := A);",
    "Y := NOT (LD_FT_1.Q AND NOT B);",
    "Y := TRUE;",
    "B := FALSE;",
    "A := FALSE;",
    "N := 5;",
    "M := ADD(N, 1);",
    "N := N + 1;",
    "M := N;",
    "IF (N >= M) THEN M := MAX(N, M); END_IF;",
    "END_PROGRAM"
  ]);
});

test("declarations: sections, addresses, init, globals, comments", () => {
  const doc = project([
    { name: "G", type: "INT", section: "VAR_GLOBAL", address: "%MW10", init: "3", comment: "shared (*not*) nested" },
    { name: "Out", type: "BOOL", section: "VAR_OUTPUT" },
    { name: "In", type: "BOOL", section: "VAR_INPUT", address: "%IX0.1" }
  ], [{ id: "r1", comment: "line one\nline two", logic: no("n1", "In"), outputs: [coil("o1", "Out")] }], { comment: "Top comment" });
  const st = load(doc).compile.generated.st;
  assert.equal(st, [
    "(* Generated from ladder program Main (format v2) *)",
    "(* Top comment *)",
    "",
    "VAR_GLOBAL",
    "  G AT %MW10 : INT := 3;  (* shared ( *not* ) nested *)",
    "END_VAR",
    "",
    "PROGRAM Main",
    "VAR_INPUT",
    "  In AT %IX0.1 : BOOL;",
    "END_VAR",
    "VAR_OUTPUT",
    "  Out : BOOL;",
    "END_VAR",
    "",
    "(* Rung r1: line one line two *)",
    "Out := In;",
    "",
    "END_PROGRAM",
    ""
  ].join("\n"));
});

test("stage 5: errors in user ST text map back to the box and line", () => {
  const base = () => project([v("A", "BOOL"), v("Y", "BOOL"), v("N", "INT"), v("P1", "FB_X")], [
    { id: "r1", logic: { id: "n1", series: [no("n2", "A"), { id: "n3", expr: "N >\n  Missing" }] }, outputs: [coil("o1", "Y")] },
    { id: "r2", logic: no("n4", "A"), outputs: [coil("o2", "Y"), { id: "o3", execute: "N := 1;\nN := Nope;" }] }
  ], { pous: [{ id: "p1", name: "FB_X", kind: "FUNCTION_BLOCK",
    source: "FUNCTION_BLOCK FB_X\nVAR_INPUT I : BOOL; END_VAR\nVAR_OUTPUT Q : BOOL; END_VAR\nQ := I;\nEND_FUNCTION_BLOCK" }] });

  let r = load(base());
  assert.equal(r.runnable, false, "stage 5 failure still loads");
  let e = r.compile.errors[0];
  assert.equal(e.path, "rungs[0].logic.series[1].expr");
  assert.equal(e.userLine, 2);
  assert.equal(e.converterBug, false);
  assert.match(e.message, /Missing/);

  const doc = base();
  doc.rungs[0].logic.series[1].expr = "N > 1";
  r = load(doc);
  e = r.compile.errors[0];
  assert.equal(e.path, "rungs[1].outputs[1].execute");
  assert.equal(e.userLine, 2);
  assert.match(e.message, /Nope/);

  doc.rungs[1].outputs[1].execute = "N := 1;";
  doc.pous[0].source = doc.pous[0].source.replace("Q := I;", "Q := I +;");
  r = load(doc);
  e = r.compile.errors[0];
  assert.equal(e.path, "pous[0].source");
  assert.equal(e.userLine, 4);
  assert.equal(e.converterBug, false);
});

test("line map: every rung, expr and execute has a range; lookup prefers user text", () => {
  const r = load(read("examples/edge-latch-timer.ld.json"));
  const g = r.compile.generated;
  const lines = g.st.split("\n");
  const rungs = g.map.filter(m => m.kind === "rung");
  assert.deepEqual(rungs.map(m => m.id), ["r1", "r2", "r3", "r4", "r5"]);
  for (const m of rungs) assert.ok(lines[m.start - 1].startsWith(`(* Rung ${m.id}`));
  const exec = g.map.find(m => m.kind === "execute");
  assert.equal(lines[exec.start - 1], "IF DebounceTime < T#1s THEN DebounceTime := T#1s; END_IF;");
  assert.equal(codegen.lookup(g.map, exec.start).kind, "execute");
  assert.equal(codegen.lookup(g.map, rungs[2].start + 1).id, "r3");
  const variable = g.map.find(m => m.kind === "variable" && m.id === "Relay");
  assert.match(lines[variable.start - 1], /^ {2}Relay AT %MX0\.0 : BOOL;/);
});

// ------------------------------------------------------------- behaviour

function vmFor(file) {
  const st = load(read(file)).compile.generated.st;
  E.compile(st);
  return new VirtualMachine(st);
}

test("toggle-set-reset: debounced presses toggle the relay", () => {
  const vm = vmFor("examples/toggle-set-reset.ld.json");
  let now = 0;
  const scan = (button, ms) => {
    for (let t = 0; t < ms; t += 10) {
      vm.image.set("%IX0.0", button);
      vm.scan({}, { now });
      now += 10;
    }
  };
  const relay = () => vm.image.get("%MX0.0");   // located variables live in the process image
  scan(false, 50);
  assert.equal(relay(), false);
  scan(true, 20);                     // shorter than DebounceTime (30 ms): ignored
  scan(false, 50);
  assert.equal(relay(), false, "bounce is ignored");
  scan(true, 100);
  assert.equal(relay(), true, "1st press sets");
  scan(false, 50);
  scan(true, 100);
  assert.equal(relay(), false, "2nd press resets");
});

test("FORMAT-v2.md §9: motor latch, timer and counter behave like the ladder", () => {
  const md = read("FORMAT-v2.md");
  const json = /## 9\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1];
  const st = load(json).compile.generated.st;
  const vm = new VirtualMachine(st);
  let now = 0;
  const scan = (start, stop, ms) => {
    for (let t = 0; t <= ms; t += 100) {
      vm.image.set("%IX0.0", start);
      vm.image.set("%IX0.1", stop);
      vm.scan({}, { now });
      now += 100;
    }
  };
  const motor = () => vm.image.get("%QX0.0");
  scan(true, false, 100);
  assert.equal(motor(), true, "start latches the motor");
  scan(false, false, 1000);
  assert.equal(motor(), true, "latch holds");
  assert.equal(vm.get("Lamp"), false, "lamp waits 5 s");
  scan(false, false, 4500);
  assert.equal(vm.get("Lamp"), true, "lamp after 5 s");
  assert.equal(vm.get("Count"), 1, "one rising edge on Start");
  scan(false, true, 100);
  assert.equal(motor(), false, "stop breaks the latch");
});

test("instance.output operands are copied into the ST as written (FORMAT-v2 §4.1)", () => {
  const doc = project([v("A", "BOOL"), v("Y", "BOOL"), v("N", "INT"), v("T1", "TON"), v("C1", "CTU")], [
    { id: "r1", logic: { id: "n1", series: [no("n2", "A"), { id: "n3", block: "TON", instance: "T1", pins: { PT: "T#1s" } }] }, outputs: [coil("o1", "Y")] },
    { id: "r2", logic: { id: "n4", series: [{ id: "n5", contact: "P", var: "T1.Q" }, { id: "n6", block: "CTU", instance: "C1", pins: { PV: "3" } }] }, outputs: [coil("o2", "Y")] },
    { id: "r3", logic: { id: "n7", series: [{ id: "n8", contact: "NC", var: "C1.Q" }, { id: "n9", call: "ADD", args: { IN1: "C1.CV", IN2: "1" } }] },
      outputs: [{ id: "o3", move: "@n9", to: "N" }] }
  ]);
  const r = load(doc);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  const st = body(r.compile.generated.st);
  assert.ok(st.includes("LD_RT_1(CLK := T1.Q);"), st.join("\n"));
  assert.ok(st.includes("LD_R_1 := ADD(EN := NOT C1.Q, IN1 := C1.CV, IN2 := 1, ENO => LD_ENO_1);"), st.join("\n"));
  assert.ok(r.compile.generated.hidden.some(h => h.name === "LD_R_1" && h.type === "INT"), "result typed from CTU.CV");
});

test("a user POU whose ST does not parse is reported at its source, wherever it is used", () => {
  const fb = { id: "p1", name: "FB1", kind: "FUNCTION_BLOCK",
    source: "FUNCTION_BLOCK FB1\nVAR_INPUT RUN : BOOL; END_VAR\nVAR_OUTPUT Q : BOOL; END_VAR\nQ := RUN +;\nEND_FUNCTION_BLOCK" };
  const fn = { id: "p2", name: "FN1", kind: "FUNCTION", source: "FUNCTION FN1 : INT\nVAR_INPUT X : INT; END_VAR\nFN1 := X +;\nEND_FUNCTION" };
  const vars = [v("A", "BOOL"), v("N", "INT"), v("I", "FB1")];
  const uses = {
    "block with default power pins": { id: "n1", block: "FB1", instance: "I" },
    "block with pins and outs": { id: "n1", block: "FB1", instance: "I", powerIn: "RUN", powerOut: "Q", pins: { X: "N" }, outs: { Y: "N" } },
    "function box": { id: "n1", call: "FN1", args: { X: "N" }, out: "N" },
    "function box wired on": { id: "n1", series: [{ id: "n2", call: "FN1", args: { X: "N" } }, { id: "n3", call: "ADD", args: { IN1: "@n2", IN2: "1" }, out: "N" }] },
    "expr": { id: "n1", expr: "FN1(N) > 0" }
  };
  for (const name of Object.keys(uses)) {
    const r = check.checkText(JSON.stringify(project(vars, [{ id: "r1", logic: uses[name], outputs: [coil("o1", "A")] }], { pous: [fb, fn] })));
    assert.equal(r.ok, true, `${name}: ${check.formatErrors(r.errors || [])}`);
    assert.equal(r.runnable, false, name);
    assert.deepEqual(r.compile.errors.map(e => [e.path, e.userLine, e.converterBug]), [["pous[0].source", 4, false]], name);
  }
});

// IEC 61131-3 Annex F.4 (STACK_INT, POP_STK): PTR := SUB(PTR, 1), then EMPTY := LT(PTR, 0)
// reads the new PTR. A box's result may go back into one of its own inputs.
test("a function box may store its result in one of its inputs; the next box reads the new value", () => {
  const twice = { id: "p1", name: "Twice", kind: "FUNCTION", source: "FUNCTION Twice : INT\nVAR_INPUT X : INT; END_VAR\nTwice := X * 2;\nEND_FUNCTION" };
  const doc = project([v("A", "BOOL", { init: "TRUE" }), v("PTR", "INT", { init: "2" }), v("EMPTY", "BOOL"), v("N", "INT", { init: "1" }), v("M", "INT", { init: "3" }), v("Y", "BOOL")], [
    { id: "r1", logic: { id: "n1", series: [no("n2", "A"),
      { id: "n3", call: "SUB", args: { IN1: "PTR", IN2: "1" }, out: "PTR" },
      { id: "n4", call: "LT", args: { IN1: "PTR", IN2: "0" }, out: "EMPTY" }] }, outputs: [coil("o1", "Y")] },
    { id: "r2", logic: { id: "n5", call: "Twice", args: { X: "N" }, out: "N" }, outputs: [{ id: "o2", func: "ADD", args: ["M", "1"], out: "M" }] }
  ], { pous: [twice] });
  const r = load(doc);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  const vm = new VirtualMachine(r.compile.generated.st);
  const scan = () => { vm.scan({}, { now: 0 }); return [vm.get("PTR"), vm.get("EMPTY"), vm.get("N"), vm.get("M")]; };
  assert.deepEqual([scan(), scan(), scan()], [[1, false, 2, 4], [0, false, 4, 5], [-1, true, 8, 6]]);
});

// FORMAT-v2 §3, §4.1: array variables and elements are copied into the ST as written.
test("arrays: elements in contacts, coils, boxes and moves; whole arrays into an LD FUNCTION", () => {
  const sum = { id: "f1", name: "SUM3", kind: "FUNCTION", language: "LD", returnType: "INT",
    variables: [v("A", "ARRAY[1..3] OF INT", { section: "VAR_INPUT" })],
    rungs: [{ id: "f1r1", logic: { id: "f1n1", call: "ADD", args: { IN1: "A[1]", IN2: "A[2]", IN3: "A[3]" }, out: "SUM3" }, outputs: [coil("f1o1", "ENO")] }] };
  const doc = project([v("T", "ARRAY[1..3] OF INT", { init: "[10, 20, 30]" }), v("F", "ARRAY[0..1] OF BOOL", { init: "[TRUE, FALSE]" }),
    v("I", "INT", { init: "1" }), v("S", "INT"), v("Y", "BOOL")], [
    { id: "r1", logic: { id: "n1", series: [no("n2", "F[0]"), { id: "n3", call: "ADD", args: { IN1: "T[I]", IN2: "1" }, out: "T[I]" }] },
      outputs: [coil("o1", "F[1]"), { id: "o2", move: "T[3]", to: "T[2]" }] },
    { id: "r2", logic: { id: "n4", call: "SUM3", args: { A: "T" }, out: "S" }, outputs: [coil("o3", "Y")] }
  ], { pous: [sum] });
  const r = load(doc);
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  const st = r.compile.generated.st;
  assert.match(st, /T : ARRAY\[1\.\.3\] OF INT := \[10, 20, 30\];/);
  assert.match(st, /LD_R_1 := ADD\(EN := F\[0\], IN1 := T\[I\], IN2 := 1, ENO => LD_ENO_1\);/);
  assert.ok(r.compile.generated.hidden.some(h => h.name === "LD_R_1" && h.type === "INT"), "result typed from the element");
  const vm = new VirtualMachine(st);
  vm.scan({}, { now: 0 });
  assert.deepEqual([vm.get("T[1]"), vm.get("T[2]"), vm.get("T[3]"), vm.get("F[1]"), vm.get("S")], [11, 30, 30, true, 71]);
});
