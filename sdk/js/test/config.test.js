// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The device configuration (sdk/js/config.js, sdk/js/settings.js): format
// 1.0 checks against the hardware model, versions, the NVRAM copy of the
// network settings, and the IDE's cfgGet / cfgSet / cfgReset through the
// platform. Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const ST_ENGINE = path.join(__dirname, "..", "..", "..", "jsengine", "st-engine");
const engine = require(path.join(ST_ENGINE, "engine-js", "index"));
const files = require(path.join(ST_ENGINE, "engine-js", "files"));
const profiles = require(path.join(ST_ENGINE, "web-ide", "ladder", "io-profiles", "hardware-models.js"));
const config = require("../config");
const periphLib = require("../periph");
const { createPlatform } = require("../platform");

const V1 = profiles.find(p => p.profile === "hlpd-v1");
const V2 = profiles.find(p => p.profile === "hlpd-v2");
const doc = extra => Object.assign({ format: "cq-device-config", version: "1.0" }, extra);
const paths = r => r.errors.map(e => e.path);

test("the models name their interfaces and serial ports for the configuration", () => {
  assert.deepEqual(V1.interfaces, [{ name: "USB0", link: "usb-ncm", ipv4: "192.168.20.1/24" }]);
  assert.deepEqual(V1.serialPorts, [{ name: "UART0", rate: 115200, console: true }]);
  assert.deepEqual(V2.interfaces.map(i => i.name), ["USB0", "WLAN0", "ETH0"]);
  assert.deepEqual(V2.serialPorts.map(p => p.name), ["RS485_1", "RS485_2"]);
});

test("defaults come from the model", () => {
  const d = config.defaults(V1);
  assert.deepEqual(d.interfaces, [{ name: "USB0", enabled: true, mode: "static", ip: "192.168.20.1", prefix: 24 }]);
  assert.deepEqual(d.serial, [{ name: "UART0", baud: 115200, dataBits: 8, parity: "none", stopBits: 1, role: "plc" }]);
  assert.equal(config.check(doc({}), V1).ok, true, "an empty 1.0 file is the defaults");
  for (const profile of profiles) {
    const r = config.check(config.defaults(profile), profile);
    assert.equal(r.ok, true, `${profile.profile}: ${JSON.stringify(r.errors)}`);
    assert.deepEqual(r.config, config.defaults(profile), `${profile.profile}: the defaults come back unchanged`);
  }
});

test("a full 1.0 file for HLPD-V2 is accepted and merged with the defaults", () => {
  const r = config.check(doc({
    device: { name: "Line 3 pump PLC", location: "Hall B" },
    interfaces: [
      { name: "ETH0", mode: "static", ip: "10.0.0.50", prefix: 24, gateway: "10.0.0.1", dns: ["10.0.0.1"] },
      { name: "WLAN0", enabled: true, role: "station", ssid: "plant-net", password: "s3cret|%" }
    ],
    serial: [{ name: "RS485_1", baud: 19200, parity: "even" }],
    modbus: { slave: { enabled: true, unitId: 7, tcp: { port: 502, interfaces: ["ETH0"] }, rtu: { enabled: true, serial: "RS485_1" } } },
    expansions: [{ name: "IO-1", kind: "io", ip: "10.0.0.71", protocol: "modbus-tcp", unitId: 1 }, { name: "Panel", kind: "hmi", ip: "10.0.0.90" }]
  }), V2);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const eth = r.config.interfaces.find(i => i.name === "ETH0");
  assert.deepEqual(eth, { name: "ETH0", enabled: true, mode: "static", ip: "10.0.0.50", prefix: 24, gateway: "10.0.0.1", dns: ["10.0.0.1"] });
  assert.equal(r.config.interfaces.find(i => i.name === "USB0").ip, "192.168.20.1", "untouched interfaces keep their defaults");
  assert.equal(r.config.serial.find(p => p.name === "RS485_1").parity, "even");
  assert.equal(r.config.serial.find(p => p.name === "RS485_2").baud, 19200, "board default rate");
  assert.equal(r.config.modbus.slave.unitId, 7);
  assert.equal(r.config.expansions.length, 2);
});

test("errors name the place and the reason", () => {
  const r = config.check(doc({
    interfaces: [{ name: "ETH9" }, { name: "USB0", ip: "300.1.1.1", prefix: 40 }, { name: "USB0" }],
    serial: [{ name: "UART0", baud: 12, dataBits: 9, parity: "mark", role: "modem" }],
    modbus: { slave: { unitId: 248, rtu: { enabled: true } } },
    expansions: [{ name: "A", kind: "robot", ip: "1.2.3" }, { name: "A", kind: "io" }],
    device: { name: 5 }
  }), V1);
  assert.equal(r.ok, false);
  assert.deepEqual(paths(r).sort(), [
    "device.name", "expansions[0].ip", "expansions[0].kind", "expansions[1].name", "interfaces[0].name", "interfaces[1].ip",
    "interfaces[1].prefix", "interfaces[2].name", "modbus.slave.rtu.serial", "modbus.slave.unitId",
    "serial[0].baud", "serial[0].dataBits", "serial[0].parity", "serial[0].role"
  ]);
  assert.match(r.errors.find(e => e.path === "interfaces[0].name").msg, /not an interface of this model \(USB0\)/);
  assert.equal(r.config, null);
  assert.deepEqual(paths(config.check(doc({ serial: [{ name: "RS485_1", role: "plc" }] }), V2)), ["serial[0].role"],
    "only a port shared with the console has a role");
  assert.deepEqual(paths(config.check(doc({ interfaces: [{ name: "ETH0", password: "x" }] }), V2)), ["interfaces[0].password"]);
});

test("versions: a newer 1.x is read and its new keys kept; 2.0 is refused", () => {
  const newer = config.check(doc({ version: "1.3", alarms: { email: "a@b" }, interfaces: [{ name: "USB0", mtu: 1400 }] }), V1);
  assert.equal(newer.ok, true);
  assert.deepEqual(newer.config.alarms, { email: "a@b" });
  assert.equal(newer.config.interfaces[0].mtu, 1400);
  assert.equal(newer.config.version, "1.3");
  const major = config.check(doc({ version: "2.0" }), V1);
  assert.equal(major.ok, false);
  assert.match(major.errors[0].msg, /newer format than this firmware reads \(1\.x\): not applied/);
  assert.deepEqual(paths(config.check({ format: "other", version: "1.0" }, V1)), ["format"]);
  assert.deepEqual(paths(config.check("text", V1)), [""]);
});

test("the NVRAM record keeps the network settings, passwords with | and % included", () => {
  const r = config.check(doc({ interfaces: [{ name: "WLAN0", enabled: true, ssid: "a|b%c", password: "p|%\nq" },
    { name: "ETH0", mode: "dhcp" }] }), V2);
  const text = config.netRecord(r.config);
  assert.ok(text.startsWith("CQNET1\nUSB0|1|static|192.168.20.1|24|"));
  assert.ok(Buffer.byteLength(text) < 512);
  const back = config.parseNetRecord(text);
  assert.deepEqual(back.find(i => i.name === "WLAN0"), { name: "WLAN0", enabled: true, mode: "dhcp", role: "station", ssid: "a|b%c", password: "p|%\nq" });
  assert.deepEqual(back.find(i => i.name === "ETH0"), { name: "ETH0", enabled: true, mode: "dhcp" });
  assert.equal(config.parseNetRecord(""), null);
  assert.equal(config.withoutSecrets(r.config).interfaces.find(i => i.name === "WLAN0").password, "");
});

// A device with a file store, an NVRAM copy and a restart.
function device(profile, initialFiles, record) {
  const storage = files.createMemoryStorage({ capacity: 65536 });
  for (const [name, text] of Object.entries(initialFiles || {})) storage.write(name, text, () => {});
  const events = [];
  let now = 0;
  const cq = {
    abi: 1,
    board: profile,
    millis: () => now,
    send: text => events.push(JSON.parse(text)),
    fs: storage,
    netcfg: { text: record || "", load() { return this.text; }, save(t) { this.text = t; return 0; } },
    restarts: 0,
    restart() { cq.restarts++; },
    periph: periphLib.createSimulated({ uarts: ["UART0"] })
  };
  const platform = createPlatform(engine, cq, { cycleTimeMs: 10 });
  const ask = msg => {
    const before = events.length;
    platform.handle(JSON.stringify(msg));
    return events.slice(before);
  };
  const read = name => new Promise(resolve => storage.read(name, (err, text) => resolve(err ? null : text)));
  return { cq, platform, events, ask, read, advance: ms => { now += ms; platform.tick(); } };
}

test("no file: the defaults; cfgSet saves the file and the NVRAM copy, network changes need a restart", async () => {
  const d = device(V1);
  const [got] = d.ask({ cmd: "cfgGet" });
  assert.deepEqual([got.evt, got.source, got.restartNeeded, got.version], ["config", "defaults", false, "1.0"]);
  const [saved] = d.ask({ cmd: "cfgSet", config: doc({ device: { name: "Bench PLC" }, serial: [{ name: "UART0", baud: 9600 }] }) });
  assert.deepEqual([saved.evt, saved.restartNeeded, saved.restarting], ["configSaved", false, false],
    "the network is the board's default: nothing to restart for");
  const [again] = d.ask({ cmd: "cfgSet", config: doc({ device: { name: "Bench PLC" }, interfaces: [{ name: "USB0", ip: "192.168.21.1", prefix: 24 }] }) });
  assert.equal(again.restartNeeded, true, "a new address needs a restart");
  d.ask({ cmd: "cfgSet", config: doc({ device: { name: "Bench PLC" }, serial: [{ name: "UART0", baud: 9600 }] }) });
  assert.match(d.cq.netcfg.text, /^CQNET1\nUSB0\|1\|static\|192\.168\.20\.1\|24/);
  assert.equal(JSON.parse(await d.read("device-config.json")).device.name, "Bench PLC");
  assert.equal((await d.read("device-config.json.tmp")), null, "saved through a temporary file");
  const [info] = d.ask({ cmd: "info" });
  assert.deepEqual(info.config, { name: "Bench PLC", location: "", configSource: "file", restartNeeded: true });
  assert.deepEqual(d.platform.settings.serial("UART0"), { baud: 9600, dataBits: 8, parity: "none", stopBits: 1 });
});

test("cfgSet with errors saves nothing and lists them", async () => {
  const d = device(V1);
  const [answer] = d.ask({ cmd: "cfgSet", config: doc({ interfaces: [{ name: "USB0", ip: "1.2.3.400" }] }) });
  assert.deepEqual([answer.evt, answer.cmd, answer.errors.map(e => e.path)], ["error", "cfgSet", ["interfaces[0].ip"]]);
  assert.equal(await d.read("device-config.json"), null);
});

test("Apply and restart: the device restarts after the answer", () => {
  const d = device(V1);
  const [saved] = d.ask({ cmd: "cfgSet", config: doc({ interfaces: [{ name: "USB0", ip: "192.168.30.1", prefix: 24 }] }), restart: true });
  assert.deepEqual([saved.restarting, d.cq.restarts], [true, 0], "answer first");
  d.advance(400);
  assert.equal(d.cq.restarts, 1);
});

test("start-up: a good file is applied and the NVRAM copy follows it; a broken file falls back to the NVRAM copy", () => {
  const good = JSON.stringify(doc({ device: { name: "From file" }, interfaces: [{ name: "USB0", ip: "192.168.40.1", prefix: 24 }] }));
  const d = device(V1, { "device-config.json": good });
  const [cfg] = d.ask({ cmd: "cfgGet" });
  assert.deepEqual([cfg.source, cfg.config.device.name, cfg.restartNeeded], ["file", "From file", true]);
  assert.match(d.cq.netcfg.text, /192\.168\.40\.1/);
  assert.ok(d.events.some(e => e.evt === "log" && /apply after a restart/.test(e.msg)));

  const broken = device(V1, { "device-config.json": "{ not json" }, d.cq.netcfg.text);
  const [b] = broken.ask({ cmd: "cfgGet" });
  assert.equal(b.source, "nvram");
  assert.equal(b.config.interfaces[0].ip, "192.168.40.1", "still reachable at the last good address");
  assert.match(b.errors[0].msg, /not valid JSON/);

  const newer = device(V1, { "device-config.json": JSON.stringify(doc({ version: "2.0" })) });
  const [n] = newer.ask({ cmd: "cfgGet" });
  assert.deepEqual([n.source, n.errors[0].path], ["defaults", "version"]);
});

test("cfgReset deletes the file and the NVRAM copy", async () => {
  const d = device(V1, { "device-config.json": JSON.stringify(doc({ device: { name: "x" } })) }, "CQNET1\nUSB0|1|static|10.1.1.1|24\n");
  const [r] = d.ask({ cmd: "cfgReset" });
  assert.deepEqual([r.evt, r.restartNeeded], ["configSaved", true]);
  assert.equal(await d.read("device-config.json"), null);
  assert.equal(d.cq.netcfg.text, "");
  assert.equal(d.ask({ cmd: "cfgGet" })[0].source, "defaults");
});

test("UART0 with role console is kept from programs (D5): ERR 2 and the reason in info", () => {
  const d = device(V1, { "device-config.json": JSON.stringify(doc({ serial: [{ name: "UART0", role: "console" }] })) });
  const [info] = d.ask({ cmd: "info" });
  assert.deepEqual(info.peripherals.find(p => p.name === "UART0"),
    { name: "UART0", kind: "uart", available: false, reason: "role console in the device configuration" });
  d.ask({ cmd: "load", src: "VAR u : FB_UART_PORT; END_VAR u(PORT := 'UART0');" });
  d.ask({ cmd: "run" });
  for (let i = 0; i < 3; i++) d.advance(10);
  while (d.platform.tick() === 2) { /* finish the cycle */ }
  assert.equal(d.platform.runtime.vm.get("u.ERR"), 2);
});
