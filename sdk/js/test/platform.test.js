// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// PAL-JS (sdk/js/platform.js, sdk/js/host.js) on a fake `cq`, the timers
// pausing while the PLC is stopped, and the bundles in a bare context like
// JerryScript's. Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ST_ENGINE = path.join(__dirname, "..", "..", "..", "jsengine", "st-engine");
const engine = require(path.join(ST_ENGINE, "engine-js", "index"));
const { bundle } = require(path.join(ST_ENGINE, "tools", "bundle"));
const { createPlatform } = require("../platform");

// A pretend target: one input byte, one output byte, a settable clock.
function fakeCq() {
  const cq = {
    abi: 1,
    now: 0,
    sent: [],
    pins: { in: 0, out: null },
    safeCalls: 0,
    millis: () => cq.now,
    send: text => cq.sent.push(JSON.parse(text)),
    info: () => ({ port: "test", chipId: "0011AABBCCDD" }),
    io: {
      scanIn: bytes => { bytes[0] = cq.pins.in; },
      scanOut: bytes => { cq.pins.out = bytes[0]; },
      safe: () => { cq.safeCalls++; cq.pins.out = 0; }
    }
  };
  return cq;
}

function command(platform, cmd, extra) {
  platform.handle(JSON.stringify(Object.assign({ cmd }, extra || {})));
}

function runFor(platform, cq, ms, step) {
  const end = cq.now + ms;
  while (cq.now < end) {
    cq.now += step || 10;
    while (platform.tick() === 2) { /* finish the cycle */ }
  }
}

const COPY = "VAR a AT %IX0.0 : BOOL; y AT %QX0.1 : BOOL; END_VAR y := a;";

test("the scan reads %I from the pins and drives the pins from %Q", () => {
  const cq = fakeCq();
  const platform = createPlatform(engine, cq, { cycleTimeMs: 10 });
  command(platform, "load", { src: COPY });
  assert.equal(cq.sent.find(e => e.evt === "compiled").ok, true);
  assert.equal(platform.tick(), 0, "idle until RUN");
  command(platform, "run");
  cq.pins.in = 1;
  runFor(platform, cq, 30);
  assert.equal(cq.pins.out, 2, "%QX0.1 follows %IX0.0");
  cq.pins.in = 0;
  runFor(platform, cq, 30);
  assert.equal(cq.pins.out, 0);
});

test("outputs go safe at start-up, on STOP and on a PLC error", () => {
  const cq = fakeCq();
  const platform = createPlatform(engine, cq, { cycleTimeMs: 10 });
  assert.equal(cq.safeCalls, 1, "power-up");
  command(platform, "load", { src: COPY });
  command(platform, "run");
  cq.pins.in = 1;
  runFor(platform, cq, 30);
  assert.equal(cq.pins.out, 2);
  const before = cq.safeCalls;
  command(platform, "stop");
  assert.equal(cq.safeCalls, before + 1, "STOP");
  assert.equal(cq.pins.out, 0);
  assert.equal(platform.runtime.image.get("%QX0.1"), true, "STOP keeps the program state (%Q)");

  command(platform, "load", { src: "VAR d : INT; r : INT; END_VAR r := 10 / d;" });
  command(platform, "run");
  const beforeError = cq.safeCalls;
  runFor(platform, cq, 20);
  assert.equal(platform.runtime.getState().state, "error");
  assert.equal(cq.safeCalls, beforeError + 1, "PLC error");
});

test("SDK function blocks are registered and log through the IDE link", () => {
  const cq = fakeCq();
  const platform = createPlatform(engine, cq, { cycleTimeMs: 10 });
  command(platform, "load", { src: "VAR id : FB_MOCK_PERIPH_CHIPID; s : STRING; END_VAR id(ENABLE := TRUE, TRIG := TRUE); s := id.CHIP_ID;" });
  command(platform, "run");
  runFor(platform, cq, 20);
  assert.equal(platform.runtime.get("s"), "0011AABBCCDD");
  assert.ok(cq.sent.some(e => e.evt === "log" && e.msg === "Chip ID: 0011AABBCCDD"));
});

test("createPlatform checks the cq object", () => {
  assert.throws(() => createPlatform(engine, null), /cq object/);
  assert.throws(() => createPlatform(engine, { send() {} }), /cq\.millis/);
  const cq = fakeCq();
  delete cq.io.safe;
  assert.throws(() => createPlatform(engine, cq), /cq\.io\.safe/);
  const noIo = fakeCq();
  delete noIo.io;
  assert.doesNotThrow(() => createPlatform(engine, noIo), "a target without I/O (e.g. a pure gateway)");
});

const TIMER = "VAR t : TON; q : BOOL; e : TIME; END_VAR t(IN := TRUE, PT := T#10s); q := t.Q; e := t.ET;";

test("timers pause while the PLC is STOPPED and continue on RUN", () => {
  let now = 0;
  const runtime = new engine.Runtime({ clock: () => now, cycleTimeMs: 100 });
  runtime.load(TIMER);
  runtime.run();
  for (; now <= 3000; now += 100) runtime.tick();
  assert.equal(runtime.get("e"), 3000);
  runtime.stop();                             // at 3.1 s PLC time
  now += 60000;                               // one minute stopped
  runtime.run();
  for (const end = now + 1000; now <= end; now += 100) runtime.tick();
  assert.equal(runtime.get("q"), false, "the minute stopped does not count");
  assert.equal(runtime.get("e"), 4100, "3.1 s + 1 s");
  for (const end = now + 6000; now <= end; now += 100) runtime.tick();
  assert.equal(runtime.get("q"), true);
  assert.equal(runtime.get("e"), 10000);
});

test("timers keep running while paused in the debugger", () => {
  let now = 0;
  const runtime = new engine.Runtime({ clock: () => now, cycleTimeMs: 100 });
  runtime.load(TIMER);
  runtime.run();
  for (; now <= 3000; now += 100) runtime.tick();
  runtime.pause();
  assert.equal(runtime.getState().state, "paused");
  now += 60000;
  runtime.run();
  runtime.tick();
  assert.equal(runtime.get("q"), true, "time ran on while paused");
});

test("a program loaded later starts with a frozen clock until RUN", () => {
  let now = 5000;
  const runtime = new engine.Runtime({ clock: () => now, cycleTimeMs: 100 });
  runtime.load(TIMER);
  now += 30000;                               // loaded, not running
  runtime.run();
  for (const end = now + 2000; now <= end; now += 100) runtime.tick();
  assert.equal(runtime.get("q"), false);
  assert.equal(runtime.get("e"), 2000);
});

test("st-runtime.js + cq-sdk.js + host.js run in a bare context (as in JerryScript)", () => {
  const out = { sent: [], pins: { in: 1, out: null }, safe: 0, now: 0 };
  const context = vm.createContext({
    console: undefined,
    print: () => {},
    out,
    cq: {
      abi: 1,
      millis: () => out.now,
      send: text => out.sent.push(JSON.parse(text)),
      info: () => ({ chipId: "FEED" }),
      io: {
        scanIn: bytes => { bytes[0] = out.pins.in; },
        scanOut: bytes => { out.pins.out = bytes[0]; },
        safe: () => { out.safe++; }
      }
    }
  });
  vm.runInContext(bundle(path.join(ST_ENGINE, "engine-js", "index.js"), "STEngine"), context);
  vm.runInContext(bundle(path.join(__dirname, "..", "index.js"), "CQSDK"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "host.js"), "utf8"), context);
  vm.runInContext(`
    host.handle(JSON.stringify({ cmd: "load", src: ${JSON.stringify(COPY)} }));
    host.handle(JSON.stringify({ cmd: "run" }));
    for (var i = 0; i < 5; i++) { out.now += 100; while (host.tick() === 2) {} }
  `, context);
  assert.equal(out.sent.find(e => e.evt === "compiled").ok, true);
  assert.equal(out.pins.out, 2);
  assert.equal(out.safe, 1);
});

test("the info command reports the device and its hardware model (M3)", () => {
  const cq = fakeCq();
  cq.board = { profile: "hlpd-v2", title: "cQoence HLPD-V2" };
  const platform = createPlatform(engine, cq, { cycleTimeMs: 10 });
  command(platform, "info");
  const info = cq.sent.find(e => e.evt === "info");
  assert.deepEqual(info.board, { profile: "hlpd-v2", title: "cQoence HLPD-V2" });
  assert.equal(info.device.abi, 1);
  assert.equal(info.device.chipId, "0011AABBCCDD");

  // The IDE's simulator (a Runtime without the platform) answers too, with no device.
  const sent = [];
  const runtime = new engine.Runtime({ clock: () => 0 });
  const protocol = new engine.Protocol(runtime, text => sent.push(JSON.parse(text)));
  protocol.handle(JSON.stringify({ cmd: "info" }));
  assert.deepEqual(sent, [{ evt: "info", device: null, board: null }]);
});
