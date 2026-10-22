// Ladder element and block definitions (format v1, see FORMAT-v1.md).
// Block interfaces come from STEngine.stdlib.FB_DEFS and from the user POUs
// in the file, so a new engine block shows up here with no change.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../../engine-js/index"));
  } else {
    root.LD = root.LD || {};
    root.LD.catalog = factory(root.STEngine);
  }
})(typeof self !== "undefined" ? self : this, function (E) {
  const FORMAT = "st-ide-ladder";
  const VERSION = 1;
  const HIDDEN_PREFIX = "LD_";

  const SECTIONS = ["VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_GLOBAL"];
  const POU_KINDS = ["FUNCTION_BLOCK", "FUNCTION"];
  const CONTACT_KINDS = ["NO", "NC", "P", "N"];
  const COIL_KINDS = ["normal", "negated", "set", "reset"];
  const COMPARE_OPS = { GT: ">", GE: ">=", EQ: "=", NE: "<>", LT: "<", LE: "<=" };

  // Fields of every node kind besides the kind key itself, `id` and `comment`.
  // Field types: "string", "node", "nodes", "strings", "map" (string -> string).
  const LOGIC_KINDS = {
    series:   { value: "nodes", fields: {} },
    parallel: { value: "nodes", fields: {} },
    contact:  { value: "string", enum: CONTACT_KINDS, fields: { var: { type: "string", required: true } } },
    compare:  {
      value: "string", enum: Object.keys(COMPARE_OPS),
      fields: { left: { type: "string", required: true }, right: { type: "string", required: true } }
    },
    expr:     { value: "string", fields: {} },
    block:    {
      value: "string",
      fields: {
        instance: { type: "string", required: true },
        powerIn: { type: "string" }, powerOut: { type: "string" },
        pins: { type: "map" }, outs: { type: "map" }
      }
    }
  };

  const OUTPUT_KINDS = {
    coil:    { value: "string", enum: COIL_KINDS, fields: { var: { type: "string", required: true } } },
    move:    { value: "string", fields: { to: { type: "string", required: true } } },
    func:    {
      value: "string",
      fields: { args: { type: "strings", required: true }, out: { type: "string", required: true } }
    },
    execute: { value: "string", fields: {} }
  };

  // Engine blocks that work but are not offered in the palette.
  const PALETTE_HIDDEN = ["FB_MOCK_PERIPH_CHIPID"];

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const upper = name => String(name).toUpperCase();

  function keywordSet() {
    const k = E.KEYWORDS;
    return k instanceof Set ? k : new Set(k);
  }
  const KEYWORDS = keywordSet();

  // §8 identifier rule. Returns an error message or null.
  function checkName(name) {
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      return `"${name}" is not a valid ST name`;
    }
    if (KEYWORDS.has(upper(name))) return `"${name}" is a reserved word`;
    if (name.includes("__")) return `"${name}" must not contain "__"`;
    if (upper(name).startsWith(HIDDEN_PREFIX)) return `"${name}" must not start with "${HIDDEN_PREFIX}" (reserved for generated names)`;
    if (isElementaryType(name)) return `"${name}" is a type name`;
    return null;
  }

  function canonicalType(name) {
    return E.types.canonicalType(name);
  }

  function isElementaryType(name) {
    return E.types.isElementaryType(canonicalType(name));
  }

  // Elementary type names for pickers, in a readable order.
  function elementaryTypes() {
    const T = E.types;
    return ["BOOL"]
      .concat(["SINT", "INT", "DINT", "LINT", "USINT", "UINT", "UDINT", "ULINT"].filter(t => T.INT_TYPES.has(t)))
      .concat(["BYTE", "WORD", "DWORD", "LWORD"].filter(t => T.INT_TYPES.has(t)))
      .concat(["REAL", "LREAL", "TIME", "DATE", "TOD", "DT", "STRING", "WSTRING", "CHAR", "WCHAR"].filter(t => T.isElementaryType(t)));
  }

  function standardBlock(name) {
    const key = upper(name);
    return has(E.stdlib.FB_DEFS, key) ? E.stdlib.FB_DEFS[key] : null;
  }

  function isStandardFunction(name) {
    return E.functions.isStandardFunction(String(name));
  }

  // Interface of a user POU from its ST source, or { error } when it does not parse.
  // inputs/outputs: { name: TYPE } in declaration order (types upper-cased).
  function pouInterface(pou) {
    let unit;
    try {
      unit = E.parse(String(pou.source));
    } catch (error) {
      return { error: error.message, line: error.line };
    }
    const info = {
      pous: unit.pous.map(p => ({ kind: p.kind, name: p.name })),
      extra: unit.types.length + unit.configurations.length + unit.globals.length,
      inputs: {}, outputs: {}, params: [], returnType: null, kind: null, name: null
    };
    if (unit.pous.length !== 1) return info;
    const p = unit.pous[0];
    info.kind = p.kind;
    info.name = p.name;
    info.returnType = p.returnType && p.returnType.kind === "named" ? upper(p.returnType.name) : null;
    for (const block of p.varBlocks) {
      const group = block.section === "VAR_INPUT" ? "inputs" : block.section === "VAR_OUTPUT" ? "outputs" : null;
      if (!group) continue;
      for (const decl of block.decls) {
        const type = decl.typeRef && decl.typeRef.kind === "named" ? upper(decl.typeRef.name) : "?";
        for (const n of decl.names) {
          info[group][n] = canonicalType(type);
          if (group === "inputs") info.params.push({ name: n, type: canonicalType(type) });
        }
      }
    }
    return info;
  }

  // Map of UPPER name -> { pou, info } for the file's POUs.
  function pouTable(project) {
    const table = new Map();
    for (const pou of (project && project.pous) || []) {
      if (!pou || typeof pou.name !== "string") continue;
      if (!table.has(upper(pou.name))) table.set(upper(pou.name), { pou, info: pouInterface(pou) });
    }
    return table;
  }

  // Interface { inputs, outputs, user } of a standard block or user FUNCTION_BLOCK, or null.
  function blockDef(name, pous) {
    const std = standardBlock(name);
    if (std) return { name: upper(name), inputs: std.inputs, outputs: std.outputs, user: false };
    const entry = pous && pous.get(upper(name));
    if (entry && entry.pou.kind === "FUNCTION_BLOCK" && !entry.info.error) {
      return { name: entry.pou.name, inputs: entry.info.inputs, outputs: entry.info.outputs, user: true };
    }
    return null;
  }

  // Pin name lookup is case-insensitive like ST; returns the declared spelling or null.
  function findPin(group, name) {
    for (const key of Object.keys(group)) if (upper(key) === upper(name)) return key;
    return null;
  }

  function firstBool(group) {
    for (const key of Object.keys(group)) if (group[key] === "BOOL") return key;
    return null;
  }

  const defaultPowerIn = def => firstBool(def.inputs);
  const defaultPowerOut = def => firstBool(def.outputs);

  // Blocks that can sit on a rung (need a BOOL input and a BOOL output).
  function paletteBlocks(project) {
    const list = [];
    for (const name of Object.keys(E.stdlib.FB_DEFS)) {
      if (PALETTE_HIDDEN.includes(name)) continue;
      const def = blockDef(name);
      if (defaultPowerIn(def) && defaultPowerOut(def)) list.push(def);
    }
    const pous = pouTable(project);
    for (const entry of pous.values()) {
      const def = blockDef(entry.pou.name, pous);
      if (def && defaultPowerIn(def) && defaultPowerOut(def)) list.push(def);
    }
    return list;
  }

  return {
    FORMAT, VERSION, HIDDEN_PREFIX, SECTIONS, POU_KINDS, CONTACT_KINDS, COIL_KINDS, COMPARE_OPS,
    LOGIC_KINDS, OUTPUT_KINDS, PALETTE_HIDDEN, KEYWORDS,
    has, upper, checkName, canonicalType, isElementaryType, elementaryTypes, standardBlock, isStandardFunction,
    pouInterface, pouTable, blockDef, findPin, defaultPowerIn, defaultPowerOut, paletteBlocks
  };
});
