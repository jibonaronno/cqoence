// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Every script and stylesheet the IDE page loads must also be staged into
// the device's `www` partition by espusbncm/main/CMakeLists.txt; a file
// missing there is a 404 on the board and stops the IDE from starting.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const WEB = path.join(__dirname, "..", "web-ide");
const CMAKE = path.join(__dirname, "..", "..", "..", "espusbncm", "main", "CMakeLists.txt");

test("the firmware stages every file index.html loads", () => {
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const cmake = fs.readFileSync(CMAKE, "utf8");
  const refs = [...html.matchAll(/(?:src|href)="([^"#?:]+)"/g)].map(m => m[1]);
  assert.ok(refs.length > 20, "index.html references found");
  const missing = refs.filter(ref => {
    assert.ok(fs.existsSync(path.join(WEB, ref)), `index.html loads ${ref}, which does not exist`);
    const parts = ref.split("/");
    if (parts.length === 1) return !cmake.includes(`web-ide/${ref}"`) && !cmake.includes(`dist/${ref}"`);
    const ext = path.extname(ref);
    if (parts.length === 2) return !cmake.includes(`web-ide/${parts[0]}/*${ext}"`);
    const dir = parts.slice(0, -1).join("/");
    return !cmake.includes(`web-ide/${dir}/*${ext}"`) && !cmake.includes(`web-ide/${ref}"`);
  });
  assert.deepEqual(missing, [], "add these to the www staging in espusbncm/main/CMakeLists.txt");
});
