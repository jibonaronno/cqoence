// "What it does" for a selected element (web-ide/ladder/ld-help.js): operation,
// inputs and outputs with types and connections, on TEST01 programs.
// Run: node --test test/ld-help.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const catalog = require("../web-ide/ladder/ld-catalog");
const check = require("../web-ide/ladder/ld-check");
const help = require("../web-ide/ladder/ld-help");

const DIR = path.join(__dirname, "..", "web-ide", "ladder", "tests", "TEST01");
const load = file => check.checkText(fs.readFileSync(path.join(DIR, file), "utf8")).project;
const scopeOf = p => ({ variables: p.variables, file: p });
const find = (p, test) => {
  let hit = null;
  const walk = n => {
    if (!n || hit) return;
    if (n.series) return n.series.forEach(walk);
    if (n.parallel) return n.parallel.forEach(walk);
    if (test(n)) hit = n;
  };
  for (const r of p.rungs) { walk(r.logic); r.outputs.forEach(o => { if (!hit && test(o)) hit = o; }); }
  return hit;
};
const row = (list, name) => list.find(x => x.name === name);

test("every function in the palette's standard function list is described", () => {
  for (const [, names] of catalog.standardFunctionGroups()) {
    for (const name of names) assert.ok(help.FN[name] || /_TO_/.test(name), name);
  }
  for (const name of Object.keys(require("../engine-js/stdlib").FB_DEFS)) assert.ok(help.FB[name], name);
});

test("F04: the ADD function box lists EN, IN1 : ANY_NUM (here INT), IN2 literal, ENO and the result", () => {
  const p = load("F04_STACK_INT.ld.json");
  const add = find(p, n => n.call === "ADD");
  const d = help.describe(add, scopeOf(p));
  assert.match(d.operation, /^ADD: Sum/);
  assert.deepEqual(d.inputs.map(x => x.name), ["EN", "IN1", "IN2"]);
  assert.deepEqual(row(d.inputs, "IN1"), { name: "IN1", type: "ANY_NUM", connected: "PTR", note: "here INT" });
  assert.equal(row(d.inputs, "IN2").note, "literal");
  assert.deepEqual(d.outputs.map(x => x.name), ["ENO", "result"]);
  assert.equal(row(d.outputs, "result").connected, "PTR");
  assert.match(row(d.outputs, "result").note, /written only when ENO is TRUE/);
});

test("F04: contacts and coils say what they do with their variable", () => {
  const p = load("F04_STACK_INT.ld.json");
  const pc = find(p, n => n.contact === "P" && n.var === "PUSH");
  assert.match(help.describe(pc, scopeOf(p)).operation, /^Rising edge contact: .* one scan when PUSH goes from FALSE to TRUE/);
  const reset = find(p, n => n.coil === "reset");
  const d = help.describe(reset, scopeOf(p));
  assert.match(d.operation, /^Reset coil: OFLO := FALSE/);
  assert.deepEqual(d.outputs[0], { name: "OFLO", type: "BOOL", connected: "OFLO", note: "written" });
});

test("F03: a user FUNCTION_BLOCK shows its declared pins, connections and its description", () => {
  const p = load("F03_FWD_REV_MON.ld.json");
  const block = find(p, n => n.block === "CMD_MONITOR");
  let d = help.describe(block, scopeOf(p));
  assert.match(d.operation, /^CMD_MONITOR \(function block of this file\)/);
  assert.deepEqual(row(d.inputs, "T_CMD_MAX"), { name: "T_CMD_MAX", type: "TIME", connected: "T_FWD_MAX", note: "" });
  assert.equal(row(d.inputs, "AUTO_CMD").connected, "rung", "the power input");
  assert.equal(row(d.outputs, "CMD").connected, "FWD_MON.CMD");
  // The POU's comment (its Description field) is used first.
  p.pous.find(x => x.name === "CMD_MONITOR").comment = "Monitors a command and its feedback";
  d = help.describe(block, scopeOf(p));
  assert.equal(d.operation, "CMD_MONITOR (function block of this file): Monitors a command and its feedback");
});

test("standard blocks: TON pins with meanings", () => {
  const p = load("F07_GRAVEL.ld.json");
  const ton = find(p, n => n.block === "TON");
  if (!ton) return;
  const d = help.describe(ton, scopeOf(p));
  assert.match(d.operation, /^TON: On-delay timer/);
  assert.equal(row(d.inputs, "PT").type, "TIME");
  assert.equal(row(d.outputs, "ET").note, "elapsed time");
});

test("every element of every TEST01 file has an operation sentence", () => {
  for (const file of fs.readdirSync(DIR).filter(f => f.endsWith(".ld.json"))) {
    const p = load(file);
    const walk = n => {
      if (!n) return;
      const d = help.describe(n, scopeOf(p));
      assert.ok(d.operation && !/^Unknown/.test(d.operation), `${file} ${n.id}: ${d.operation}`);
      (n.series || n.parallel || []).forEach(walk);
    };
    for (const r of p.rungs) { walk(r.logic); r.outputs.forEach(walk); }
  }
});
