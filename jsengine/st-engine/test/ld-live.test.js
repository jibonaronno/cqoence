// Live view (planB-Phase 5.md, 5.6): power flow worked out from the values of
// the "vars" event, on TEST01 programs run in the engine.
// Run: node --test test/ld-live.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const E = require("../engine-js");
const check = require("../web-ide/ladder/ld-check");
const layout = require("../web-ide/ladder/ld-layout");
const live = require("../web-ide/ladder/ld-live");

const DIR = path.join(__dirname, "..", "web-ide", "ladder", "tests", "TEST01");

function plc(file) {
  const r = check.checkText(fs.readFileSync(path.join(DIR, file), "utf8"));
  assert.equal(r.runnable, true, file);
  const rt = new E.Runtime({ clock: () => 0 });
  rt.load(r.compile.generated.st);
  let now = 0;
  const p = {
    project: r.project,
    set(values) {
      for (const k of Object.keys(values)) {
        const v = r.project.variables.find(x => x.name === k);
        if (v.address) rt.image.set(v.address, values[k]);
        else rt.write(k, String(values[k]));
      }
      return p;
    },
    scan(n) {
      for (let i = 0; i < (n || 1); i++) { rt.vm.scan({}, { now }); now += 100; }
      return p;
    },
    live: () => live.evaluate(r.project, r.compile.generated, rt.vars())
  };
  return p;
}

const rungOf = (project, comment) => project.rungs.find(r => r.comment.startsWith(comment));

test("tri-state values: BOOL and number texts, TIME in ms", () => {
  assert.equal(live.toBool("TRUE"), true);
  assert.equal(live.toBool("FALSE"), false);
  assert.equal(live.toBool("-"), null);
  assert.equal(live.toNumber("T#1m30s"), 90000);
  assert.equal(live.toNumber("T#500ms"), 500);
  assert.equal(live.toNumber("16#FF"), 255);
  assert.equal(live.toNumber("-3.5"), -3.5);
  assert.equal(live.toNumber("abc"), null);
});

test("F03 FWD_REV_MON: contacts, the FB on the rung, coils and the rung power", () => {
  const p = plc("F03_FWD_REV_MON.ld.json").set({ AUTO: true, AUTO_FWD: true }).scan(2);
  const res = p.live();
  const r1 = p.project.rungs[0];
  const contact = r1.logic.series[0];
  const block = r1.logic.series[1];
  assert.deepEqual([res.elements.get(contact.id).cond, res.elements.get(contact.id).pout], [true, true], "AUTO_FWD conducts");
  const b = res.elements.get(block.id);
  assert.equal(b.pin, true, "power reaches FWD_MON");
  assert.equal(b.values["out:CMD"], "TRUE", "FB output value");
  assert.equal(b.values["in:T_CMD_MAX"], "T#5s");
  assert.equal(res.power.get(`rung:${r1.id}`), false, "ALRM (the power out) is FALSE");
  const fwd = rungOf(p.project, "Forward command");
  assert.equal(res.power.get(`rung:${fwd.id}`), true);
  assert.equal(res.elements.get(fwd.outputs[0].id).cond, true, "FWD_CMD coil energised");
  const rev = rungOf(p.project, "Reverse command");
  assert.equal(res.power.get(`rung:${rev.id}`), false);
});

test("F04 STACK_INT: edge contact, function boxes with ENO and results, array elements", () => {
  const p = plc("F04_STACK_INT.ld.json").set({ R1: true }).scan().set({ R1: false }).scan();
  p.set({ IN: 42, PUSH: true }).scan();
  const res = p.live();
  const inc = rungOf(p.project, "PUSH_STK: PTR := PTR + 1");
  assert.equal(res.power.get(`rung:${inc.id}`), true, "the push rung is powered in the edge scan");
  const add = inc.logic.series.find(n => n.call === "ADD");
  const e = res.elements.get(add.id);
  assert.deepEqual([e.pin, e.pout, e.fail], [true, true, false], "ADD ran, ENO TRUE");
  assert.equal(e.values["out:"], "0", "ADD result: PTR -1 + 1");
  const store = rungOf(p.project, "PUSH_STK: STK[PTR] := IN");
  assert.equal(res.power.get(`rung:${store.id}`), true);
  // The next scan: no edge any more. The box does not run (its hidden result reads 0),
  // but its result pin is labelled PTR, so it shows PTR, still 0 after the push.
  const after = p.scan().live();
  assert.equal(after.power.get(`rung:${inc.id}`), false);
  p.set({ PUSH: false }).scan().set({ PUSH: true }).scan().set({ PUSH: false }).scan();
  const later = p.live().elements.get(add.id);
  assert.equal(later.pout, false, "ADD did not run in this scan");
  assert.equal(later.values["in:IN1"], "1");
  assert.equal(later.values["out:"], "1", "the result pin shows PTR, not the skipped call's 0");
});

test("every wire key of the layout is one the evaluation knows", () => {
  for (const file of fs.readdirSync(DIR).filter(f => f.endsWith(".ld.json"))) {
    const p = plc(file).scan();
    const res = p.live();
    const l = layout.layoutProject(p.project);
    for (const w of l.wires) {
      assert.ok(w[4], `${file}: wire without a power key`);
      assert.ok(res.power.has(w[4]), `${file}: ${w[4]} not evaluated`);
    }
    for (const rung of p.project.rungs) assert.equal(res.power.get(`rung:${rung.id}`) === undefined, false, `${file} ${rung.id}`);
  }
});

test("an ST condition (expr) shows its result from the hidden LD_C_n", () => {
  const doc = {
    format: "st-ide-ladder", version: 2, program: "Main",
    variables: [
      { name: "Start", type: "BOOL", section: "VAR" },
      { name: "Level", type: "INT", section: "VAR" },
      { name: "Pump", type: "BOOL", section: "VAR" }
    ],
    rungs: [{ id: "r1", logic: { id: "n1", series: [
      { id: "n2", contact: "NO", var: "Start" },
      { id: "n3", expr: "Level > 50" }] }, outputs: [{ id: "o1", coil: "normal", var: "Pump" }] }]
  };
  const r = check.checkText(JSON.stringify(doc));
  assert.equal(r.runnable, true, JSON.stringify(r.compile.errors));
  assert.match(r.compile.generated.st, /LD_C_1 := \(Level > 50\);/);
  const rt = new E.Runtime({ clock: () => 0 });
  rt.load(r.compile.generated.st);
  const view = () => { rt.vm.scan({}, { now: 0 }); return live.evaluate(r.project, r.compile.generated, rt.vars()); };
  rt.write("Start", "TRUE");
  rt.write("Level", "20");
  let res = view();
  assert.deepEqual([res.elements.get("n3").cond, res.power.get("out:n3"), res.power.get("rung:r1")], [false, false, false]);
  rt.write("Level", "80");
  res = view();
  assert.deepEqual([res.elements.get("n3").cond, res.power.get("out:n3"), res.power.get("rung:r1")], [true, true, true]);
});

test("live layout: room for \"=value\" next to every operand pin, so labels cannot touch the next element", () => {
  const p = plc("F04_STACK_INT.ld.json");
  const C = layout.C;
  const room = C.LIVE_CHARS * C.CH;
  const plain = layout.layoutProject(p.project);
  const wide = layout.layoutProject(p.project, { live: true });
  assert.ok(wide.width > plain.width);
  for (const item of wide.items.filter(i => i.kind === "call" || i.kind === "block")) {
    for (const pin of item.inputs.filter(x => !x.power && !(x.wire && !x.value) && !/^(?:[-+]?\d|TRUE$|FALSE$|['"]|[A-Za-z_]+#)/i.test(x.value))) {
      assert.ok(item.box.x - item.x >= layout.measureText(pin.value) + room, `${item.id} ${pin.name}`);
    }
    for (const pin of item.outputs.filter(x => !x.power && !/^[-+]?\d/.test(x.value))) {
      assert.ok(item.x + item.w - (item.box.x + item.box.w) >= layout.measureText(pin.value) + room, `${item.id} ${pin.name}`);
    }
  }
});
