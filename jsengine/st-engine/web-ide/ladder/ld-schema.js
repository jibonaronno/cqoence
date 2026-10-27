// Shape check of a parsed ladder file (FORMAT-v2.md §7 stages 2 and 3):
// format/version, field types, required keys, one kind key per node,
// unknown keys, enum values and list lengths. Meaning is ld-validate.js.
// Version 1 files are read too: checkShape() rejects v2 features in them and
// upgrade() turns them into version 2 (FORMAT-v2.md §11).
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"));
  } else {
    root.LD = root.LD || {};
    root.LD.schema = factory(root.LD.catalog);
  }
})(typeof self !== "undefined" ? self : this, function (catalog) {
  const { has } = catalog;

  const TOP = {
    format: { type: "string", required: true },
    version: { type: "integer", required: true },
    program: { type: "string", required: true },
    comment: { type: "string" },
    pous: { type: "array" },
    variables: { type: "array", required: true },
    rungs: { type: "array", required: true },
    meta: { type: "object" }
  };
  // A POU is ST text (`source`) or, in v2, a ladder body (FORMAT-v2 §2).
  const POU = {
    id: { type: "string", required: true },
    name: { type: "string", required: true },
    kind: { type: "string", required: true, enum: catalog.POU_KINDS },
    language: { type: "string", enum: catalog.LANGUAGES },
    source: { type: "string" },
    returnType: { type: "string" },
    variables: { type: "array" },
    rungs: { type: "array" },
    comment: { type: "string" }
  };
  const ST_ONLY = ["source"];
  const LD_ONLY = ["returnType", "variables", "rungs"];
  const VARIABLE = {
    name: { type: "string", required: true },
    type: { type: "string", required: true },
    section: { type: "string", required: true, enum: catalog.SECTIONS },
    address: { type: "string" },
    init: { type: "string" },
    comment: { type: "string" }
  };
  const RUNG = {
    id: { type: "string", required: true },
    comment: { type: "string" },
    logic: { type: "node", required: true },
    outputs: { type: "outputs", required: true }
  };

  const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const quoteList = list => list.map(k => `"${k}"`).join(", ");

  function typeOf(v) {
    if (v === null) return "null";
    if (Array.isArray(v)) return "array";
    return typeof v;
  }

  // Stage 2. Returns an error message or null.
  function checkHeader(doc) {
    if (!isObject(doc)) return "Not a ladder file (top level is not an object)";
    if (!has(doc, "format")) return 'Not a ladder file (missing "format")';
    if (doc.format !== catalog.FORMAT) return `Not a ladder file (format is ${JSON.stringify(doc.format)})`;
    if (!has(doc, "version")) return 'Not a ladder file (missing "version")';
    if (!Number.isInteger(doc.version)) return `Invalid version ${JSON.stringify(doc.version)}`;
    if (!catalog.READ_VERSIONS.includes(doc.version)) return `Unsupported version ${doc.version}`;
    return null;
  }

  // Stage 3. Returns [{ path, message }]; empty means the shape is right.
  function checkShape(doc) {
    const errors = [];
    const add = (path, message) => errors.push({ path, message });

    function checkValue(path, value, spec) {
      switch (spec.type) {
        case "string":
          if (typeof value !== "string") return add(path, `must be a string, got ${typeOf(value)}`);
          if (spec.enum && !spec.enum.includes(value)) add(path, `must be one of ${quoteList(spec.enum)}, got "${value}"`);
          return;
        case "integer":
          if (!Number.isInteger(value)) add(path, `must be an integer, got ${typeOf(value)}`);
          return;
        case "object":
          if (!isObject(value)) add(path, `must be an object, got ${typeOf(value)}`);
          return;
        case "array":
          if (!Array.isArray(value)) add(path, `must be an array, got ${typeOf(value)}`);
          return;
        case "strings":
          if (!Array.isArray(value)) return add(path, `must be an array, got ${typeOf(value)}`);
          value.forEach((v, i) => { if (typeof v !== "string") add(`${path}[${i}]`, `must be a string, got ${typeOf(v)}`); });
          return;
        case "map":
          if (!isObject(value)) return add(path, `must be an object, got ${typeOf(value)}`);
          for (const k of Object.keys(value)) {
            if (typeof value[k] !== "string") add(`${path}.${k}`, `must be a string, got ${typeOf(value[k])}`);
          }
          return;
        case "node":
          if (value !== null) checkNode(path, value, catalog.LOGIC_KINDS, catalog.OUTPUT_KINDS, "logic");
          return;
        case "nodes":
          if (!Array.isArray(value)) return add(path, `must be an array, got ${typeOf(value)}`);
          if (value.length < 2) add(path, `needs at least 2 items, got ${value.length}`);
          value.forEach((v, i) => checkNode(`${path}[${i}]`, v, catalog.LOGIC_KINDS, catalog.OUTPUT_KINDS, "logic"));
          return;
        case "outputs":
          if (!Array.isArray(value)) return add(path, `must be an array, got ${typeOf(value)}`);
          if (value.length < 1) add(path, "needs at least 1 output");
          value.forEach((v, i) => checkNode(`${path}[${i}]`, v, catalog.OUTPUT_KINDS, catalog.LOGIC_KINDS, "output"));
          return;
        default:
          throw new Error(`ld-schema: unknown field type ${spec.type}`);
      }
    }

    function checkFields(path, obj, fields, skip) {
      for (const key of Object.keys(fields)) {
        if (!has(obj, key)) {
          if (fields[key].required) add(path, `missing "${key}"`);
          continue;
        }
        checkValue(`${path}.${key}`, obj[key], fields[key]);
      }
      for (const key of Object.keys(obj)) {
        if (!has(fields, key) && !(skip && skip.includes(key))) add(`${path}.${key}`, `unknown key "${key}"`);
      }
    }

    function checkObject(path, value, fields) {
      if (!isObject(value)) return add(path, `must be an object, got ${typeOf(value)}`);
      checkFields(path, value, fields);
    }

    function checkPou(path, pou) {
      if (!isObject(pou)) return add(path, `must be an object, got ${typeOf(pou)}`);
      checkFields(path, pou, POU);
      const ladder = pou.language === "LD";
      for (const key of ladder ? ST_ONLY : LD_ONLY) {
        if (has(pou, key)) add(`${path}.${key}`, `not allowed in ${ladder ? "an LD" : "an ST"} POU`);
      }
      for (const key of ladder ? ["variables", "rungs"] : ["source"]) {
        if (!has(pou, key)) add(path, `missing "${key}"`);
      }
      if (!ladder) return;
      if (Array.isArray(pou.variables)) pou.variables.forEach((v, i) => checkObject(`${path}.variables[${i}]`, v, VARIABLE));
      if (Array.isArray(pou.rungs)) pou.rungs.forEach((r, i) => checkObject(`${path}.rungs[${i}]`, r, RUNG));
    }

    // kinds: the allowed node kinds here; other: kinds that belong on the other side.
    function checkNode(path, node, kinds, other, side) {
      if (!isObject(node)) return add(path, `must be an object, got ${typeOf(node)}`);
      const found = Object.keys(node).filter(k => has(kinds, k));
      const wrongSide = Object.keys(node).filter(k => has(other, k));
      if (found.length === 0) {
        if (wrongSide.length > 0) return add(path, `"${wrongSide[0]}" is not allowed in ${side === "logic" ? "rung logic" : "rung outputs"}`);
        const unknown = Object.keys(node).filter(k => k !== "id" && k !== "comment");
        if (unknown.length > 0) return add(path, `unknown node kind "${unknown[0]}"`);
        return add(path, `node has no kind (expected one of ${quoteList(Object.keys(kinds))})`);
      }
      if (found.length > 1) return add(path, `node has more than one kind: ${quoteList(found)}`);
      const kind = found[0];
      const def = kinds[kind];
      checkValue(`${path}.${kind}`, node[kind], { type: def.value, enum: def.enum });
      const fields = Object.assign({ id: { type: "string", required: true }, comment: { type: "string" } }, def.fields);
      checkFields(path, node, fields, [kind]);
    }

    const header = checkHeader(doc);
    if (header) return [{ path: "", message: header }];

    checkFields("", doc, TOP);
    if (Array.isArray(doc.pous)) doc.pous.forEach((p, i) => checkPou(`pous[${i}]`, p));
    if (Array.isArray(doc.variables)) doc.variables.forEach((v, i) => checkObject(`variables[${i}]`, v, VARIABLE));
    if (Array.isArray(doc.rungs)) doc.rungs.forEach((r, i) => checkObject(`rungs[${i}]`, r, RUNG));

    if (doc.version === 1 && Array.isArray(doc.rungs)) {
      doc.rungs.forEach((r, i) => {
        if (!isObject(r)) return;
        if (isObject(r.logic)) checkV1Logic(`rungs[${i}].logic`, r.logic);
        if (Array.isArray(r.outputs)) r.outputs.forEach((o, j) => { if (isObject(o)) checkV1Wires(`rungs[${i}].outputs[${j}]`, o); });
      });
    }
    if (doc.version === 1 && Array.isArray(doc.variables)) {
      doc.variables.forEach((v, i) => {
        if (isObject(v) && typeof v.type === "string" && /^\s*ARRAY\b/i.test(v.type)) add(`variables[${i}].type`, 'ARRAY types need "version": 2');
      });
    }
    if (doc.version === 1 && Array.isArray(doc.pous)) {
      doc.pous.forEach((p, i) => { if (isObject(p) && has(p, "language")) add(`pous[${i}].language`, '"language" needs "version": 2'); });
    }

    // `@box` operands and `instance.output` reads (FORMAT-v2 §4.1) in a version 1 file.
    function checkV1Wires(path, node) {
      const values = [];
      for (const key of ["left", "right", "move"]) if (typeof node[key] === "string") values.push(node[key]);
      if (has(node, "contact") && typeof node.var === "string") values.push(node.var);
      for (const key of ["pins", "args"]) {
        const v = node[key];
        if (Array.isArray(v)) values.push(...v.filter(x => typeof x === "string"));
        else if (isObject(v)) values.push(...Object.keys(v).map(k => v[k]).filter(x => typeof x === "string"));
      }
      if (values.some(x => x.trim().startsWith("@"))) add(path, '"@" box wires need "version": 2');
      if (values.some(x => catalog.splitMember(x))) add(path, '"instance.output" reads need "version": 2');
      for (const key of ["var", "to", "out"]) if (typeof node[key] === "string") values.push(node[key]);
      if (values.some(x => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*\[/.test(x))) add(path, 'array elements need "version": 2');
    }

    // Features added in version 2 are an error in a file that says version 1.
    function checkV1Logic(path, node) {
      const list = Array.isArray(node.series) ? node.series : Array.isArray(node.parallel) ? node.parallel : null;
      if (list) {
        const key = has(node, "series") ? "series" : "parallel";
        list.forEach((child, i) => { if (isObject(child)) checkV1Logic(`${path}.${key}[${i}]`, child); });
      } else if (has(node, "call")) {
        add(path, '"call" boxes need "version": 2');
      } else {
        checkV1Wires(path, node);
      }
      if (has(node, "block")) {
        if (typeof node.powerIn === "string" && node.powerIn.toUpperCase() === catalog.EN) add(`${path}.powerIn`, 'EN as power input needs "version": 2');
        if (typeof node.powerOut === "string" && node.powerOut.toUpperCase() === catalog.ENO) add(`${path}.powerOut`, 'ENO as power output needs "version": 2');
      }
    }

    for (const e of errors) e.path = e.path.replace(/^\./, "");
    return errors;
  }

  // A checked file as the current version. Version 1 -> 2 only changes the
  // number: every v1 file means the same in v2. Returns a new object.
  function upgrade(doc) {
    return doc.version === catalog.VERSION ? doc : Object.assign({}, doc, { version: catalog.VERSION });
  }

  return { checkHeader, checkShape, upgrade };
});
