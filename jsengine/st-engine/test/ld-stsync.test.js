// The ST origin flag (planB-Phase 5.md, 5.1): every transition of ld-stsync.js.
// Run: node --test test/ld-stsync.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../web-ide/ladder/ld-stsync");

const DEFAULT = "PROGRAM Blink\nEND_PROGRAM\n";
const GEN1 = "PROGRAM Main\n(* rung 1 *)\nEND_PROGRAM\n";
const GEN2 = "PROGRAM Main\n(* rung 1 *)\n(* rung 2 *)\nEND_PROGRAM\n";
const MINE = "PROGRAM Mine\nEND_PROGRAM\n";

function ladderState() {
  return S.replace(S.load(null, DEFAULT, DEFAULT), DEFAULT, GEN1, "A.ld.json");
}

test("load: nothing stored gives default for the example, user for other text", () => {
  assert.equal(S.load(null, DEFAULT, DEFAULT).origin, "default");
  assert.equal(S.load(null, MINE, DEFAULT).origin, "user");
  assert.equal(S.load("{broken", MINE, DEFAULT).origin, "user");
  assert.equal(S.load(JSON.stringify({ origin: "elsewhere" }), DEFAULT, DEFAULT).origin, "default");
});

test("load: a stored state is checked against the editor text", () => {
  const stored = S.serialize(ladderState());
  assert.equal(S.load(stored, GEN1, DEFAULT).origin, "ladder");
  assert.equal(S.load(stored, GEN1 + "x", DEFAULT).origin, "ladder-edited");
  const edited = S.serialize(S.confirmEdit(ladderState()));
  assert.equal(S.load(edited, GEN1, DEFAULT).origin, "ladder");
  assert.equal(S.load(S.serialize(S.load(null, DEFAULT, DEFAULT)), MINE, DEFAULT).origin, "user");
});

test("question 5: the untouched example is replaced without asking", () => {
  const s = S.load(null, DEFAULT, DEFAULT);
  assert.equal(S.onLadderChange(s, DEFAULT, GEN1).action, "write");
  const r = S.replace(s, DEFAULT, GEN1, "A.ld.json");
  assert.equal(r.origin, "ladder");
  assert.equal(r.previousText, null, "the example is not kept for Restore");
});

test("an edited example is the user's program", () => {
  const r = S.onStEdit(S.load(null, DEFAULT, DEFAULT), MINE, DEFAULT);
  assert.equal(r.ask, false);
  assert.equal(r.state.origin, "user");
  assert.equal(S.onLadderChange(r.state, MINE, GEN1).action, "ask");
});

test("question 1: while generated, every ladder change rewrites silently", () => {
  const s = ladderState();
  assert.equal(S.onLadderChange(s, GEN1, GEN2).action, "write");
  assert.equal(S.onLadderChange(s, GEN1, GEN1).action, "none");
  assert.equal(S.onLadderChange(s, GEN1, null).action, "none", "a diagram with problems writes nothing");
  const r = S.replace(s, GEN1, GEN2, "A.ld.json");
  assert.equal(r.generatedText, GEN2);
  assert.equal(r.previousText, null, "generated text is not kept for Restore");
});

test("question 2: the first edit of generated ST asks; Edit ST anyway marks it edited", () => {
  const s = ladderState();
  const r = S.onStEdit(s, GEN1 + "x", DEFAULT);
  assert.equal(r.ask, true);
  assert.equal(r.state, s, "nothing changes until the answer");
  const edited = S.confirmEdit(s);
  assert.equal(edited.origin, "ladder-edited");
  const again = S.onStEdit(edited, GEN1 + "xy", DEFAULT);
  assert.equal(again.ask, false, "only the first edit asks");
  assert.equal(S.onStEdit(edited, GEN1, DEFAULT).state.origin, "ladder", "undoing the edit makes it generated again");
});

test("decision 3: a ladder change with ST edits asks; Replace keeps the old text for Restore", () => {
  const edited = S.confirmEdit(ladderState());
  assert.equal(S.onLadderChange(edited, GEN1 + "x", GEN2).action, "ask");
  const r = S.replace(edited, GEN1 + "x", GEN2, "A.ld.json");
  assert.equal(r.origin, "ladder");
  assert.equal(r.previousText, GEN1 + "x");
  const back = S.restore(r);
  assert.equal(back.text, GEN1 + "x");
  assert.equal(back.state.origin, "user");
  assert.equal(back.state.kept, true);
  assert.equal(back.state.previousText, null, "Restore works once");
  assert.equal(S.restore(back.state), null);
});

test("question 3: after Keep my ST, later ladder changes do not ask again", () => {
  const user = S.load(null, MINE, DEFAULT);
  assert.equal(S.onLadderChange(user, MINE, GEN1).action, "ask");
  const kept = S.keep(user);
  assert.equal(kept.origin, "user");
  assert.equal(S.onLadderChange(kept, MINE, GEN2).action, "stale");
  assert.equal(S.stale(kept, MINE, GEN2), true);
  const r = S.replace(kept, MINE, GEN2, "A.ld.json");
  assert.equal(r.kept, false);
  assert.equal(r.previousText, MINE);
});

test("Keep my ST on edited generated ST makes it the user's", () => {
  const kept = S.keep(S.confirmEdit(ladderState()));
  assert.equal(kept.origin, "user");
  assert.equal(kept.kept, true);
});

test("text equal to the generated ST is generated, whatever the origin", () => {
  const r = S.onLadderChange(S.keep(S.load(null, MINE, DEFAULT)), GEN1, GEN1);
  assert.equal(r.action, "none");
  assert.equal(r.state.origin, "ladder");
  assert.equal(r.state.kept, false);
});

test("stale: the Ladder tab badge", () => {
  const s = ladderState();
  assert.equal(S.stale(s, GEN1, GEN1), false);
  assert.equal(S.stale(s, GEN1, null), false, "problems: the last good ST is still the diagram's");
  assert.equal(S.stale(S.load(null, DEFAULT, DEFAULT), DEFAULT, GEN1), false);
  assert.equal(S.stale(S.confirmEdit(s), GEN1 + "x", null), true);
});
