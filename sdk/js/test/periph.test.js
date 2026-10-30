// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// FB_ADC_READ and FB_UART_PORT through the platform on a simulated
// cq.periph (sdk/js/periph.js): EN / ENO, the scan lease (D4), ports that are
// not available (D5). Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const ST_ENGINE = path.join(__dirname, "..", "..", "..", "jsengine", "st-engine");
const engine = require(path.join(ST_ENGINE, "engine-js", "index"));
const { createPlatform } = require("../platform");
const periphLib = require("../periph");
const ERR = require("../errors");

function setup(simOptions, platformOptions) {
  const sent = [];
  const sim = periphLib.createSimulated(Object.assign({ onSend: (name, text) => sent.push([name, text]) }, simOptions));
  let now = 0;
  const events = [];
  const cq = {
    abi: 1,
    millis: () => now,
    send: text => events.push(JSON.parse(text)),
    periph: sim
  };
  const platform = createPlatform(engine, cq, Object.assign({ cycleTimeMs: 10 }, platformOptions));
  const p = {
    sim, sent, events, platform,
    cmd(cmd, extra) { platform.handle(JSON.stringify(Object.assign({ cmd }, extra || {}))); },
    load(src) {
      p.cmd("load", { src });
      const r = events.filter(e => e.evt === "compiled").pop();
      assert.equal(r.ok, true, JSON.stringify(r.errors));
      p.cmd("run");
    },
    cycles(n) {
      for (let i = 0; i < n; i++) {
        now += 10;
        while (platform.tick() === 2) { /* finish the cycle */ }
      }
    },
    get: name => platform.runtime.vm.get(name),
    set: (name, value) => platform.runtime.vm.set(name, value),
    logs: level => events.filter(e => e.evt === "log" && (!level || e.level === level)).map(e => e.msg)
  };
  return p;
}

test("FB_ADC_READ scales the raw value; EN = FALSE keeps the outputs, ENO = FALSE", () => {
  const p = setup({ adc: ch => (ch === 0 ? 2048 : ch === 1 ? 100 : null) });
  p.load(`VAR a : FB_ADC_READ; run : BOOL := TRUE; ch : INT; v : REAL; ok : BOOL; e : UINT; eno : BOOL; END_VAR
    a(EN := run, CH := ch, SCALE_GAIN := 0.01, SCALE_OFFSET := -5.0, ENO => eno);
    v := a.VALUE; ok := a.OK; e := a.ERR;`);
  p.cycles(1);
  assert.equal(p.get("ok"), true);
  assert.ok(Math.abs(p.get("v") - 15.48) < 1e-6, String(p.get("v")));
  assert.equal(p.get("eno"), true);
  p.set("ch", 1);
  p.cycles(1);
  assert.ok(Math.abs(p.get("v") - -4.0) < 1e-6);
  p.set("run", false);
  p.cycles(1);
  assert.equal(p.get("eno"), false, "EN = FALSE: ENO = FALSE");
  assert.equal(p.get("ok"), true, "EN = FALSE: the outputs keep their last values");
  p.set("run", true);
  p.set("ch", 9);
  p.cycles(1);
  assert.deepEqual([p.get("ok"), p.get("e")], [false, ERR.EINVAL], "no such channel");
});

test("FB_ADC_READ: default gain 1.0, offset 0.0", () => {
  const p = setup({ adc: () => 1234 });
  p.load("VAR a : FB_ADC_READ; END_VAR a(CH := 0);");
  p.cycles(1);
  assert.deepEqual([p.get("a.RAW"), p.get("a.VALUE"), p.get("a.VALID")], [1234, 1234, true]);
});

const UART = `VAR u : FB_UART_PORT; run : BOOL := TRUE; trig : BOOL; END_VAR
  u(EN := run, PORT := 'UART0', BAUD := 9600, TX := 'hello', TX_TRIG := trig);`;

test("FB_UART_PORT sends on a rising edge of TX_TRIG and receives into RX", () => {
  const p = setup({ loopback: true });
  p.load(UART);
  p.cycles(1);
  assert.equal(p.get("u.OK"), true);
  assert.deepEqual(p.sim.settings("UART0"), { baud: 9600, dataBits: 8, parity: "N", stopBits: 1 });
  p.set("trig", true);
  p.cycles(1);
  assert.deepEqual(p.sent, [["UART0", "hello"]]);
  assert.deepEqual([p.get("u.RX_RDY"), p.get("u.RX")], [true, "hello"], "loopback: the text comes back");
  assert.equal(p.get("u.BUSY"), true);
  p.cycles(1);
  assert.deepEqual([p.get("u.TX_DONE"), p.get("u.BUSY"), p.get("u.RX_RDY"), p.get("u.RX")], [true, false, false, "hello"]);
  p.cycles(1);
  assert.equal(p.get("u.TX_DONE"), false, "TX_DONE lasts one scan");
  assert.equal(p.sent.length, 1, "no new send while TX_TRIG stays TRUE");
});

test("the scan lease: EN = FALSE closes the port at the end of that cycle; EN = TRUE opens it again", () => {
  const p = setup({});
  p.load(UART);
  p.cycles(2);
  assert.equal(p.sim.isOpen("UART0"), true);
  p.set("run", false);
  p.cycles(1);
  assert.equal(p.sim.isOpen("UART0"), false, "released at the end of the first cycle with EN = FALSE");
  assert.equal(p.get("u.OK"), false);
  p.set("run", true);
  p.cycles(1);
  assert.equal(p.sim.isOpen("UART0"), true);
});

test("the scan lease: a block that is not called is released; STOP and a new program release every port", () => {
  const p = setup({});
  p.load(`VAR u : FB_UART_PORT; call : BOOL := TRUE; END_VAR IF call THEN u(PORT := 'UART0'); END_IF;`);
  p.cycles(1);
  assert.equal(p.sim.isOpen("UART0"), true);
  p.set("call", false);
  p.cycles(1);
  assert.equal(p.sim.isOpen("UART0"), false);
  p.set("call", true);
  p.cycles(1);
  p.cmd("stop");
  assert.equal(p.sim.isOpen("UART0"), false, "STOP");
  p.cmd("run");
  p.cycles(1);
  assert.equal(p.sim.isOpen("UART0"), true);
  p.load("VAR x : INT; END_VAR x := 1;");
  assert.equal(p.sim.isOpen("UART0"), false, "new program");
});

test("the scan lease: a block in a slower task keeps its port between its task's cycles", () => {
  const p = setup({});
  p.load(`CONFIGURATION C RESOURCE R ON PLC
      TASK fast (INTERVAL := T#10ms, PRIORITY := 1);
      TASK slow (INTERVAL := T#50ms, PRIORITY := 2);
      PROGRAM pf WITH fast : Fast;
      PROGRAM ps WITH slow : Slow;
    END_RESOURCE END_CONFIGURATION
    PROGRAM Fast VAR n : INT; END_VAR n := n + 1; END_PROGRAM
    PROGRAM Slow VAR u : FB_UART_PORT; run : BOOL := TRUE; END_VAR u(EN := run, PORT := 'UART0'); END_PROGRAM`);
  let closedOnce = false;
  for (let i = 0; i < 12; i++) {
    p.cycles(1);
    if (i > 5 && !p.sim.isOpen("UART0")) closedOnce = true;
  }
  assert.equal(closedOnce, false, "open through the fast task's cycles");
  assert.equal(p.sim.isOpen("UART0"), true);
  p.set("ps.run", false);
  p.cycles(6);
  assert.equal(p.sim.isOpen("UART0"), false, "closed once the slow task ran with EN = FALSE");
});

test("two blocks on one port: the second gets ERR 4 (busy)", () => {
  const p = setup({});
  p.load("VAR a, b : FB_UART_PORT; END_VAR a(PORT := 'UART0'); b(PORT := 'UART0');");
  p.cycles(2);
  assert.deepEqual([p.get("a.OK"), p.get("b.OK"), p.get("b.ERR")], [true, false, ERR.EBUSY]);
});

test("a port the device does not offer: ERR 2, OK = FALSE, one warning with the reason", () => {
  const p = setup({});
  p.sim.list = () => [{ name: "UART0", kind: "uart", available: false, reason: "disabled in firmware (menuconfig CQ_UART0_PLC)" }];
  p.load("VAR u : FB_UART_PORT; END_VAR u(PORT := 'UART0');");
  p.cycles(3);
  assert.deepEqual([p.get("u.OK"), p.get("u.ERR")], [false, ERR.ENOTSUP]);
  assert.deepEqual(p.logs("warn"), ["FB_UART_PORT: UART0 is not available on this device: disabled in firmware (menuconfig CQ_UART0_PLC)"]);
  p.load("VAR u : FB_UART_PORT; END_VAR u(PORT := 'COM9');");
  p.cycles(1);
  assert.deepEqual([p.get("u.OK"), p.get("u.ERR")], [false, ERR.ENOTSUP]);
  assert.match(p.logs("warn").pop(), /COM9 is not available on this device: this device has no COM9/);
});

test("the device configuration gives the serial settings when BAUD is 0", () => {
  const p = setup({}, { serial: name => (name === "UART0" ? { baud: 19200, parity: "even", stopBits: 2 } : null) });
  p.load("VAR u : FB_UART_PORT; END_VAR u(PORT := 'UART0');");
  p.cycles(1);
  assert.deepEqual(p.sim.settings("UART0"), { baud: 19200, dataBits: 8, parity: "E", stopBits: 2 });
});

test("without peripherals (no cq.periph) the blocks report ERR 2", () => {
  const stdlib = engine.stdlib;
  require("../fb/index").install(stdlib, { cq: null, log: () => {}, periph: null });
  const u = stdlib.instantiate("FB_UART_PORT");
  u.PORT = "UART0";
  u.execute(0);
  assert.deepEqual([u.OK, u.ERR], [false, ERR.ENOTSUP]);
  const a = stdlib.instantiate("FB_ADC_READ");
  a.execute(0);
  assert.deepEqual([a.OK, a.ERR], [false, ERR.ENOTSUP]);
});

test("FB_RGB_LED: shows its colour while EN = TRUE, off with EN = FALSE, STOP and a new program; sends only changes", () => {
  const sent = [];
  const p = setup({ rgbLeds: ["RGB0"], onRgb: (name, rgb) => sent.push(`${name}=${rgb.join(",")}`) });
  p.load(`VAR led : FB_RGB_LED; lit : BOOL := TRUE; r : USINT := 255; END_VAR
    led(EN := lit, LED := 'RGB0', R := r, G := 128, B := 0);`);
  p.cycles(3);
  assert.deepEqual(sent, ["RGB0=255,128,0"], "sent once, not every scan");
  assert.equal(p.get("led.OK"), true);
  p.set("r", 0);
  p.cycles(1);
  assert.deepEqual(p.sim.rgb("RGB0"), [0, 128, 0]);
  p.set("lit", false);
  p.cycles(1);
  assert.deepEqual(p.sim.rgb("RGB0"), [0, 0, 0], "EN = FALSE: off at the end of the cycle");
  p.set("lit", true);
  p.cycles(1);
  assert.deepEqual(p.sim.rgb("RGB0"), [0, 128, 0], "on again with its colour");
  p.cmd("stop");
  assert.deepEqual(p.sim.rgb("RGB0"), [0, 0, 0], "STOP: off");
});

test("FB_RGB_LED: EN := blink makes it blink; LED := '' is the first RGB LED; an unknown LED is ERR 2", () => {
  const p = setup({ rgbLeds: ["RGB0"] });
  p.load(`VAR led : FB_RGB_LED; t1, t2 : TON; blink : BOOL; END_VAR
    t1(IN := NOT t2.Q, PT := T#30ms); t2(IN := t1.Q, PT := T#30ms); blink := t1.Q;
    led(EN := blink, R := 0, G := 0, B := 255);`);
  const seen = new Set();
  for (let i = 0; i < 20; i++) { p.cycles(1); if (p.sim.rgb("RGB0")) seen.add(String(p.sim.rgb("RGB0"))); }
  assert.deepEqual(Array.from(seen).sort(), ["0,0,0", "0,0,255"]);
  p.load("VAR led : FB_RGB_LED; END_VAR led(LED := 'RGB9', R := 1);");
  p.cycles(1);
  assert.deepEqual([p.get("led.OK"), p.get("led.ERR")], [false, 2]);
  assert.match(p.logs("warn").pop(), /FB_RGB_LED: RGB9 is not available on this device: this device has no RGB9/);
});
