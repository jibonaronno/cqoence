// Where the ST Editor's text comes from (planB-Phase 5.md, 5.1). No DOM: the
// dialogs and badges are ld-stlink.js; this file only decides.
//
//   origin "default"        the untouched example the IDE starts with
//          "user"           the user's own program (or ST they chose to keep)
//          "ladder"         exactly the ST generated from the ladder diagram
//          "ladder-edited"  generated, then edited in the ST Editor
//
// The state also holds ladderFile (the diagram the ST came from), generatedText
// (the text written, so "edited" is a real difference), previousText (the ST a
// replacement overwrote, for one Restore) and kept (Keep my ST was chosen: the
// ladder no longer asks on every edit, question 3).
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else {
    root.LD = root.LD || {};
    root.LD.stsync = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  const ORIGINS = ["default", "user", "ladder", "ladder-edited"];

  function make(fields) {
    return Object.assign({ origin: "user", ladderFile: null, generatedText: null, previousText: null, kept: false }, fields);
  }

  // The state after a reload: the stored one checked against the editor text,
  // or a new one when nothing (or something unreadable) was stored.
  function load(storedText, editorText, defaultText) {
    let stored = null;
    try {
      stored = storedText ? JSON.parse(storedText) : null;
    } catch (_error) {
      stored = null;
    }
    if (!stored || !ORIGINS.includes(stored.origin)) {
      return make({ origin: editorText === defaultText ? "default" : "user" });
    }
    return classify(make(stored), editorText, defaultText);
  }

  // Corrects the origin from the text itself: generated text that differs is
  // edited, edited text that is the generated text again is not.
  function classify(state, text, defaultText) {
    if (state.origin === "default" && text !== defaultText) return make(Object.assign({}, state, { origin: "user" }));
    if (state.origin === "ladder" && text !== state.generatedText) return make(Object.assign({}, state, { origin: "ladder-edited" }));
    if (state.origin === "ladder-edited" && text === state.generatedText) return make(Object.assign({}, state, { origin: "ladder" }));
    return state;
  }

  // An edit in the ST Editor. ask: the first edit of generated ST, which the
  // page confirms (Edit ST anyway -> confirmEdit) or undoes (Cancel).
  function onStEdit(state, text, defaultText) {
    if (state.origin === "ladder" && text !== state.generatedText) return { state, ask: true };
    return { state: classify(state, text, defaultText), ask: false };
  }

  function confirmEdit(state) {
    return make(Object.assign({}, state, { origin: "ladder-edited" }));
  }

  // The ladder project changed; generated is its ST, or null while the diagram
  // has problems (nothing is written then). action:
  //   "none"   nothing to do (or the text already is the generated ST)
  //   "write"  replace the text silently: nothing of the user's can be lost
  //   "ask"    the user's ST or edits would be lost: Replace ST / Keep my ST
  //   "stale"  Keep my ST was chosen before: only show that the ST differs
  function onLadderChange(state, text, generated) {
    if (generated === null) return { state, action: "none" };
    if (text === generated) {
      const same = state.origin === "ladder" && state.generatedText === generated;
      return { state: same ? state : make(Object.assign({}, state, { origin: "ladder", generatedText: generated, kept: false })), action: "none" };
    }
    if (state.origin === "ladder" || state.origin === "default") return { state, action: "write" };
    if (state.origin === "user" && state.kept) return { state, action: "stale" };
    return { state, action: "ask" };
  }

  // Writes the generated ST. Text that was the user's (their program or their
  // edits) becomes previousText, so Restore can bring it back once.
  function replace(state, text, generated, ladderFile) {
    const ours = state.origin === "user" || state.origin === "ladder-edited";
    return make({
      origin: "ladder",
      ladderFile: ladderFile || null,
      generatedText: generated,
      previousText: ours && text !== generated ? text : state.previousText,
      kept: false
    });
  }

  function keep(state) {
    return make(Object.assign({}, state, { origin: "user", kept: true }));
  }

  // { state, text } with the overwritten ST back, or null when there is none.
  // Restoring is a choice for that ST, so it counts as Keep my ST.
  function restore(state) {
    if (state.previousText === null) return null;
    return { text: state.previousText, state: make(Object.assign({}, state, { origin: "user", kept: true, previousText: null })) };
  }

  // True when the ST Editor does not hold this diagram's ST (the Ladder tab badge).
  function stale(state, text, generated) {
    if (generated === null) return state.origin !== "ladder" && state.origin !== "default";
    return text !== generated && state.origin !== "default";
  }

  function serialize(state) {
    return JSON.stringify(state);
  }

  return { ORIGINS, load, classify, onStEdit, confirmEdit, onLadderChange, replace, keep, restore, stale, serialize };
});
