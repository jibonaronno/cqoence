// Undo / redo by snapshots: the saved file text of the project before each
// change (model.toJSON), so a snapshot is exactly what a save would write.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else {
    root.LD = root.LD || {};
    root.LD.History = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  class History {
    constructor(limit) {
      this.limit = limit || 100;
      this.past = [];      // [{ text, label }], oldest first
      this.future = [];
    }

    // Call with the state *before* a change. Identical consecutive states are kept once.
    record(text, label) {
      const last = this.past[this.past.length - 1];
      if (last && last.text === text) return;
      this.past.push({ text, label: label || "" });
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }

    get canUndo() { return this.past.length > 0; }
    get canRedo() { return this.future.length > 0; }
    get undoLabel() { return this.canUndo ? this.past[this.past.length - 1].label : ""; }
    get redoLabel() { return this.canRedo ? this.future[this.future.length - 1].label : ""; }

    // Returns the state to restore, or null; `current` is the state being left.
    undo(current) {
      const step = this.past.pop();
      if (!step) return null;
      this.future.push({ text: current, label: step.label });
      return step.text;
    }

    redo(current) {
      const step = this.future.pop();
      if (!step) return null;
      this.past.push({ text: current, label: step.label });
      return step.text;
    }

    clear() {
      this.past = [];
      this.future = [];
    }
  }

  return History;
});
