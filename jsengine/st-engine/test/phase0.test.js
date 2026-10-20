// Phase 0 of the ladder editor: the engine exports what web-ide/ladder/ld-*.js reads,
// both from the source and from the browser bundle.
// Test: From path js-engine/st-engine/ run command node --test test/phase0.test.js
// install NodeJs in windows winget install OpenJS.NodeJS.LTS
// npm test runs node --test with no file argument, which finds and runs every *.test.js file
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// What is E? node --test or npm test is Node's built in test runner. 
// Here E (Engine) holds everything the STEngine Exports
function checkExports(E) {
  assert.ok(E.stdlib.FB_DEFS.TON.inputs.IN, "FB_DEFS.TON");
  assert.equal(E.stdlib.FB_DEFS.CTU.outputs.CV, "INT");
  assert.equal(E.functions.isStandardFunction("ADD"), true);
  assert.equal(E.functions.isStandardFunction("NOPE"), false);
  assert.equal(E.types.isElementaryType("BOOL"), true);
  assert.equal(E.types.isElementaryType("TON"), false);
  assert.ok(E.KEYWORDS.has ? E.KEYWORDS.has("IF") : E.KEYWORDS.includes("IF"), "KEYWORDS has IF");
  assert.equal(E.parseAddress("%IX0.3").bit, 3);
  assert.equal(E.fits("X", "BOOL"), true);
  assert.equal(E.fits("W", "BOOL"), false);
}

test("engine source exports the ladder editor API", () => {
  checkExports(require("../engine-js/index"));
  // Here E is the `module.exports` of engine-js/index.js
  /*
  { tokenize, parse, compile, VirtualMachine, ScanScheduler, Debugger,
  Runtime, Protocol, ProcessImage, parseAddress,
  stdlib, functions, types, KEYWORDS, fits }   // last line = what the ladder editor needs
  */
});

test("web-ide bundle exports the ladder editor API", () => {
  delete globalThis.STEngine;
  require(path.join(__dirname, "..", "web-ide", "st-runtime.js"));
  checkExports(globalThis.STEngine);
});
