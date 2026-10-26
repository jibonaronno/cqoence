// Opening and saving ladder files, autosave (web-ide/ladder/ld-io.js; planB-Phase 4.md, step 4a).
// Run: node --test test/ld-io.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const io = require("../web-ide/ladder/ld-io");
const model = require("../web-ide/ladder/ld-model");

const EXAMPLES = path.join(__dirname, "..", "web-ide", "ladder", "examples");
const examples = fs.readdirSync(EXAMPLES).filter(f => f.endsWith(".ld.json"));

test("every example opens and saves back to identical text", () => {
  assert.ok(examples.length >= 5);
  for (const file of examples) {
    const text = fs.readFileSync(path.join(EXAMPLES, file), "utf8");
    const r = io.openText(text, file);
    assert.equal(r.ok, true, `${file}: ${r.title}`);
    assert.deepEqual(r.notes, [], file);
    assert.equal(io.saveText(r.project), text, `${file} round trip (examples are kept in the saved layout)`);
    assert.equal(io.isDirty(r.project, r.savedText), false);
    assert.deepEqual(io.saveWarnings(r.project), []);
  }
});

test("layout is not a change: a hand-formatted file opens clean and saves in the canonical layout", () => {
  const compact = '{"format":"st-ide-ladder","version":2,"program":"P","variables":[{"name":"A","type":"BOOL","section":"VAR"}],' +
    '"rungs":[{"id":"r1","logic":{"id":"n1","contact":"NO","var":"A"},"outputs":[{"id":"o1","coil":"normal","var":"A"}]}]}';
  const r = io.openText(compact, "p.ld.json");
  assert.equal(io.isDirty(r.project, r.savedText), false);
  const saved = io.saveText(r.project);
  assert.deepEqual(JSON.parse(saved), JSON.parse(compact));
  assert.equal(io.saveText(io.openText(saved).project), saved, "saving twice gives the same bytes");
});

test("each rejection stage gives its title and every problem with its path", () => {
  const good = JSON.parse(fs.readFileSync(path.join(EXAMPLES, "weigh-function.ld.json"), "utf8"));
  const fail = (text, stage, title) => {
    const r = io.openText(text, "bad.ld.json");
    assert.equal(r.ok, false);
    assert.equal(r.stage, stage);
    assert.equal(r.title, title);
    assert.ok(r.errors.length > 0);
    return r.errors.map(e => (e.path ? `${e.path}: ${e.message}` : e.message));
  };
  assert.match(fail("{ not json", 1, "The file is not valid JSON (stage 1 of 5)")[0], /^Invalid JSON at position \d+$/);
  assert.deepEqual(fail(JSON.stringify(Object.assign({}, good, { version: 7 })), 2,
    "This is not a ladder file, or its version is not supported (stage 2 of 5)"), ["Unsupported version 7"]);
  const shape = JSON.parse(JSON.stringify(good));
  shape.rungs[0].outputs[0].coyl = "normal";
  shape.variables[0].adress = "%IX0.0";
  const shapeErrors = fail(JSON.stringify(shape), 3, "The file's shape is wrong (stage 3 of 5)");
  assert.ok(shapeErrors.some(e => e.startsWith("variables[0].adress")));
  const meaning = JSON.parse(JSON.stringify(good));
  meaning.rungs[0].logic.series[0].var = "Strt";
  meaning.rungs[1].logic.series[0].var = "Nope";
  assert.deepEqual(fail(JSON.stringify(meaning), 4, "The file's meaning is wrong (stage 4 of 5)"), [
    'rungs[0].logic.series[0].var: undeclared variable "Strt"',
    'rungs[1].logic.series[0].var: undeclared variable "Nope"'
  ]);
});

test("a version 1 file opens upgraded, with a note, and is dirty (saving changes it)", () => {
  const v1 = { format: "st-ide-ladder", version: 1, program: "Old",
    variables: [{ name: "A", type: "BOOL", section: "VAR" }, { name: "Y", type: "BOOL", section: "VAR" }],
    rungs: [{ id: "r1", logic: { id: "n1", contact: "NO", var: "A" }, outputs: [{ id: "o1", coil: "normal", var: "Y" }] }] };
  const text = JSON.stringify(v1, null, 2) + "\n";
  const r = io.openText(text, "old.ld.json");
  assert.equal(r.ok, true);
  assert.equal(r.upgradedFrom, 1);
  assert.equal(r.project.version, 2);
  assert.deepEqual(r.notes, ["old.ld.json is a version 1 file; it opens as version 2 and is saved as version 2."]);
  assert.equal(io.isDirty(r.project, r.savedText), true);
});

test("generated ST that does not compile: the file opens anyway, with a note (FORMAT-v2 §7 stage 5)", () => {
  const doc = { format: "st-ide-ladder", version: 2, program: "Main",
    variables: [{ name: "Y", type: "BOOL", section: "VAR" }],
    rungs: [{ id: "r1", logic: { id: "n1", expr: "Y AND Missing" }, outputs: [{ id: "o1", coil: "normal", var: "Y" }] }] };
  const r = io.openText(JSON.stringify(doc), "wip.ld.json");
  assert.equal(r.ok, true);
  assert.equal(r.compileErrors.length, 1);
  assert.equal(r.compileErrors[0].path, "rungs[0].logic.expr");
  assert.deepEqual(r.notes, ["wip.ld.json opened, but its generated ST does not compile yet (see Problems)."]);
});

test("size limit, save warnings, file names", () => {
  const big = io.openText(" ".repeat(io.MAX_FILE_BYTES + 1), "big.ld.json");
  assert.equal(big.ok, false);
  assert.equal(big.title, "The file is too large");
  assert.equal(io.byteLength("aé€😀"), 1 + 2 + 3 + 4);

  const p = model.createProject("Main");
  p.rungs.push({ id: "r1", logic: { id: "n1", contact: "NO", var: "" }, outputs: [] });
  const warnings = io.saveWarnings(p);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^\d+ problems? \(the file's shape is wrong\); the file is saved, but it will not open until they are fixed\.$/);

  assert.equal(io.fileName({ program: "WeighStation" }), "WeighStation.ld.json");
  assert.equal(io.fileName({ program: "Main" }, "my weigh station v2.ld.json"), "my_weigh_station_v2.ld.json");
  assert.equal(io.fileName({ program: "Main" }, "../../etc/passwd"), "etc_passwd.ld.json");
  assert.equal(io.fileName({ program: "Main" }, "x".repeat(50)), `${"x".repeat(32)}.ld.json`);
  assert.equal(io.isValidName("weigh-1.ld.json"), true);
  assert.equal(io.isValidName("a/b.ld.json"), false);
  assert.equal(io.isValidName("weigh.json"), false);
});

test("autosave: project and open file survive a reload; broken text falls back to a new project", () => {
  const map = new Map();
  const store = { get: k => (map.has(k) ? map.get(k) : null), set: (k, v) => map.set(k, v) };
  const a = io.autosave(store);
  assert.deepEqual(a.loadProject().errors, []);
  assert.equal(a.loadProject().project.program, "Main");

  const p = model.createProject("Plant");
  p.rungs.push({ id: "r1", logic: null, outputs: [] });           // work in progress is kept
  a.saveProject(p);
  a.saveFile({ name: "plant.ld.json", location: "computer", savedText: "{}" });
  const b = io.autosave(store);
  assert.equal(b.loadProject().project.program, "Plant");
  assert.equal(b.loadProject().project.rungs.length, 1);
  assert.deepEqual(b.loadFile(), { name: "plant.ld.json", location: "computer", savedText: "{}" });

  map.set(io.PROJECT_KEY, "{ broken");
  const c = b.loadProject();
  assert.equal(c.project.program, "Main");
  assert.equal(c.errors.length, 1);
  map.set(io.FILE_KEY, "nonsense");
  assert.equal(b.loadFile(), null);
});

test("examples/index.js (the Examples menu) is up to date with examples/*.ld.json", () => {
  const { build } = require("../tools/ladder-examples");
  const current = fs.readFileSync(path.join(EXAMPLES, "index.js"), "utf8");
  assert.equal(current, build(), "run `node tools/ladder-examples.js` (or `npm run bundle`)");
  const list = require("../web-ide/ladder/examples/index.js");
  assert.deepEqual(list.map(e => e.name), examples.slice().sort());
});
