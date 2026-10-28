// The version shown in the IDE (web-ide/ide.js IDE_VERSION) must match
// package.json (major.minor) and the latest entry of CHANGELOG.md.
// Run: node --test test/version.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("IDE version = package.json version = latest CHANGELOG entry", () => {
  const pkg = require("../package.json").version;
  const ide = /const IDE_VERSION = "([\d.]+)"/.exec(fs.readFileSync(path.join(__dirname, "..", "web-ide", "ide.js"), "utf8"))[1];
  const changelog = fs.readFileSync(path.join(__dirname, "..", "..", "..", "CHANGELOG.md"), "utf8");
  const latest = /^## v([\d.]+)/m.exec(changelog)[1];
  assert.equal(pkg.split(".").slice(0, 2).join("."), ide, "package.json and web-ide/ide.js IDE_VERSION");
  assert.equal(latest, ide, "the first ## vX.Y heading of CHANGELOG.md");
});
