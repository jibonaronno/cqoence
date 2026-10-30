// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Ladder element and block definitions (format v2, see FORMAT-v2.md).
// Block interfaces come from STEngine.stdlib.FB_DEFS and from the user POUs
// in the file, so a new engine block shows up here with no change.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    const E = require("../../engine-js/index");
    // The SDK's blocks (FB_RGB_LED, FB_UART_PORT ...), as cq-sdk.js registers
    // them in the browser, so the Node tools and tests see what the IDE sees.
    require("../../../../sdk/js/fb/index").install(E.stdlib, { cq: null, log: () => {}, periph: null });
    module.exports = factory(E);
  } else {
    root.LD = root.LD || {};
    root.LD.catalog = factory(root.STEngine);
  }
})(typeof self !== "undefined" ? self : this, function (E) {
  const FORMAT = "st-ide-ladder";
  const VERSION = 2;                 // written by this editor
  const READ_VERSIONS = [1, 2];      // accepted on load; ld-schema.upgrade() turns 1 into 2
  const HIDDEN_PREFIX = "LD_";
  // IEC 61131-3 execution control pins (2.5.1.2, 2.5.2.1a). Every block and
  // function has them; on a rung they carry the power (FORMAT-v2 §4.2).
  const EN = "EN";
  const ENO = "ENO";

  const SECTIONS = ["VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_GLOBAL"];
  const FUNCTION_SECTIONS = ["VAR_INPUT", "VAR_OUTPUT", "VAR"];   // variables of an LD FUNCTION
  const POU_KINDS = ["FUNCTION_BLOCK", "FUNCTION"];
  const LANGUAGES = ["ST", "LD"];                                 // pous[].language (v2)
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
    },
    call:     {
      value: "string",
      fields: { args: { type: "map", required: true }, out: { type: "string" }, outs: { type: "map" } }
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

  // The palette's standard function picker, by IEC 61131-3 Ed.2 table. Every
  // function of the engine is in one group (test/ld-functions.test.js checks
  // it); of the type conversions only the common ones are listed here, the
  // function box suggests all of them (functionSuggestions).
  const STANDARD_FUNCTION_GROUPS = [
    ["Arithmetic", ["ADD", "SUB", "MUL", "DIV", "MOD", "EXPT", "MOVE"]],
    ["Numeric", ["ABS", "SQRT", "LN", "LOG", "EXP", "SIN", "COS", "TAN", "ASIN", "ACOS", "ATAN"]],
    ["Comparison", ["GT", "GE", "EQ", "LE", "LT", "NE"]],
    ["Selection", ["SEL", "MAX", "MIN", "LIMIT", "MUX"]],
    ["Bitwise", ["AND", "OR", "XOR", "NOT"]],
    ["Bit shift", ["SHL", "SHR", "ROL", "ROR"]],
    ["Time", ["ADD_TIME", "SUB_TIME", "MUL_TIME", "DIV_TIME", "ADD_TOD_TIME", "ADD_DT_TIME", "SUB_TOD_TIME",
      "SUB_DT_TIME", "SUB_DATE_DATE", "SUB_TOD_TOD", "SUB_DT_DT", "CONCAT_DATE_TOD", "DT_TO_TOD", "DT_TO_DATE"]],
    ["Conversion", ["TRUNC", "BCD_TO_INT", "INT_TO_BCD", "INT_TO_REAL", "REAL_TO_INT", "INT_TO_DINT", "DINT_TO_INT",
      "DINT_TO_REAL", "REAL_TO_DINT", "INT_TO_WORD", "WORD_TO_INT", "BOOL_TO_INT", "INT_TO_BOOL",
      "TIME_TO_DINT", "DINT_TO_TIME", "INT_TO_STRING", "STRING_TO_INT", "REAL_TO_STRING", "STRING_TO_REAL"]],
    ["String", ["LEN", "LEFT", "RIGHT", "MID", "CONCAT", "INSERT", "DELETE", "REPLACE", "FIND"]]
  ];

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

  // STANDARD_FUNCTION_GROUPS without names this engine does not have.
  function standardFunctionGroups() {
    return STANDARD_FUNCTION_GROUPS.map(([title, names]) => [title, names.filter(isStandardFunction)]).filter(g => g[1].length);
  }

  // Names a function box suggests while typing: every function of the picker
  // and every type conversion <from>_TO_<to> of the elementary types (Table 22).
  let suggestions = null;
  function functionSuggestions() {
    if (!suggestions) {
      const listed = [].concat(...standardFunctionGroups().map(g => g[1]));
      const all = elementaryTypes();
      const conversions = [];
      for (const from of all) {
        for (const to of all) if (from !== to) conversions.push(`${from}_TO_${to}`);
      }
      suggestions = listed.concat(conversions.filter(n => !listed.includes(n) && isStandardFunction(n)));
    }
    return suggestions;
  }

  // The FUNCTIONs of the file a scope may call: all of them from the PROGRAM,
  // only those listed above it from an LD FUNCTION (FORMAT-v2 §2).
  function callableFunctions(project) {
    return (project.pous || []).filter((p, i) => p.kind === "FUNCTION" && (project.$index === undefined || i < project.$index));
  }

  const isLadderPou = pou => Boolean(pou) && pou.language === "LD";

  // Interface of a user POU, or { error } when its ST source does not parse.
  // An LD POU (FORMAT-v2 §2) has its interface in `variables` / `returnType`.
  // inputs/outputs: { name: TYPE } in declaration order (types upper-cased).
  function pouInterface(pou) {
    if (isLadderPou(pou)) return ladderInterface(pou);
    let unit;
    try {
      unit = E.parse(String(pou.source));
    } catch (error) {
      return { error: error.message, line: error.line };
    }
    const info = {
      pous: unit.pous.map(p => ({ kind: p.kind, name: p.name })),
      extra: unit.types.length + unit.configurations.length + unit.globals.length,
      inputs: {}, outputs: {}, params: [], inOuts: [], returnType: null, kind: null, name: null
    };
    if (unit.pous.length !== 1) return info;
    const p = unit.pous[0];
    info.kind = p.kind;
    info.name = p.name;
    info.returnType = p.returnType && p.returnType.kind === "named" ? upper(p.returnType.name) : null;
    for (const block of p.varBlocks) {
      if (block.section === "VAR_IN_OUT") {
        for (const decl of block.decls) info.inOuts.push(...decl.names);
        continue;
      }
      const group = block.section === "VAR_INPUT" ? "inputs" : block.section === "VAR_OUTPUT" ? "outputs" : null;
      if (!group) continue;
      for (const decl of block.decls) {
        const array = arrayFromRef(decl.typeRef);
        const type = decl.typeRef && decl.typeRef.kind === "named" ? upper(decl.typeRef.name)
          : array && !array.error ? array.text : "?";
        for (const n of decl.names) {
          info[group][n] = canonicalType(type);
          if (group === "inputs") info.params.push({ name: n, type: canonicalType(type) });
        }
      }
    }
    return info;
  }

  // ARRAY types (FORMAT-v2 §3): ARRAY[lo..hi {, lo..hi}] OF <elementary type>, with
  // integer literal bounds. From a parsed type: { dims: [[lo, hi], ...], elem, text },
  // { error } for an array this format does not take, or null for no array.
  function arrayFromRef(ref) {
    if (!ref || ref.kind !== "array") return null;
    const bound = n => (n && n.type === "Literal" && Number.isInteger(n.value) ? n.value
      : n && n.type === "Unary" && n.operator === "-" ? (bound(n.argument) === null ? null : -bound(n.argument)) : null);
    const dims = [];
    for (const d of ref.dims) {
      const lo = bound(d.lo);
      const hi = bound(d.hi);
      if (lo === null || hi === null) return { error: "array bounds must be integer literals" };
      if (lo > hi) return { error: `array bounds ${lo}..${hi}: the lower bound is above the upper bound` };
      dims.push([lo, hi]);
    }
    if (!ref.of || ref.of.kind !== "named" || !isElementaryType(ref.of.name)) {
      return { error: "array elements must be of an elementary type" };
    }
    const elem = canonicalType(upper(ref.of.name));
    return { dims, elem, text: `ARRAY[${dims.map(d => `${d[0]}..${d[1]}`).join(", ")}] OF ${elem}` };
  }

  // A type text: its array form (see arrayFromRef), or null when it is not an ARRAY.
  function parseArrayType(text) {
    if (typeof text !== "string" || !/^\s*ARRAY\b/i.test(text)) return null;
    if (/[;\n\r]|\(\*/.test(text)) return { error: `"${text}" is not an ARRAY type` };
    let unit;
    try {
      unit = E.parse(`PROGRAM LD_TYPE\nVAR LD_A : ${text}; END_VAR\nEND_PROGRAM`);
    } catch (_error) {
      return { error: `"${text}" is not an ARRAY type (ARRAY[0..9] OF INT)` };
    }
    const p = unit.pous[0];
    const decl = p && p.varBlocks[0] && p.varBlocks[0].decls.length === 1 ? p.varBlocks[0].decls[0] : null;
    return arrayFromRef(decl && decl.typeRef) || { error: `"${text}" is not an ARRAY type (ARRAY[0..9] OF INT)` };
  }

  const isArrayType = text => { const a = parseArrayType(text); return Boolean(a && !a.error); };

  function ladderInterface(pou) {
    const info = {
      pous: [{ kind: pou.kind, name: pou.name }], extra: 0,
      inputs: {}, outputs: {}, params: [], inOuts: [],
      returnType: typeof pou.returnType === "string" ? canonicalType(upper(pou.returnType)) : null,
      kind: pou.kind, name: pou.name
    };
    for (const v of Array.isArray(pou.variables) ? pou.variables : []) {
      if (!v || typeof v.name !== "string" || typeof v.type !== "string") continue;
      const type = canonicalType(upper(v.type));
      if (v.section === "VAR_INPUT") {
        info.inputs[v.name] = type;
        info.params.push({ name: v.name, type });
      } else if (v.section === "VAR_OUTPUT") {
        info.outputs[v.name] = type;
      }
    }
    return info;
  }

  // Map of UPPER name -> { pou, info, index } for the file's POUs.
  function pouTable(project) {
    const table = new Map();
    ((project && project.pous) || []).forEach((pou, index) => {
      if (!pou || typeof pou.name !== "string") return;
      if (!table.has(upper(pou.name))) table.set(upper(pou.name), { pou, info: pouInterface(pou), index });
    });
    return table;
  }

  // The POUs a body at pous[index] may call: only those listed before it
  // (FORMAT-v2 §2), so there is no recursion. The PROGRAM may call all.
  function pousBefore(table, index) {
    const out = new Map();
    for (const [key, entry] of table) if (entry.index < index) out.set(key, entry);
    return out;
  }

  // Input names of a `call` box with `argc` inputs, and whether an extensible
  // standard function (ADD, MAX, MUX, CONCAT, …) can take one more.
  function callParams(name, argc, pous) {
    const fn = functionDef(name, argc, pous);
    if (!fn || fn.error) return { fn, names: [], extensible: false };
    const names = fn.params.map(p => p.name);
    const extensible = !fn.user && E.functions.formalParams(upper(name), names.length + 1).length > names.length;
    return { fn, names, extensible };
  }

  // Result type of a function call from its argument types in formal order,
  // or null for a void user FUNCTION or when the engine cannot resolve it.
  function callResultType(name, argTypes, pous) {
    const entry = pous && pous.get(upper(name));
    if (entry) return entry.info.returnType || null;
    try {
      const r = E.functions.resolve(upper(name), argTypes);
      return E.functions.concrete(r.result);
    } catch (_error) {
      return null;
    }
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

  // `instance.pin` text (FORMAT-v2 §4.1): { instance, pin } or null.
  function splitMember(text) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(typeof text === "string" ? text : "");
    return m ? { instance: m[1], pin: m[2] } : null;
  }

  // An output of a block type that may be read outside the block (IEC 61131-3
  // Table 32: outputs only; ENO is an output too): { pin, type } or null.
  function blockOutput(blockType, name, pous) {
    const def = blockDef(blockType, pous);
    if (!def) return null;
    const pin = findPin(def.outputs, name);
    if (pin) return { pin, type: canonicalType(def.outputs[pin]) };
    return upper(name) === ENO ? { pin: ENO, type: "BOOL" } : null;
  }

  function firstBool(group) {
    for (const key of Object.keys(group)) if (group[key] === "BOOL") return key;
    return null;
  }

  // Default power pins: the first BOOL input / output, else EN / ENO.
  const defaultPowerIn = def => firstBool(def.inputs) || EN;
  const defaultPowerOut = def => firstBool(def.outputs) || ENO;

  // The power pin a block node uses on one side ("in" or "out"), with its
  // declared spelling; EN / ENO are always valid; null for an unknown pin.
  function powerPin(def, node, side) {
    const key = side === "in" ? "powerIn" : "powerOut";
    const group = side === "in" ? def.inputs : def.outputs;
    const enable = side === "in" ? EN : ENO;
    if (!has(node, key)) return side === "in" ? defaultPowerIn(def) : defaultPowerOut(def);
    return findPin(group, node[key]) || (upper(node[key]) === enable ? enable : null);
  }

  // Interface of a function for a `call` box, or null when `name` is not a
  // function. Standard functions are overloaded, so their parameters have no
  // type here (type checks compile a test call); `argc` sizes extensible ones.
  // { name, params: [{ name, type }], outputs, inOuts, result, user, error? }
  function functionDef(name, argc, pous) {
    const entry = pous && pous.get(upper(name));
    if (entry) {
      if (entry.pou.kind !== "FUNCTION") return null;
      const info = entry.info;
      if (info.error) return { name: entry.pou.name, user: true, error: info.error };
      const outputs = {};
      for (const key of Object.keys(info.outputs)) if (upper(key) !== ENO) outputs[key] = info.outputs[key];
      return { name: entry.pou.name, params: info.params.filter(p => upper(p.name) !== EN), outputs,
        inOuts: info.inOuts, result: info.returnType, user: true };
    }
    if (!isStandardFunction(name)) return null;
    const params = E.functions.formalParams(upper(name), argc).map(n => ({ name: n, type: null }));
    return { name: upper(name), params, outputs: {}, inOuts: [], result: "ANY", user: false };
  }

  // Blocks for the palette. Every block can sit on a rung: through its first
  // BOOL input / output, or else through EN / ENO (FORMAT-v2 §4.2).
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
    FORMAT, VERSION, READ_VERSIONS, HIDDEN_PREFIX, EN, ENO, SECTIONS, FUNCTION_SECTIONS, LANGUAGES, POU_KINDS, CONTACT_KINDS, COIL_KINDS, COMPARE_OPS,
    LOGIC_KINDS, OUTPUT_KINDS, PALETTE_HIDDEN, KEYWORDS,
    has, upper, checkName, canonicalType, isElementaryType, elementaryTypes, standardBlock, isStandardFunction,
    standardFunctionGroups, functionSuggestions, callableFunctions,
    isLadderPou, pouInterface, pouTable, pousBefore, callParams, callResultType, blockDef, findPin, splitMember, blockOutput, parseArrayType, isArrayType, defaultPowerIn, defaultPowerOut, powerPin, functionDef, paletteBlocks
  };
});
