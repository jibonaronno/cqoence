// Golden ST (planB-Phase 6, step 6e): the ST generated from every ladder file in
// examples/, TEST01 and TEST02 must equal its saved golden/NAME.st exactly. After an
// intended change to the generated ST: node tools/ladder-golden.js, then git diff.
// Run: node --test test/ld-golden.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const golden = require("../tools/ladder-golden");

const ROOT = path.join(__dirname, "..");

for (const g of golden.build()) {
  const name = path.relative(path.join(ROOT, "web-ide", "ladder"), g.source);
  test(`golden ST: ${name}`, () => {
    assert.ok(fs.existsSync(g.golden), `no golden file for ${name}: run node tools/ladder-golden.js`);
    const want = fs.readFileSync(g.golden, "utf8").split("\n");
    const got = g.st.split("\n");
    const line = got.findIndex((l, i) => l !== want[i]);
    if (line !== -1 || got.length !== want.length) {
      const at = line === -1 ? Math.min(got.length, want.length) : line;
      assert.fail(`${name}: the generated ST differs from ${path.relative(ROOT, g.golden)} at line ${at + 1}\n` +
        `  golden:    ${JSON.stringify(want[at])}\n  generated: ${JSON.stringify(got[at])}\n` +
        "If the change is intended: node tools/ladder-golden.js, then review git diff.");
    }
  });
}
