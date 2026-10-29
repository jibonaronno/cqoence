// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The I/O expander driver with the core's scan I/O, against simulated
// TCA9555 chips (sdk/drivers/test/ioexp_test.c, built with gcc). Skipped
// without gcc. Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const SDK = path.join(__dirname, "..", "..");

function haveGcc() {
  try {
    execFileSync("gcc", ["--version"], { stdio: "ignore" });
    return true;
  } catch (_error) {
    return false;
  }
}

test("HLPD-V2's DI / DO through two TCA9555 expanders (simulated)", { skip: !haveGcc() && "gcc not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cq-ioexp-"));
  const exe = path.join(dir, "ioexp_test");
  const src = ["drivers/test/ioexp_test.c", "core/cq_io.c", "core/cq_err.c", "drivers/cq_ioexp.c",
    "os/cq_os_posix.c", "boards/hlpd-v2/board.c"].map(f => path.join(SDK, f));
  execFileSync("gcc", ["-std=c11", "-Wall", "-Wextra", "-Werror", "-pthread",
    "-I", path.join(SDK, "include"), "-I", path.join(SDK, "core"), "-I", path.join(SDK, "drivers"),
    ...src, "-o", exe]);
  let out;
  try {
    out = execFileSync(exe, { encoding: "utf8" });
  } catch (error) {
    out = String(error.stdout);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(out, /^0 failed$/m, out);
  assert.equal((out.match(/^ok - /gm) || []).length, 9, out);
});
