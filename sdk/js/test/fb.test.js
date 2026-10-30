// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The engine's function block registry (stdlib.register) and the SDK's block
// library (sdk/js/fb). Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ENGINE = path.join(__dirname, "..", "..", "..", "jsengine", "st-engine", "engine-js");
const stdlib = require(path.join(ENGINE, "stdlib"));
const { VirtualMachine } = require(path.join(ENGINE, "vm"));
const fb = require("../fb/index");
const errors = require("../errors");

const PLAIN = { inputs: { IN: "BOOL" }, outputs: { OUT: "INT" } };
const plainFactory = () => ({ kind: "T_PLAIN", IN: false, OUT: 0, execute() { this.OUT = this.IN ? 7 : 1; } });

test("stdlib.register adds a block the compiler and VM use", () => {
  stdlib.register("T_PLAIN", PLAIN, plainFactory);
  assert.equal(stdlib.isFunctionBlock("T_PLAIN"), true);
  assert.equal(stdlib.isStandard("T_PLAIN"), false);
  assert.equal(stdlib.isStandard("TON"), true);
  const vm = new VirtualMachine("VAR b : T_PLAIN; r : INT; END_VAR b(IN := TRUE); r := b.OUT;");
  vm.run();
  assert.equal(vm.get("r"), 7);
});

test("stdlib.register refuses bad definitions", () => {
  assert.throws(() => stdlib.register("TON", PLAIN, plainFactory), /standard function block/);
  assert.throws(() => stdlib.register("lower", PLAIN, plainFactory), /upper-case/);
  assert.throws(() => stdlib.register("T_X", { inputs: { A: "MYSTRUCT" }, outputs: {} }, plainFactory),
    /not an elementary type/);
  assert.throws(() => stdlib.register("T_X", { inputs: { EN: "BOOL" }, outputs: {} }, plainFactory), /reserved/);
  assert.throws(() => stdlib.register("T_X", { inputs: {} }, plainFactory), /inputs and outputs/);
  assert.throws(() => stdlib.register("T_X", PLAIN, null), /factory/);
  assert.equal(stdlib.isFunctionBlock("T_X"), false);
});

test("the SDK installs FB_MOCK_PERIPH_CHIPID; it is no longer built into the engine", () => {
  const names = fb.install(stdlib, { cq: null, log: () => {} });
  assert.deepEqual(names, ["FB_MOCK_PERIPH_CHIPID", "FB_ADC_READ", "FB_UART_PORT", "FB_RGB_LED"]);
  assert.equal(stdlib.isStandard("FB_MOCK_PERIPH_CHIPID"), false);
  assert.deepEqual(fb.paletteHidden(), ["FB_MOCK_PERIPH_CHIPID"]);
  const source = fs.readFileSync(path.join(ENGINE, "stdlib.js"), "utf8");
  assert.equal(source.includes("FB_MOCK_PERIPH_CHIPID"), false);
});

function chipBlock(options) {
  fb.install(stdlib, options);
  const block = stdlib.instantiate("FB_MOCK_PERIPH_CHIPID");
  block.ENABLE = true;
  block.TRIG = true;
  return block;
}

test("FB_MOCK_PERIPH_CHIPID reads cq.info().chipId once per rising edge", () => {
  const logs = [];
  const block = chipBlock({ cq: { info: () => ({ chipId: "A1B2C3D4E5F6" }) }, log: (m, l) => logs.push([m, l]) });
  block.execute(0);
  assert.equal(block.OK, true);
  assert.equal(block.DONE, true);
  assert.equal(block.ERR, 0);
  assert.equal(block.CHIP_ID, "A1B2C3D4E5F6");
  assert.deepEqual(logs, [["Chip ID: A1B2C3D4E5F6", "ok"]]);
  block.execute(1);
  assert.equal(block.DONE, false, "DONE lasts one scan");
  assert.equal(logs.length, 1, "no new read while TRIG stays high");
  block.ENABLE = false;
  block.execute(2);
  assert.equal(block.OK, false);
  assert.equal(block.CHIP_ID, "");
});

test("FB_MOCK_PERIPH_CHIPID falls back to the older firmware's hal.chipId()", () => {
  const prev = globalThis.hal;
  try {
    globalThis.hal = { chipId: () => ({ ok: true, err: 0, chipId: "112233445566" }) };
    const block = chipBlock({ cq: null, log: () => {} });
    block.execute(0);
    assert.equal(block.CHIP_ID, "112233445566");
    globalThis.hal = { chipId: () => ({ ok: false, err: 3 }) };
    const failing = chipBlock({ cq: null, log: () => {} });
    failing.execute(0);
    assert.equal(failing.OK, false);
    assert.equal(failing.ERR, errors.EIO);
  } finally {
    if (prev === undefined) delete globalThis.hal; else globalThis.hal = prev;
  }
});

test("FB_MOCK_PERIPH_CHIPID without any platform reports ENOTSUP (2)", () => {
  const logs = [];
  const block = chipBlock({ cq: null, log: (m, l) => logs.push(l) });
  block.execute(0);
  assert.equal(block.OK, false);
  assert.equal(block.ERR, errors.ENOTSUP);
  assert.deepEqual(logs, ["warn"]);
});

test("an ST program calls FB_MOCK_PERIPH_CHIPID", () => {
  fb.install(stdlib, { cq: { info: () => ({ chipId: "CAFE00000001" }) }, log: () => {} });
  const vm = new VirtualMachine(`
    VAR id : FB_MOCK_PERIPH_CHIPID; s : STRING; END_VAR
    id(ENABLE := TRUE, TRIG := TRUE);
    s := id.CHIP_ID;
  `);
  vm.run();
  assert.equal(vm.get("s"), "CAFE00000001");
});

test("sdk/js/errors.js equals sdk/include/cq_err.h", () => {
  const header = fs.readFileSync(path.join(__dirname, "..", "..", "include", "cq_err.h"), "utf8");
  const fromHeader = {};
  for (const m of header.matchAll(/^\s*CQ_([A-Z]+)\s*=\s*(\d+)/gm)) fromHeader[m[1]] = Number(m[2]);
  assert.deepEqual(fromHeader, errors);
});
