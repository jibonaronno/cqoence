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
