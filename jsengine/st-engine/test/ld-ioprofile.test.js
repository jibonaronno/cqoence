// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// I/O profiles (web-ide/ladder/ld-ioprofile.js) and the default ESP32-S3 map,
// checked against the engine's image commands.
// Run: node --test test/ld-ioprofile.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../engine-js/index");
const P = require("../web-ide/ladder/ld-ioprofile");

const profile = P.get("hlpd-v1");

test("the default profile is registered and valid", () => {
  assert.deepEqual(P.check(profile), []);
  assert.equal(profile.title, "cQoence HLPD-V1");
  const kinds = P.channels(profile).map(c => c.kind);
  assert.equal(kinds.filter(k => k === "DI").length, 8);
  assert.equal(kinds.filter(k => k === "DO").length, 10);
  assert.equal(kinds.filter(k => k === "AI").length, 6);
});

test("the default profile keeps reserved ESP32-S3 pins free", () => {
  const used = P.channels(profile).map(c => c.gpio);
  // 48: the DevKitC-1 v1.0's RGB LED (RGB0, FB_RGB_LED); 43 / 44: UART0, shared with the console.
  for (const pin of [0, 3, 19, 20, 35, 36, 37, 43, 44, 45, 46, 48]) assert.equal(used.includes(pin), false, `GPIO${pin}`);
  for (const ch of P.channels(profile).filter(c => c.kind === "AI")) {
    assert.ok(ch.gpio >= 1 && ch.gpio <= 10, `${ch.name} is on ADC1`);
    assert.match(ch.adc, /^ADC1_CH\d$/);
  }
});

test("image positions follow the engine (16-bit words, low byte first)", () => {
  const at = name => P.channels(profile).find(c => c.name === name);
  assert.deepEqual([at("DI3").word, at("DI3").wordBit], [0, 3]);
  assert.deepEqual([at("DO8").word, at("DO8").wordBit], [0, 8]);
  assert.deepEqual([at("AI0").word, at("AI5").word], [2, 7]);
  assert.deepEqual(P.imageWindow(profile), { I: { start: 0, count: 8 }, Q: { start: 0, count: 1 } });
  assert.equal(P.findChannel(profile, "%ix0.5").name, "DI5");
  assert.equal(P.findChannel(profile, "%IX3.0"), null);
  assert.equal(P.fitting(profile, "BOOL").length, 18);
  assert.deepEqual(P.fitting(profile, "INT").map(c => c.name), ["AI0", "AI1", "AI2", "AI3", "AI4", "AI5"]);
});

test("composeWords / readChannel round trip through a running program", () => {
  let t = 0;
  const rt = new E.Runtime({ clock: () => t, cycleTimeMs: 10, budget: 2000, statsIntervalMs: 1000 });
  const out = [];
  const proto = new E.Protocol(rt, text => out.push(JSON.parse(text)));
  const send = m => proto.handle(JSON.stringify(m));
  const ticks = n => { for (let i = 0; i < n; i++) { t += 10; rt.tick(); } };
  send({ cmd: "load", src: [
    "PROGRAM IoEcho",
    "VAR_INPUT D3 AT %IX0.3 : BOOL; A0 AT %IW2 : INT; A5 AT %IW7 : INT; END_VAR",
    "VAR_OUTPUT Q0 AT %QX0.0 : BOOL; Q9 AT %QX1.1 : BOOL; END_VAR",
    "Q0 := D3;",
    "Q9 := A0 > 2000 AND A5 = 7;",
    "END_PROGRAM"
  ].join("\n") });
  send({ cmd: "run" });
  ticks(2);

  // What the I/O view sends when the user sets DI3, AI0 and AI5 in the simulator.
  const values = {};
  for (const ch of P.channels(profile)) if (ch.area === "I") values[ch.name] = ch.size === "X" ? false : 0;
  Object.assign(values, { DI3: true, AI0: 3000, AI5: 7 });
  const runs = P.composeWords(profile, "I", values);
  // Word 1 (%IX2.x-%IX3.x) has no channel, so it is not written.
  assert.deepEqual(runs, [{ start: 0, words: [8] }, { start: 2, words: [3000, 0, 0, 0, 0, 7] }]);
  for (const r of runs) send({ cmd: "imgWrite", area: "I", start: r.start, words: r.words });
  ticks(3);

  // What the I/O view polls.
  const win = P.imageWindow(profile);
  for (const area of Object.keys(win)) send({ cmd: "imgRead", area, start: win[area].start, count: win[area].count });
  const blocks = {};
  for (const m of out.filter(m => m.evt === "image")) blocks[m.area] = { start: m.start, words: m.words };
  const value = name => P.readChannel(P.channels(profile).find(c => c.name === name), blocks[name.startsWith("DO") ? "Q" : "I"]);
  assert.equal(value("DI3"), true, "input kept across scans");
  assert.equal(value("AI0"), 3000);
  assert.equal(value("DO0"), true);
  assert.equal(value("DO9"), true);
  assert.equal(value("DO1"), false);
  assert.equal(out.filter(m => m.evt === "error").length, 0, JSON.stringify(out.filter(m => m.evt === "error")));
});

test("check() reports broken profiles", () => {
  const bad = {
    profile: "Bad Id", title: "x",
    digitalInputs: [{ name: "DI0", address: "%QX0.0", gpio: 1 }, { name: "DI0", address: "%IX0.9", gpio: 1 }],
    analogInputs: [{ name: "AI0", address: "%IW2", gpio: 1, raw: [5, 1] }]
  };
  assert.deepEqual(P.check(bad).map(e => `${e.path}: ${e.message}`), [
    'profile: must be an id like "hlpd-v1"',
    "digitalInputs[0].address: DI channels need %IX addresses",
    'digitalInputs[1].name: duplicate channel "DI0"',
    "digitalInputs[1].address: %IX0.9: bit number must be 0..7",
    "analogInputs[0].gpio: GPIO1 is also used by DI0",
    "analogInputs[0].raw: must be [min, max]"
  ]);
  assert.throws(() => P.register(bad), /I\/O profile Bad Id/);
});

test("the model list: HLPD-V1 to V5, planned models listed but never selected", () => {
  assert.deepEqual(P.list().map(p => p.profile), ["hlpd-v1", "hlpd-v2", "hlpd-v3", "hlpd-v4", "hlpd-v5"]);
  assert.deepEqual(P.list().map(p => p.title), ["cQoence HLPD-V1", "cQoence HLPD-V2", "cQoence HLPD-V3", "cQoence HLPD-V4", "cQoence HLPD-V5"]);
  assert.deepEqual(P.list().filter(p => !P.isAvailable(p)).map(p => p.profile), ["hlpd-v3", "hlpd-v4", "hlpd-v5"]);
  for (const p of P.list()) assert.deepEqual(P.check(p), [], p.profile);
  assert.equal(P.get("hlpd-v2").profile, "hlpd-v2");
  assert.equal(P.get("hlpd-v4").profile, "hlpd-v1", "a planned model falls back to the default");
  assert.equal(P.find("hlpd-v4").profile, "hlpd-v4");
  assert.equal(P.get("esp32s3-devkitc-1").profile, "hlpd-v1", "the old profile id still works");
  assert.equal(P.get(null).profile, "hlpd-v1");
  assert.equal(P.find("nope"), null);
});

test("HLPD-V2 has the same PLC addresses as HLPD-V1; its DI / DO sit on expanders", () => {
  const v1 = P.channels(P.get("hlpd-v1"));
  const v2 = P.channels(P.get("hlpd-v2"));
  assert.deepEqual(v2.map(c => [c.name, c.address]), v1.map(c => [c.name, c.address]));
  const at = name => v2.find(c => c.name === name);
  assert.equal(P.pinLabel(at("DI0")), "EXP_DI P00");
  assert.equal(P.pinLabel(at("DO9")), "EXP_DO P11");
  assert.equal(P.pinLabel(at("AI0")), "GPIO1");
  assert.equal(P.pinLabel(v1.find(c => c.name === "DI0")), "GPIO8");
});
