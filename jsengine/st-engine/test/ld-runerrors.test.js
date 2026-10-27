// Errors of the running generated ST back to the rung (planB-Phase 5.md, 5.5):
// runtime errors from TEST01 programs are found in the line map.
// Run: node --test test/ld-runerrors.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { VirtualMachine } = require("../engine-js/vm");
const check = require("../web-ide/ladder/ld-check");
const codegen = require("../web-ide/ladder/ld-codegen");

const DIR = path.join(__dirname, "..", "web-ide", "ladder", "tests", "TEST01");

function load(file) {
  const r = check.checkText(fs.readFileSync(path.join(DIR, file), "utf8"));
  assert.equal(r.runnable, true, file);
  return r;
}

// Runs one scan; returns the error and its ST line, as the scheduler reports them.
function failingScan(vm) {
  try {
    vm.scan({}, { now: 0 });
  } catch (error) {
    return { error, line: vm.lineAt(vm.lastPc) };
  }
  return null;
}

test("F04 STACK_INT: an array index out of bounds points at the PUSH_STK rung that writes STK[PTR]", () => {
  const r = load("F04_STACK_INT.ld.json");
  const g = r.compile.generated;
  const vm = new VirtualMachine(g.st);
  vm.scan({}, { now: 0 });
  vm.set("PTR", 200);
  vm.image.set(r.project.variables.find(v => v.name === "PUSH").address, true);
  const fail = failingScan(vm);
  assert.ok(fail, "the scan fails");
  assert.match(fail.error.message, /out of bounds/);
  const at = codegen.explain(g.map, fail.line);
  assert.match(at.path, /^rungs\[\d+\]/);
  const rung = r.project.rungs[Number(/^rungs\[(\d+)\]/.exec(at.path)[1])];
  assert.match(rung.comment, /STK\[PTR\] := IN/);
  assert.equal(at.userLine, null, "generated rung code, not user text");
});

test("explain: every line of every TEST01 program maps into the file or is declared outside rungs", () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".ld.json"));
  for (const file of files) {
    const r = load(file);
    const g = r.compile.generated;
    const lines = g.st.split("\n").length;
    for (const e of g.map) {
      assert.ok(e.start >= 1 && e.end <= lines && e.start <= e.end, `${file}: ${e.path} ${e.start}-${e.end}`);
      const at = codegen.explain(g.map, e.start);
      assert.ok(at.path === e.path || at.path.startsWith(e.path) || e.path.startsWith(at.path.split(".")[0]),
        `${file}: line ${e.start} -> ${at.path}, expected inside ${e.path}`);
    }
    assert.deepEqual(codegen.explain(g.map, null), { path: "", entry: null, userLine: null });
  }
});

test("explain: a line inside an ST POU source gives the line in that source", () => {
  const r = load("F03_FWD_REV_MON.ld.json");
  const g = r.compile.generated;
  const src = g.map.find(e => e.user && /^pous\[\d+\]\.source$/.test(e.path));
  assert.ok(src, "CMD_MONITOR is ST");
  const at = codegen.explain(g.map, src.start + 2);
  assert.equal(at.path, src.path);
  assert.equal(at.userLine, 3);
});
