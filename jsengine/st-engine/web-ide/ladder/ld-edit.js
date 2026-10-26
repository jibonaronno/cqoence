// Editor operations on a project, without DOM: create a palette element,
// insert it relative to the selection, delete the selection. ld-editor.js
// calls these inside LadderTab.change() so every one is undoable.
//
// selection: null, or { id } where id is a rung, logic node or output id.
// mode: "after" (in series, right of the selection), "before", or "branch"
// (parallel, below the selection). Outputs always stack, so for them
// "branch" means "after".
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"), require("./ld-model"));
  } else {
    root.LD = root.LD || {};
    root.LD.edit = factory(root.LD.catalog, root.LD.model);
  }
})(typeof self !== "undefined" ? self : this, function (catalog, model) {
  // Palette entries: id -> { side, make(project, spec) }.
  const LOGIC = new Set(["contact", "compare", "expr", "block", "call"]);

  // A free instance name for a block: TON1, TON2, FB_Pump1 ...
  function instanceName(project, block) {
    let n = 1;
    while (model.findVariable(project, `${block}${n}`)) n++;
    return `${block}${n}`;
  }

  // spec: { kind: "contact", mode: "NO" } | { kind: "coil", mode: "set" } | { kind: "compare" }
  //     | { kind: "expr" } | { kind: "block", block: "TON" } | { kind: "call", call: "ADD" }
  //     | { kind: "move" } | { kind: "func" }
  //     | { kind: "execute" }
  // Returns { node, side }. A block also declares its instance variable (VAR).
  function create(project, spec) {
    switch (spec.kind) {
      case "contact": return { node: model.contact(project, spec.mode || "NO", ""), side: "logic" };
      case "compare": return { node: model.compare(project, spec.mode || "GT", "", "0"), side: "logic" };
      case "expr": return { node: model.expr(project, "TRUE"), side: "logic" };
      case "block": {
        const def = catalog.blockDef(spec.block, catalog.pouTable(project));
        const type = def ? def.name : spec.block;
        const instance = instanceName(project, type);
        model.addVariable(project, { name: instance, type, section: "VAR" });
        return { node: model.block(project, type, instance), side: "logic" };
      }
      case "call": {
        // A standard function starts with every input listed and empty (all are
        // required). A FUNCTION of the file starts with none: an input that is
        // not wired keeps its declared default, and the panel lists them all.
        const name = spec.call || "ADD";
        const { fn, names } = catalog.callParams(name, 2, catalog.pouTable(project));
        const args = {};
        if (!fn || !fn.user) for (const n of names) args[n] = "";
        return { node: model.call(project, fn ? fn.name : name, args), side: "logic" };
      }
      case "coil": return { node: model.coil(project, spec.mode || "normal", ""), side: "output" };
      case "move": return { node: model.move(project, "0", ""), side: "output" };
      case "func": return { node: model.func(project, "ADD", ["0", "0"], ""), side: "output" };
      case "execute": return { node: model.execute(project, "(* ST statements *)"), side: "output" };
      default: throw new Error(`Unknown palette element "${spec.kind}"`);
    }
  }

  // Inserts node next to the selection. Returns the new selection ({ id }).
  function insert(project, selection, node, side, mode) {
    const at = selection ? where(project, selection.id) : null;

    if (!at) {                                   // nothing selected: a new rung at the end
      model.addRung(project, side === "logic" ? { logic: node } : { outputs: [node] });
      return { id: node.id };
    }
    const rung = at.rung;

    if (side === "logic") {
      if (at.kind === "logic") {
        if (mode === "branch") model.insertParallel(project, at.id, node);
        else model.insertSeries(project, at.id, node, mode === "before" ? "before" : "after");
      } else {
        model.appendLogic(project, rung.id, node, at.kind === "rung" && mode === "before" ? "start" : "end");
      }
      return { id: node.id };
    }

    let index = rung.outputs.length;
    if (at.kind === "output") index = rung.outputs.indexOf(at.node) + (mode === "before" ? 0 : 1);
    else if (at.kind === "rung" && mode === "before") index = 0;
    model.addOutput(project, rung.id, node, index);
    return { id: node.id };
  }

  // { kind: "rung" | "logic" | "output", rung, node, id } for an id, or null.
  function where(project, id) {
    const found = model.findRung(project, id);
    if (found) return { kind: "rung", rung: found.rung, node: found.rung, id };
    const loc = model.findNode(project, id);
    if (!loc) return null;
    return { kind: loc.side === "output" ? "output" : "logic", rung: loc.rung, node: loc.node, id, loc };
  }

  // Deletes the selection; returns the next selection (the rung, or a neighbour rung).
  function remove(project, selection) {
    const at = selection && where(project, selection.id);
    if (!at) return null;
    if (at.kind === "rung") {
      const i = project.rungs.indexOf(at.rung);
      model.removeRung(project, at.id);
      const next = project.rungs[Math.min(i, project.rungs.length - 1)];
      return next ? { id: next.id } : null;
    }
    model.removeNode(project, at.id);
    return { id: at.rung.id };
  }

  // The enclosing series/parallel of a logic node, else its rung.
  function parent(project, selection) {
    const at = selection && where(project, selection.id);
    if (!at) return null;
    if (at.kind === "rung") return selection;
    if (at.kind === "logic" && at.loc.parent) return { id: at.loc.parent.id };
    return { id: at.rung.id };
  }

  // Moves the selected rung (or the rung of the selected element) up (-1) or down (+1).
  function moveRung(project, selection, step) {
    const at = selection && where(project, selection.id);
    if (!at) return false;
    const i = project.rungs.indexOf(at.rung);
    const to = i + step;
    if (to < 0 || to >= project.rungs.length) return false;
    model.moveRung(project, at.rung.id, to);
    return true;
  }

  return { LOGIC, create, insert, where, remove, parent, moveRung, instanceName };
});
