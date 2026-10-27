// Create and edit a ladder project in memory (format v2). Every function
// changes the project in place and keeps rungs as normalized series/parallel
// trees. Nothing here checks meaning; run ld-validate.js on the result.
// The editor (Phase 3) calls these and snapshots the project for undo.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"));
  } else {
    root.LD = root.LD || {};
    root.LD.model = factory(root.LD.catalog);
  }
})(typeof self !== "undefined" ? self : this, function (catalog) {
  const { has, upper } = catalog;

  const reserved = new WeakMap();   // project -> ids handed out but not yet inserted

  function createProject(program) {
    return {
      format: catalog.FORMAT,
      version: catalog.VERSION,
      program: program || "Main",
      pous: [],
      variables: [],
      rungs: []
    };
  }

  const clone = project => JSON.parse(JSON.stringify(project));

  // ------------------------------------------------------------- scopes
  //
  // A scope is the PROGRAM ({ kind: "program" }) or one LD FUNCTION
  // ({ kind: "function", id }). scopeView() returns an object shaped like a
  // project whose `variables` and `rungs` are the scope's own arrays, so every
  // function in this file (and ld-edit, the editor and the panels) works on a
  // FUNCTION body unchanged. Ids stay unique in the whole file through `$root`.
  function scopeView(project, scope) {
    if (!scope || scope.kind !== "function") return project;
    const index = (project.pous || []).findIndex(p => p.id === scope.id);
    const pou = project.pous[index];
    if (!pou || !catalog.isLadderPou(pou)) return project;
    return {
      $root: project, $pou: pou, $index: index,
      format: project.format, version: project.version, program: pou.name,
      pous: project.pous, variables: pou.variables, rungs: pou.rungs
    };
  }

  // ------------------------------------------------------------------ ids

  function eachNode(node, fn) {
    if (!node) return;
    fn(node);
    for (const child of node.series || node.parallel || []) eachNode(child, fn);
  }

  // Ids are unique in the whole file: the program and every LD FUNCTION body.
  function allIds(view) {
    const project = view.$root || view;
    const ids = new Set();
    const rungsOf = [project.rungs];
    for (const pou of project.pous || []) {
      ids.add(pou.id);
      if (Array.isArray(pou.rungs)) rungsOf.push(pou.rungs);
    }
    for (const rungs of rungsOf) {
      for (const rung of rungs) {
        ids.add(rung.id);
        eachNode(rung.logic, n => ids.add(n.id));
        for (const out of rung.outputs) ids.add(out.id);
      }
    }
    return ids;
  }

  // Next free id with this prefix: "r" rungs, "n" logic nodes, "o" outputs, "p" POUs.
  function newId(view, prefix) {
    const project = view.$root || view;
    if (!reserved.has(project)) reserved.set(project, new Set());
    const taken = reserved.get(project);
    const used = allIds(project);
    let max = 0;
    for (const id of [...used, ...taken]) {
      const m = new RegExp(`^${prefix}(\\d+)$`).exec(id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    const id = `${prefix}${max + 1}`;
    taken.add(id);
    return id;
  }

  // -------------------------------------------------------- node factories

  const contact = (project, kind, name) => ({ id: newId(project, "n"), contact: kind || "NO", var: name });
  const compare = (project, op, left, right) => ({ id: newId(project, "n"), compare: op, left, right });
  const expr = (project, text) => ({ id: newId(project, "n"), expr: text });
  const series = (project, items) => ({ id: newId(project, "n"), series: items });
  const parallel = (project, items) => ({ id: newId(project, "n"), parallel: items });

  // opts: { powerIn, powerOut, pins, outs }; empty maps are left out.
  function block(project, name, instance, opts) {
    const node = { id: newId(project, "n"), block: name, instance };
    for (const key of ["powerIn", "powerOut"]) if (opts && opts[key]) node[key] = opts[key];
    for (const key of ["pins", "outs"]) if (opts && opts[key] && Object.keys(opts[key]).length) node[key] = Object.assign({}, opts[key]);
    return node;
  }

  // Function box (FORMAT-v2 §4.2): args is { formal name: operand }.
  function call(project, name, args, out) {
    const node = { id: newId(project, "n"), call: name, args: Object.assign({}, args) };
    if (out) node.out = out;
    return node;
  }

  const coil = (project, kind, name) => ({ id: newId(project, "o"), coil: kind || "normal", var: name });
  const move = (project, source, to) => ({ id: newId(project, "o"), move: source, to });
  const func = (project, name, args, out) => ({ id: newId(project, "o"), func: name, args: args.slice(), out });
  const execute = (project, text) => ({ id: newId(project, "o"), execute: text });

  // ------------------------------------------------------------ variables

  function findVariable(project, name) {
    return project.variables.find(v => upper(v.name) === upper(name)) || null;
  }

  // v: { name, type, section?, address?, init?, comment? }
  function addVariable(project, v) {
    if (findVariable(project, v.name)) throw new Error(`Variable "${v.name}" already exists`);
    const entry = { name: v.name, type: v.type, section: v.section || "VAR" };
    for (const key of ["address", "init", "comment"]) if (v[key] !== undefined && v[key] !== "") entry[key] = v[key];
    project.variables.push(entry);
    return entry;
  }

  // changes: fields to set; a field set to undefined or "" is removed (optional ones only).
  function updateVariable(project, name, changes) {
    const v = findVariable(project, name);
    if (!v) throw new Error(`No variable "${name}"`);
    if (has(changes, "name") && upper(changes.name) !== upper(name)) renameVariable(project, name, changes.name);
    for (const key of Object.keys(changes)) {
      if (key === "name") continue;
      if ((changes[key] === undefined || changes[key] === "") && ["address", "init", "comment"].includes(key)) delete v[key];
      else v[key] = changes[key];
    }
    return v;
  }

  function removeVariable(project, name) {
    const i = project.variables.findIndex(v => upper(v.name) === upper(name));
    if (i === -1) throw new Error(`No variable "${name}"`);
    return project.variables.splice(i, 1)[0];
  }

  // Renames the variable and every structured reference to it. Text inside
  // expr / execute boxes and POU sources is not touched; the returned list
  // holds the ids of boxes that still mention the old name.
  function renameVariable(project, oldName, newName) {
    const v = findVariable(project, oldName);
    if (!v) throw new Error(`No variable "${oldName}"`);
    if (findVariable(project, newName) && upper(newName) !== upper(oldName)) {
      throw new Error(`Variable "${newName}" already exists`);
    }
    v.name = newName;
    return renameRefs(project, oldName, newName);
  }

  // Points every operand and target in a scope's rungs that names oldName at
  // newName. Returns the ids of expr / execute boxes whose text still uses it.
  function renameRefs(project, oldName, newName) {
    const same = s => typeof s === "string" && upper(s.trim()) === upper(oldName);
    // `oldName.pin` (an output of instance oldName, FORMAT-v2 §4.1) follows the instance.
    const member = new RegExp(`^\\s*${oldName}\\s*\\.\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*$`, "i");
    // In `STK[PTR]` both the array and its subscripts follow (FORMAT-v2 §4.1).
    const words = new RegExp(`(^|[^A-Za-z0-9_])${oldName}(?![A-Za-z0-9_])`, "gi");
    const rename = s => (same(s) ? newName
      : typeof s !== "string" ? s
      : member.test(s) ? s.replace(member, `${newName}.$1`)
      : /^\s*[A-Za-z_][A-Za-z0-9_]*\s*\[[^\]]*\]\s*$/.test(s) ? s.replace(words, `$1${newName}`) : s);
    const fix = (obj, key) => { if (has(obj, key)) obj[key] = rename(obj[key]); };
    const fixMap = map => { if (map) for (const k of Object.keys(map)) fix(map, k); };
    const word = new RegExp(`(^|[^A-Za-z0-9_])${oldName}(?![A-Za-z0-9_])`, "i");
    const mentions = [];
    for (const rung of project.rungs) {
      eachNode(rung.logic, n => {
        for (const key of ["var", "left", "right", "instance", "out"]) fix(n, key);
        fixMap(n.pins);
        fixMap(n.args);
        fixMap(n.outs);
        if (has(n, "expr") && word.test(n.expr)) mentions.push(n.id);
      });
      for (const out of rung.outputs) {
        for (const key of ["var", "move", "to", "out"]) fix(out, key);
        if (out.args) out.args = out.args.map(rename);
        if (has(out, "execute") && word.test(out.execute)) mentions.push(out.id);
      }
    }
    return mentions;
  }

  // ---------------------------------------------------------------- rungs

  function findRung(project, id) {
    const index = project.rungs.findIndex(r => r.id === id);
    return index === -1 ? null : { rung: project.rungs[index], index };
  }

  // opts: { comment, logic, outputs, index }. A rung needs at least one output to be valid.
  function addRung(project, opts) {
    const o = opts || {};
    const rung = { id: newId(project, "r") };
    if (o.comment) rung.comment = o.comment;
    rung.logic = o.logic || null;
    rung.outputs = o.outputs ? o.outputs.slice() : [];
    const index = o.index === undefined ? project.rungs.length : Math.max(0, Math.min(o.index, project.rungs.length));
    project.rungs.splice(index, 0, rung);
    return rung;
  }

  function removeRung(project, id) {
    const found = findRung(project, id);
    if (!found) throw new Error(`No rung "${id}"`);
    return project.rungs.splice(found.index, 1)[0];
  }

  function moveRung(project, id, toIndex) {
    const rung = removeRung(project, id);
    project.rungs.splice(Math.max(0, Math.min(toIndex, project.rungs.length)), 0, rung);
    return rung;
  }

  // ---------------------------------------------------------------- nodes

  // Where a node sits: { node, rung, side: "logic" | "output", parent, list, index }.
  // parent is the series/parallel node holding it (null at the top of a rung).
  function findNode(project, id) {
    for (const rung of project.rungs) {
      const oi = rung.outputs.findIndex(o => o.id === id);
      if (oi !== -1) return { node: rung.outputs[oi], rung, side: "output", parent: null, list: rung.outputs, index: oi };
      const hit = findIn(rung.logic, null);
      if (hit) return Object.assign(hit, { rung, side: "logic" });
    }
    return null;

    function findIn(node, parent) {
      if (!node) return null;
      if (node.id === id) {
        const list = parent ? parent.series || parent.parallel : null;
        return { node, parent, list, index: list ? list.indexOf(node) : -1 };
      }
      for (const child of node.series || node.parallel || []) {
        const hit = findIn(child, node);
        if (hit) return hit;
      }
      return null;
    }
  }

  function replaceAt(loc, node) {
    if (loc.list) loc.list[loc.index] = node;
    else loc.rung.logic = node;
  }

  // Flattens series-in-series and parallel-in-parallel and removes 1-item groups.
  function normalize(node) {
    if (!node) return node;
    const key = has(node, "series") ? "series" : has(node, "parallel") ? "parallel" : null;
    if (!key) return node;
    const items = [];
    for (const child of node[key].map(normalize)) {
      if (has(child, key)) items.push(...child[key]);
      else items.push(child);
    }
    if (items.length === 1) return items[0];
    node[key] = items;
    return node;
  }

  function normalizeRung(rung) {
    rung.logic = normalize(rung.logic);
  }

  function logicLoc(project, targetId) {
    const loc = findNode(project, targetId);
    if (!loc || loc.side !== "logic") throw new Error(`No logic node "${targetId}"`);
    return loc;
  }

  // Puts `node` in series before or after the target (where: "before" | "after").
  function insertSeries(project, targetId, node, where) {
    const loc = logicLoc(project, targetId);
    const after = where !== "before";
    if (loc.parent && has(loc.parent, "series")) {
      loc.list.splice(loc.index + (after ? 1 : 0), 0, node);
    } else {
      replaceAt(loc, series(project, after ? [loc.node, node] : [node, loc.node]));
    }
    normalizeRung(loc.rung);
    return node;
  }

  // Puts `node` in a branch parallel to the target (below it).
  function insertParallel(project, targetId, node) {
    const loc = logicLoc(project, targetId);
    if (loc.parent && has(loc.parent, "parallel")) loc.list.splice(loc.index + 1, 0, node);
    else replaceAt(loc, parallel(project, [loc.node, node]));
    normalizeRung(loc.rung);
    return node;
  }

  // Adds `node` at the left (where "start") or right end of a rung's logic.
  function appendLogic(project, rungId, node, where) {
    const found = findRung(project, rungId);
    if (!found) throw new Error(`No rung "${rungId}"`);
    const rung = found.rung;
    if (!rung.logic) rung.logic = node;
    else rung.logic = series(project, where === "start" ? [node, rung.logic] : [rung.logic, node]);
    normalizeRung(rung);
    return node;
  }

  function addOutput(project, rungId, out, index) {
    const found = findRung(project, rungId);
    if (!found) throw new Error(`No rung "${rungId}"`);
    const list = found.rung.outputs;
    list.splice(index === undefined ? list.length : Math.max(0, Math.min(index, list.length)), 0, out);
    return out;
  }

  // Removes a logic node or an output. An empty rung logic becomes null (always powered).
  function removeNode(project, id) {
    const loc = findNode(project, id);
    if (!loc) throw new Error(`No node "${id}"`);
    if (loc.side === "output" || loc.list) loc.list.splice(loc.index, 1);
    else loc.rung.logic = null;
    if (loc.side === "logic") normalizeRung(loc.rung);
    return loc.node;
  }

  // Sets fields of a node; a field set to undefined is removed. The kind key
  // may change value (e.g. contact "NO" -> "NC") but not be replaced.
  function updateNode(project, id, changes) {
    const loc = findNode(project, id);
    if (!loc) throw new Error(`No node "${id}"`);
    if (has(changes, "id")) throw new Error("A node id cannot change");
    for (const key of Object.keys(changes)) {
      if (changes[key] === undefined) delete loc.node[key];
      else loc.node[key] = changes[key];
    }
    return loc.node;
  }

  // The rung and node a validation path points into, e.g.
  // "rungs[2].logic.series[1].var" -> { rungId: "r3", id: "n7", path: "rungs[2].logic.series[1]" }.
  // id is the deepest node or output on the path (the rung's id for rung-level paths);
  // null when the path is not inside a rung.
  function locatePath(project, path) {
    const m = /^rungs\[(\d+)\]/.exec(path || "");
    if (!m) return null;
    const rung = project.rungs[Number(m[1])];
    if (!rung) return null;
    let at = { id: rung.id, path: m[0] };
    let obj = rung;
    const re = /\.(\w+)|\[(\d+)\]/g;
    re.lastIndex = m[0].length;
    let walked = m[0];
    for (let s = re.exec(path); s && obj && typeof obj === "object"; s = re.exec(path)) {
      obj = s[1] !== undefined ? obj[s[1]] : obj[Number(s[2])];
      walked += s[0];
      if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj.id === "string") at = { id: obj.id, path: walked };
    }
    return Object.assign({ rungId: rung.id }, at);
  }

  // ------------------------------------------------------------------ POUs

  function addPou(project, pou) {
    const entry = { id: newId(project, "p"), name: pou.name, kind: pou.kind, source: pou.source };
    if (pou.comment) entry.comment = pou.comment;
    project.pous = project.pous || [];
    project.pous.push(entry);
    return entry;
  }

  function removePou(project, id) {
    const i = (project.pous || []).findIndex(p => p.id === id);
    if (i === -1) throw new Error(`No POU "${id}"`);
    return project.pous.splice(i, 1)[0];
  }

  const FUNCTION_TEMPLATE = name => `FUNCTION ${name} : INT\nVAR_INPUT\n  X : INT;\nEND_VAR\n${name} := X;\nEND_FUNCTION`;

  // A new FUNCTION at the end of `pous`: drawn in ladder ("LD", one INT input
  // and no rungs yet) or written in ST (a small template).
  function addFunction(project, name, language) {
    const pou = language === "LD"
      ? { id: newId(project, "f"), name, kind: "FUNCTION", language: "LD", returnType: "INT",
        variables: [{ name: "X", type: "INT", section: "VAR_INPUT" }], rungs: [] }
      : { id: newId(project, "p"), name, kind: "FUNCTION", source: FUNCTION_TEMPLATE(name) };
    project.pous = project.pous || [];
    project.pous.push(pou);
    return pou;
  }

  // The program and the LD FUNCTION bodies, each as { variables, rungs }.
  const ladderScopes = project => [project].concat((project.pous || []).filter(catalog.isLadderPou));

  // Renames a POU and everything that refers to it: the header of its ST
  // source, variables of that type, blocks, function boxes and func outputs in
  // the program and in every LD body. ST text that calls it is not changed;
  // the ids of those POUs are returned so the caller can say so.
  function renamePou(project, id, name) {
    const target = (project.pous || []).find(p => p.id === id);
    if (!target) throw new Error(`No POU "${id}"`);
    const old = target.name;
    target.name = name;
    if (typeof target.source === "string") {
      target.source = target.source.replace(new RegExp(`^(\\s*(?:FUNCTION_BLOCK|FUNCTION)\\s+)${old}\\b`, "i"), `$1${name}`);
    }
    const same = s => typeof s === "string" && upper(s) === upper(old);
    for (const scope of ladderScopes(project)) {
      for (const v of scope.variables) if (same(v.type)) v.type = name;
      for (const rung of scope.rungs) {
        eachNode(rung.logic, node => {
          if (same(node.block)) node.block = name;
          if (same(node.call)) node.call = name;
        });
        for (const out of rung.outputs) if (same(out.func)) out.func = name;
      }
    }
    // Inside its own ladder body the name is the result variable.
    if (catalog.isLadderPou(target)) renameRefs(target, old, name);
    const word = new RegExp(`(^|[^A-Za-z0-9_])${old}(?![A-Za-z0-9_])`, "i");
    return (project.pous || []).filter(p => p !== target && typeof p.source === "string" && word.test(p.source)).map(p => p.id);
  }

  // Where a POU is used: "program", or the names of the POUs that use it.
  function pouUsers(project, id) {
    const target = (project.pous || []).find(p => p.id === id);
    if (!target) return [];
    const same = s => typeof s === "string" && upper(s) === upper(target.name);
    const word = new RegExp(`(^|[^A-Za-z0-9_])${target.name}(?![A-Za-z0-9_])`, "i");
    const users = [];
    for (const scope of ladderScopes(project)) {
      if (scope === target) continue;
      let used = scope.variables.some(v => same(v.type));
      for (const rung of scope.rungs) {
        eachNode(rung.logic, node => { if (same(node.block) || same(node.call)) used = true; });
        for (const out of rung.outputs) if (same(out.func)) used = true;
        if (rung.logic) eachNode(rung.logic, node => { if (typeof node.expr === "string" && word.test(node.expr)) used = true; });
        for (const out of rung.outputs) if (typeof out.execute === "string" && word.test(out.execute)) used = true;
      }
      if (used) users.push(scope === project ? "program" : scope.name);
    }
    for (const p of project.pous || []) {
      if (p !== target && typeof p.source === "string" && word.test(p.source.replace(/^\s*\w+\s+\w+/, ""))) users.push(p.name);
    }
    return users;
  }

  // Moves a POU one place up (-1) or down (+1); order matters (§2).
  function movePou(project, id, step) {
    const i = (project.pous || []).findIndex(p => p.id === id);
    const j = i + step;
    if (i === -1 || j < 0 || j >= project.pous.length) return false;
    const [pou] = project.pous.splice(i, 1);
    project.pous.splice(j, 0, pou);
    return true;
  }

  // ------------------------------------------------------------ save text

  // The file text: fixed key order, 2-space indent, empty `pous` left out.
  function toJSON(project) {
    const ordered = {
      format: project.format, version: project.version, program: project.program
    };
    if (project.comment) ordered.comment = project.comment;
    if (project.pous && project.pous.length) ordered.pous = project.pous;
    ordered.variables = project.variables;
    ordered.rungs = project.rungs;
    if (project.meta) ordered.meta = project.meta;
    return JSON.stringify(ordered, null, 2) + "\n";
  }

  return {
    createProject, clone, allIds, newId, eachNode,
    contact, compare, expr, block, call, series, parallel, coil, move, func, execute,
    findVariable, addVariable, updateVariable, removeVariable, renameVariable,
    findRung, addRung, removeRung, moveRung,
    findNode, normalize, insertSeries, insertParallel, appendLogic, addOutput, removeNode, updateNode,
    locatePath, addPou, removePou, toJSON,
    scopeView, addFunction, renamePou, pouUsers, movePou
  };
});
