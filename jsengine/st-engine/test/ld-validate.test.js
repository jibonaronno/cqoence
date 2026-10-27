// Ladder load stage 4: meaning checks (web-ide/ladder/ld-validate.js).
// Run: node --test test/ld-validate.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, classifyOperand } = require("../web-ide/ladder/ld-validate");
const { checkShape } = require("../web-ide/ladder/ld-schema");

const v = (name, type, section, extra) => Object.assign({ name, type, section: section || "VAR" }, extra);

function project(variables, rungs, extra) {
  return Object.assign({ format: "st-ide-ladder", version: 2, program: "Main", variables, rungs }, extra);
}

const rung = (id, logic, outputs) => ({ id, logic, outputs });
const coil = (id, name, kind) => ({ id, coil: kind || "normal", var: name });

// Messages as "path: message" lines; also asserts that the shape was valid.
function messages(doc) {
  assert.deepEqual(checkShape(doc), [], "test file has a valid shape");
  return validate(doc).map(e => `${e.path}: ${e.message}`);
}

test("operands are variables or literals", () => {
  assert.deepEqual(classifyOperand("Start"), { kind: "var", name: "Start" });
  assert.equal(classifyOperand("T#5s").type, "TIME");
  assert.equal(classifyOperand("-5").type, "ANY_INT");
  assert.equal(classifyOperand("16#FF").kind, "literal");
  assert.equal(classifyOperand("INT#5").type, "INT");
  assert.equal(classifyOperand("'txt'").type, "STRING");
  assert.equal(classifyOperand("A + B").kind, "bad");
  assert.deepEqual(classifyOperand(" T1 . Q "), { kind: "member", name: "T1.Q", instance: "T1", pin: "Q" });
  assert.equal(classifyOperand("A.B.C").kind, "bad");
  assert.equal(classifyOperand("A[1]").kind, "bad");
  assert.equal(classifyOperand("1; X := 2").kind, "bad");
  assert.equal(classifyOperand("").kind, "bad");
});

test("names: identifier rule, keywords, LD_ prefix, duplicates", () => {
  const doc = project([
    v("IF", "BOOL"), v("LD_X", "BOOL"), v("a__b", "BOOL"), v("9x", "BOOL"),
    v("Motor", "BOOL"), v("motor", "BOOL"), v("Main", "BOOL"), v("TON", "BOOL"), v("Int", "BOOL")
  ], []);
  assert.deepEqual(messages(doc), [
    'variables[0].name: "IF" is a reserved word',
    'variables[1].name: "LD_X" must not start with "LD_" (reserved for generated names)',
    'variables[2].name: "a__b" must not contain "__"',
    'variables[3].name: "9x" is not a valid ST name',
    'variables[5]: "motor" is already used by variables[4]',
    'variables[6]: "Main" is already used by program',
    'variables[7].name: "TON" is a standard function block',
    'variables[8].name: "Int" is a type name'
  ]);
});

test("variables: types, addresses and initial values", () => {
  const doc = project([
    v("A", "BOOL", "VAR_INPUT", { address: "%IX0.9" }),
    v("B", "INT", "VAR", { address: "%MX0.0" }),
    v("C", "WORD", "VAR", { address: "%MW2", init: "16#FF" }),
    v("D", "Foo"),
    v("T", "TON", "VAR", { address: "%MX1.0", init: "1" }),
    v("E", "INT", "VAR", { init: "T#5s" }),
    v("F", "INT", "VAR", { init: "A" }),
    v("G", "time_of_day", "VAR", { init: "TOD#12:00:00" }),
    v("H", "INT", "VAR", { address: "%MW2" })
  ], []);
  assert.deepEqual(messages(doc), [
    "variables[0].address: %IX0.9: bit number must be 0..7",
    "variables[1].address: %MX0.0 cannot hold INT",
    'variables[3].type: unknown type "Foo"',
    "variables[4].address: a block instance cannot have an address",
    "variables[4].init: a block instance cannot have an initial value",
    '"T#5s" is not a valid INT value (assignment to LD_V: cannot assign TIME to INT)',
    'variables[6].init: must be a INT literal, got "A"',
    "variables[8].address: %MW2 is also used with type WORD"
  ].map((m, i) => (i === 5 ? `variables[5].init: ${m}` : m)));
});

test("contacts and coils need declared BOOL variables", () => {
  const doc = project([v("Count", "INT"), v("Y", "BOOL"), v("T1", "TON")], [
    rung("r1", { id: "n1", series: [{ id: "n2", contact: "NO", var: "Count" }, { id: "n3", contact: "P", var: "Strt" }] },
      [coil("o1", "T1"), coil("o2", "Count", "set")])
  ]);
  assert.deepEqual(messages(doc), [
    'rungs[0].logic.series[0].var: contact needs BOOL, "Count" is INT',
    'rungs[0].logic.series[1].var: undeclared variable "Strt"',
    'rungs[0].outputs[0].var: coil needs BOOL, "T1" is TON',
    'rungs[0].outputs[1].var: coil needs BOOL, "Count" is INT'
  ]);
});

test("ids are unique across the whole file", () => {
  const doc = project([v("A", "BOOL")], [
    rung("r1", { id: "n1", contact: "NO", var: "A" }, [coil("o1", "A")]),
    rung("r1", { id: "o1", contact: "NC", var: "A" }, [coil("", "A")])
  ]);
  assert.deepEqual(messages(doc), [
    'rungs[1].id: duplicate id "r1" (also at rungs[0])',
    'rungs[1].logic.id: duplicate id "o1" (also at rungs[0].outputs[0])',
    "rungs[1].outputs[0].id: id must not be empty"
  ]);
});

test("blocks: instance, power pins, pins and outs", () => {
  const doc = project([
    v("A", "BOOL"), v("Y", "BOOL"), v("N", "INT"), v("S", "STRING"),
    v("T1", "TON"), v("T2", "TON"), v("C1", "CTU")
  ], [
    rung("r1", { id: "n1", block: "TON", instance: "T1", pins: { PV: "5", PT: "S", IN: "A" }, outs: { ET: "N", Q: "Y" } }, [coil("o1", "Y")]),
    rung("r2", { id: "n2", block: "TON", instance: "T1" }, [coil("o2", "Y")]),
    rung("r3", { id: "n3", block: "TOF", instance: "T2", powerIn: "PT", powerOut: "Z" }, [coil("o3", "Y")]),
    rung("r4", { id: "n4", block: "CTU", instance: "C1", powerIn: "cu", pins: { PV: "T#1s", R: "A" }, outs: { CV: "A" } }, [coil("o4", "Y")]),
    rung("r5", { id: "n5", block: "NOPE", instance: "A" }, [coil("o5", "Y")])
  ]);
  assert.deepEqual(messages(doc), [
    'rungs[0].logic.pins.PV: TON has no input "PV"',
    'rungs[0].logic.pins.PT: needs TIME, "S" is STRING',
    "rungs[0].logic.pins.IN: IN is the power input and takes rung power",
    "rungs[0].logic.outs.ET: cannot store TIME in \"N\" (INT)",
    "rungs[0].logic.outs.Q: Q is the power output and carries rung power",
    'rungs[1].logic.instance: instance "T1" is already placed at rungs[0].logic',
    'rungs[2].logic.instance: "T2" is TON, the block is TOF',
    "rungs[2].logic.powerIn: TOF.PT is TIME, power needs BOOL",
    'rungs[2].logic.powerOut: TOF has no output "Z"',
    '"T#1s" is not a valid INT value (assignment to LD_V: cannot assign TIME to INT)',
    'rungs[3].logic.outs.CV: cannot store INT in "A" (BOOL)',
    'rungs[4].logic.block: unknown block "NOPE"',
    'rungs[4].logic.instance: "A" is BOOL, the block is NOPE'
  ].map(m => (m.startsWith('"T#1s"') ? `rungs[3].logic.pins.PV: ${m}` : m)));
});

test("compare, move and func are type checked", () => {
  const doc = project([v("A", "BOOL"), v("N", "INT"), v("S", "STRING"), v("T", "TIME"), v("T1", "TON")], [
    rung("r1", { id: "n1", series: [
      { id: "n2", compare: "GT", left: "N", right: "10" },
      { id: "n3", compare: "EQ", left: "S", right: "T" },
      { id: "n4", compare: "LT", left: "T1", right: "N + 1" }
    ] }, [
      { id: "o1", move: "T#2s", to: "T" },
      { id: "o2", move: "S", to: "N" },
      { id: "o3", func: "ADD", args: ["N", "1"], out: "N" },
      { id: "o4", func: "ADD", args: ["N", "S"], out: "N" },
      { id: "o5", func: "FOO", args: [], out: "N" },
      { id: "o6", move: "1", to: "T1" }
    ])
  ]);
  const m = messages(doc);
  assert.equal(m.length, 7, m.join("\n"));
  assert.equal(m[0], "rungs[0].logic.series[1]: cannot compare S = T (STRING with TIME)");
  assert.equal(m[1], 'rungs[0].logic.series[2].left: "T1" is a TON instance, not a value');
  assert.match(m[2], /^rungs\[0\]\.logic\.series\[2\]\.right: "N \+ 1" is not a variable name or a literal/);
  assert.equal(m[3], 'rungs[0].outputs[1].move: needs INT, "S" is STRING');
  assert.match(m[4], /^rungs\[0\]\.outputs\[3\]: /);
  assert.equal(m[5], 'rungs[0].outputs[4].func: unknown function "FOO"');
  assert.equal(m[6], 'rungs[0].outputs[5].to: "T1" is a TON instance, not a value');
});

test("expr and execute text rules", () => {
  const doc = project([v("A", "BOOL"), v("N", "INT")], [
    rung("r1", { id: "n1", series: [
      { id: "n2", expr: "N > 1; N := 0" },
      { id: "n3", expr: "  " },
      { id: "n4", expr: "LD_P_1 OR A" }
    ] }, [
      { id: "o1", execute: "IF A THEN RETURN; END_IF;" },
      { id: "o2", execute: "EXIT;" },
      { id: "o3", execute: "FOR N := 1 TO 3 DO EXIT; END_FOR;" },
      { id: "o4", execute: "VAR x : INT; END_VAR" },
      { id: "o5", execute: "N := 'unterminated" }
    ])
  ]);
  assert.deepEqual(messages(doc), [
    "rungs[0].logic.series[0].expr: must be one condition, not statements (no ';')",
    "rungs[0].logic.series[1].expr: must not be empty",
    'rungs[0].logic.series[2].expr: "LD_P_1" is a generated name and cannot be used',
    "rungs[0].outputs[0].execute: RETURN is not allowed in an execute box",
    "rungs[0].outputs[1].execute: EXIT is only allowed inside a loop",
    'rungs[0].outputs[3].execute: "VAR" is not allowed in an execute box'
  ]);
});

test("POUs: names, clashes, kind and source", () => {
  const fb = (id, name, source, kind) => ({ id, name, kind: kind || "FUNCTION_BLOCK", source });
  const doc = project([v("P1", "FB_Pump"), v("Q", "Clamp"), v("Y", "BOOL"), v("N", "INT")], [
    rung("r1", { id: "n1", block: "FB_Pump", instance: "P1", outs: { Speed: "N" } }, [{ id: "o1", func: "Clamp", args: ["N", "1"], out: "N" }]),
    rung("r2", { id: "n2", block: "Clamp", instance: "Q" }, [{ id: "o2", func: "FB_Pump", args: [], out: "N" }])
  ], {
    pous: [
      fb("p1", "FB_Pump", "FUNCTION_BLOCK FB_Pump\nVAR_INPUT Run : BOOL; END_VAR\nVAR_OUTPUT Ok : BOOL; Speed : INT; END_VAR\nOk := Run;\nEND_FUNCTION_BLOCK"),
      fb("p2", "Clamp", "FUNCTION Clamp : INT\nVAR_INPUT X : INT; END_VAR\nClamp := X;\nEND_FUNCTION", "FUNCTION"),
      fb("p3", "ADD", "FUNCTION ADD : INT\nEND_FUNCTION", "FUNCTION"),
      fb("p4", "Other", "FUNCTION_BLOCK Wrong\nEND_FUNCTION_BLOCK"),
      fb("p5", "Two", "FUNCTION_BLOCK Two\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK Three\nEND_FUNCTION_BLOCK"),
      fb("p6", "Broken", "FUNCTION_BLOCK Broken\nVAR x : ; END_VAR\nEND_FUNCTION_BLOCK"),
      fb("p7", "Kind", "FUNCTION Kind : INT\nKind := 1;\nEND_FUNCTION")
    ]
  });
  assert.deepEqual(messages(doc), [
    'pous[2].name: "ADD" is a standard function',
    'pous[3].source: declares "Wrong", but name is "Other"',
    "pous[4].source: must hold exactly one FUNCTION_BLOCK and nothing else (found 2 POUs)",
    "pous[6].source: holds a FUNCTION, but kind is FUNCTION_BLOCK",
    'variables[1].type: "Clamp" is a FUNCTION, not a type',
    "rungs[0].outputs[0].args: Clamp takes 1 argument(s), got 2",
    'rungs[1].logic.block: "Clamp" is a FUNCTION; use a call box or a func output',
    'rungs[1].outputs[0].func: "FB_Pump" is a FUNCTION_BLOCK; place it as a block'
  ]);
});

test("the complete example of FORMAT-v2.md §9 is valid", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const md = fs.readFileSync(path.join(__dirname, "..", "web-ide", "ladder", "FORMAT-v2.md"), "utf8");
  const json = /## 9\.[\s\S]*?```json\n([\s\S]*?)```/.exec(md)[1];
  assert.deepEqual(messages(JSON.parse(json)), []);
});

// FORMAT-v2 §4.1 `instance.output`: IEC 61131-3 Table 32 lets a block's outputs
// be read outside the block, never written; its inputs are not accessible.
test("instance.output: outputs are read anywhere a rung reads, never written", () => {
  const pous = [{ id: "p1", name: "FB_Pump", kind: "FUNCTION_BLOCK",
    source: "FUNCTION_BLOCK FB_Pump\nVAR_INPUT Run : BOOL; END_VAR\nVAR_OUTPUT Ok : BOOL; Speed : INT; END_VAR\nOk := Run; Speed := 5;\nEND_FUNCTION_BLOCK" }];
  const vars = [v("T1", "TON"), v("C1", "CTU"), v("P1", "FB_Pump"), v("A", "BOOL"), v("N", "INT"), v("E", "TIME")];
  const no = (id, name, kind) => ({ id, contact: kind || "NO", var: name });
  const good = project(vars, [
    rung("r1", { id: "n1", series: [no("n2", "t1.q"), no("n3", "C1.Q", "P"), no("n4", "P1.Ok", "NC"), no("n5", "T1.ENO")] }, [coil("o1", "A")]),
    rung("r2", { id: "n6", compare: "GE", left: "T1.ET", right: "T#2s" }, [{ id: "o2", move: "P1.Speed", to: "N" }]),
    rung("r3", { id: "n7", call: "ADD", args: { IN1: "C1.CV", IN2: "P1.Speed" }, out: "N" }, [{ id: "o3", move: "T1.ET", to: "E" }])
  ], { pous });
  assert.deepEqual(messages(good), []);

  const bad = project(vars, [
    rung("r1", { id: "n1", series: [no("n2", "X.Q"), no("n3", "A.Q"), no("n4", "T1.QQ"), no("n5", "T1.ET"), no("n6", "T1.IN")] }, [coil("o1", "T1.Q")]),
    rung("r2", null, [{ id: "o2", move: "1", to: "C1.CV" }, coil("o3", "P1.Run")]),
    rung("r3", { id: "n7", call: "ADD", args: { IN1: "N", IN2: "1" }, out: "P1.Speed" }, [coil("o4", "A")])
  ], { pous });
  assert.deepEqual(messages(bad), [
    'rungs[0].logic.series[0].var: undeclared variable "X"',
    'rungs[0].logic.series[1].var: "A" is not a function block instance, so "A.Q" has no meaning',
    'rungs[0].logic.series[2].var: TON has no output "QQ"',
    'rungs[0].logic.series[3].var: contact needs BOOL, "T1.ET" is TIME',
    'rungs[0].logic.series[4].var: "T1.IN" is an input of TON; only outputs can be read outside the block (IEC 61131-3 Table 32)',
    'rungs[0].outputs[0].var: "T1.Q" is an output of T1 and can only be read (IEC 61131-3 Table 32)',
    'rungs[1].outputs[0].to: "C1.CV" is an output of C1 and can only be read (IEC 61131-3 Table 32)',
    'rungs[1].outputs[1].var: "P1.Run" is an input of FB_Pump; inputs are set only by the block call (IEC 61131-3 Table 32)',
    'rungs[2].logic.out: "P1.Speed" is an output of P1 and can only be read (IEC 61131-3 Table 32)'
  ]);
});

test("instance.output inside an LD FUNCTION: a FUNCTION has no instances", () => {
  const doc = project([v("A", "BOOL")], [], { pous: [{ id: "f1", name: "Fn", kind: "FUNCTION", language: "LD", returnType: "BOOL",
    variables: [v("X", "BOOL", "VAR_INPUT")],
    rungs: [rung("f1r1", { id: "f1n1", contact: "NO", var: "X.Q" }, [coil("f1o1", "Fn")])] }] });
  assert.deepEqual(messages(doc), ['pous[0].rungs[0].logic.var: "X" is not a function block instance, so "X.Q" has no meaning']);
});

test("call box: out may be one of its inputs; types are still checked", () => {
  const vars = [v("X", "INT"), v("Y", "BOOL")];
  const box = (call, args, out) => [rung("r1", { id: "n1", call, args, out }, [coil("o1", "Y")])];
  assert.deepEqual(messages(project(vars, box("SUB", { IN1: "X", IN2: "1" }, "X"))), []);
  assert.deepEqual(messages(project(vars, box("LT", { IN1: "X", IN2: "0" }, "X"))), ["rungs[0].logic: assignment to X: cannot assign BOOL to INT"]);
});
