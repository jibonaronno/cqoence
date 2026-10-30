// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The C core and the PC port, end to end: builds sdk/ports/posix (make, gcc)
// and runs the port conformance kit (sdk/tools/cq-port-test.js) against it.
// Skipped when make / gcc are missing or Node.js has no WebSocket (< 22).
// Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { execFileSync } = require("child_process");

const POSIX = path.join(__dirname, "..", "..", "ports", "posix");

function missing() {
  if (typeof WebSocket !== "function") return "Node.js has no WebSocket (needs 22+)";
  for (const tool of ["make", "gcc"]) {
    try {
      execFileSync(tool, ["--version"], { stdio: "ignore" });
    } catch (_error) {
      return `${tool} not installed`;
    }
  }
  return false;
}

for (const board of ["hlpd-v1", "hlpd-v2"]) {
  test(`the PC port emulating ${board} passes the port conformance kit`, { skip: missing(), timeout: 180000 }, async () => {
    execFileSync("make", ["-C", POSIX, `BOARD=${board}`, "-j4"], { stdio: "ignore", timeout: 170000 });
    const { main } = require("../../tools/cq-port-test");
    const lines = [];
    const log = console.log;
    console.log = line => lines.push(String(line));
    let code;
    try {
      code = await main(["--pc", path.join(POSIX, "build", board, "cq-plc"), "--http", String(18100 + Math.floor(Math.random() * 800))]);
    } finally {
      console.log = log;
    }
    assert.equal(code, 0, lines.join("\n"));
    assert.ok(lines.some(l => l.startsWith("ok - I/O")), "the I/O check ran");
  });
}

test("the PC port: Apply and restart brings the device back with the new network settings (NVRAM copy)",
  { skip: missing(), timeout: 60000 }, async () => {
    execFileSync("make", ["-C", POSIX, "BOARD=hlpd-v1", "-j4"], { stdio: "ignore", timeout: 50000 });
    const { spawn } = require("child_process");
    const fs = require("fs");
    const os = require("os");
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "cq-cfg-test-"));
    const port = 18900 + Math.floor(Math.random() * 90);
    const proc = spawn(path.join(POSIX, "build", "hlpd-v1", "cq-plc"), ["--http", String(port), "--data", data]);
    let out = "";
    proc.stdout.on("data", d => { out += d; });
    proc.stderr.on("data", d => { out += d; });
    const until = async (re, ms) => {
      for (let t = 0; t < ms; t += 50) {
        if (re.test(out)) return;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error(`expected ${re} from the PC port:\n${out}`);
    };
    const connect = () => new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const events = [];
      ws.onmessage = m => events.push(JSON.parse(String(m.data)));
      ws.onopen = () => resolve({ ws, events });
      ws.onerror = reject;
    });
    try {
      await until(/PLC ready/, 8000);
      assert.match(out, /Network USB0: board default/);
      const a = await connect();
      a.ws.send(JSON.stringify({ cmd: "cfgSet", restart: true, config: { format: "cq-device-config", version: "1.0",
        device: { name: "Restart test" }, interfaces: [{ name: "USB0", mode: "static", ip: "192.168.40.1", prefix: 24 }] } }));
      await until(/Network USB0: static 192\.168\.40\.1\/24 \(device configuration\)/, 10000);
      assert.ok(a.events.some(e => e.evt === "configSaved" && e.restarting && e.restartNeeded), JSON.stringify(a.events));
      await until(/PLC ready[\s\S]*PLC ready/, 8000);
      const b = await connect();
      b.ws.send(JSON.stringify({ cmd: "info" }));
      await new Promise(r => setTimeout(r, 300));
      const info = b.events.find(e => e.evt === "info");
      assert.deepEqual([info.config.name, info.config.configSource, info.config.restartNeeded], ["Restart test", "file", false]);
      b.ws.close();
    } finally {
      proc.kill();
      fs.rmSync(data, { recursive: true, force: true });
    }
  });
