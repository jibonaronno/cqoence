// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// IEC 61131-3 standard functions (numeric, arithmetic, bit-shift, bitwise, selection,
// comparison, character string, time/date) and type conversions.
//
// The compiler resolves a call with the argument types it inferred and gets a
// result type plus a "type key" that the VM passes back at run time, so one
// implementation serves every overload (e.g. SHL on BYTE vs DWORD).

const types = require("./types");
const values = require("./values");

// Untyped literals: ANY_INT / ANY_REAL until they meet a concrete type.
function concrete(t) {
  if (t === "ANY_INT") return "DINT";
  if (t === "ANY_REAL") return "LREAL";
  return t;
}

function isIntLike(t) { return t === "ANY_INT" || types.isInteger(t); }
function isRealLike(t) { return t === "ANY_REAL" || types.isReal(t); }
function isNumLike(t) { return isIntLike(t) || isRealLike(t); }

// Common type of two operands for arithmetic and selection.
function commonType(a, b) {
  if (!a) return b;
  if (!b || a === b) return a;
  if (a === "ANY_INT") return b;
  if (b === "ANY_INT") return a;
  if (a === "ANY_REAL") return isIntLike(b) ? "LREAL" : b;
  if (b === "ANY_REAL") return isIntLike(a) ? "LREAL" : a;
  if (types.isReal(a) && types.isReal(b)) return a === "LREAL" || b === "LREAL" ? "LREAL" : "REAL";
  if (types.isReal(a)) return a;
  if (types.isReal(b)) return b;
  if (types.isInteger(a) && types.isInteger(b)) return types.bitWidth(b) > types.bitWidth(a) ? b : a;
  return a;
}

function commonOf(list) {
  return list.reduce((acc, t) => commonType(acc, t), null);
}

function realOf(t) {
  return t === "LREAL" || t === "ANY_REAL" || t === "ANY_INT" ? "LREAL" : t === "REAL" ? "REAL" : "LREAL";
}

function checkLength(n, what) {
  if (!(n >= 0)) throw new Error(`${what} must not be negative`);
  return Math.trunc(n);
}

function checkPosition(p, text, what) {
  if (!(p >= 1) || p > text.length + 1) throw new Error(`${what}: position ${p} out of range`);
  return Math.trunc(p);
}

function divide(a, b, t) {
  if (Number(b) === 0) throw new Error("Division by zero");
  const q = Number(a) / Number(b);
  return isIntLike(t) || t === "TIME" ? Math.trunc(q) : q;
}

function chain(args, test) {
  for (let i = 0; i + 1 < args.length; i++) if (!test(args[i], args[i + 1])) return false;
  return true;
}

function realFn(fn, guard) {
  return {
    params: ["IN"],
    result: t => realOf(t[0]),
    impl: args => {
      const x = Number(args[0]);
      if (guard) guard(x);
      return fn(x);
    }
  };
}

const same0 = t => concrete(t[0]);
const common = t => concrete(commonOf(t));
const commonFrom1 = t => concrete(commonOf(t.slice(1)));
const fixed = name => () => name;

const DEFS = {
  // numeric
  ABS: { params: ["IN"], result: same0, impl: a => Math.abs(Number(a[0])) },
  SQRT: realFn(Math.sqrt, x => { if (x < 0) throw new Error("SQRT of a negative number"); }),
  LN: realFn(Math.log, x => { if (x <= 0) throw new Error("LN of a non-positive number"); }),
  LOG: realFn(x => Math.log(x) / Math.LN10, x => { if (x <= 0) throw new Error("LOG of a non-positive number"); }),
  EXP: realFn(Math.exp),
  SIN: realFn(Math.sin), COS: realFn(Math.cos), TAN: realFn(Math.tan),
  ASIN: realFn(Math.asin, x => { if (x < -1 || x > 1) throw new Error("ASIN argument out of range"); }),
  ACOS: realFn(Math.acos, x => { if (x < -1 || x > 1) throw new Error("ACOS argument out of range"); }),
  ATAN: realFn(Math.atan),
  EXPT: { params: ["IN1", "IN2"], result: t => realOf(t[0]), impl: a => Math.pow(Number(a[0]), Number(a[1])) },

  // arithmetic
  ADD: { ext: "IN", first: 1, min: 2, result: common, impl: a => a.reduce((s, x) => s + Number(x), 0) },
  MUL: { ext: "IN", first: 1, min: 2, result: common, impl: a => a.reduce((s, x) => s * Number(x), 1) },
  SUB: { params: ["IN1", "IN2"], result: common, impl: a => Number(a[0]) - Number(a[1]) },
  DIV: { params: ["IN1", "IN2"], result: common, impl: (a, t) => divide(a[0], a[1], t) },
  MOD: {
    params: ["IN1", "IN2"], result: common,
    impl: a => {
      if (Number(a[1]) === 0) throw new Error("Division by zero");
      return Number(a[0]) % Number(a[1]);
    }
  },
  MOVE: { params: ["IN"], result: same0, impl: a => a[0] },

  // bit shift
  SHL: { params: ["IN", "N"], result: same0, impl: (a, t) => types.shift("SHL", a[0], a[1], t) },
  SHR: { params: ["IN", "N"], result: same0, impl: (a, t) => types.shift("SHR", a[0], a[1], t) },
  ROL: { params: ["IN", "N"], result: same0, impl: (a, t) => types.shift("ROL", a[0], a[1], t) },
  ROR: { params: ["IN", "N"], result: same0, impl: (a, t) => types.shift("ROR", a[0], a[1], t) },

  // bitwise Boolean (Table 26): the named forms of the operators AND, OR, XOR, NOT
  AND: { ext: "IN", first: 1, min: 2, result: common, impl: (a, t) => a.reduce((r, x) => types.bitwise("AND", r, x, t)) },
  OR: { ext: "IN", first: 1, min: 2, result: common, impl: (a, t) => a.reduce((r, x) => types.bitwise("OR", r, x, t)) },
  XOR: { ext: "IN", first: 1, min: 2, result: common, impl: (a, t) => a.reduce((r, x) => types.bitwise("XOR", r, x, t)) },
  NOT: { params: ["IN"], result: same0, impl: (a, t) => types.bitNot(a[0], t) },

  // selection
  SEL: { params: ["G", "IN0", "IN1"], result: commonFrom1, impl: a => (a[0] ? a[2] : a[1]) },
  MAX: { ext: "IN", first: 1, min: 2, result: common, impl: a => a.reduce((m, x) => (x > m ? x : m)) },
  MIN: { ext: "IN", first: 1, min: 2, result: common, impl: a => a.reduce((m, x) => (x < m ? x : m)) },
  LIMIT: {
    params: ["MN", "IN", "MX"], result: common,
    impl: a => (a[1] < a[0] ? a[0] : a[1] > a[2] ? a[2] : a[1])
  },
  MUX: {
    params: ["K"], ext: "IN", first: 0, min: 1, result: commonFrom1,
    impl: a => {
      const k = Math.trunc(Number(a[0]));
      if (k < 0 || k >= a.length - 1) throw new Error(`MUX selector ${k} out of range`);
      return a[k + 1];
    }
  },

  // comparison
  GT: { ext: "IN", first: 1, min: 2, result: fixed("BOOL"), impl: a => chain(a, (x, y) => x > y) },
  GE: { ext: "IN", first: 1, min: 2, result: fixed("BOOL"), impl: a => chain(a, (x, y) => x >= y) },
  EQ: { ext: "IN", first: 1, min: 2, result: fixed("BOOL"), impl: a => chain(a, (x, y) => x === y) },
  LE: { ext: "IN", first: 1, min: 2, result: fixed("BOOL"), impl: a => chain(a, (x, y) => x <= y) },
  LT: { ext: "IN", first: 1, min: 2, result: fixed("BOOL"), impl: a => chain(a, (x, y) => x < y) },
  NE: { params: ["IN1", "IN2"], result: fixed("BOOL"), impl: a => a[0] !== a[1] },

  // character string (positions are 1-based)
  LEN: { params: ["IN"], result: fixed("INT"), impl: a => String(a[0]).length },
  LEFT: {
    params: ["IN", "L"], result: same0,
    impl: a => String(a[0]).slice(0, checkLength(a[1], "LEFT length"))
  },
  RIGHT: {
    params: ["IN", "L"], result: same0,
    impl: a => {
      const s = String(a[0]);
      const l = checkLength(a[1], "RIGHT length");
      return l === 0 ? "" : s.slice(Math.max(0, s.length - l));
    }
  },
  MID: {
    params: ["IN", "L", "P"], result: same0,
    impl: a => {
      const s = String(a[0]);
      const p = checkPosition(a[2], s, "MID");
      return s.substr(p - 1, checkLength(a[1], "MID length"));
    }
  },
  CONCAT: { ext: "IN", first: 1, min: 2, result: same0, impl: a => a.map(String).join("") },
  INSERT: {
    params: ["IN1", "IN2", "P"], result: same0,
    impl: a => {
      const s = String(a[0]);
      const p = Math.trunc(Number(a[2]));
      if (p < 0 || p > s.length) throw new Error(`INSERT: position ${p} out of range`);
      return s.slice(0, p) + String(a[1]) + s.slice(p);
    }
  },
  DELETE: {
    params: ["IN", "L", "P"], result: same0,
    impl: a => {
      const s = String(a[0]);
      const p = checkPosition(a[2], s, "DELETE");
      return s.slice(0, p - 1) + s.slice(p - 1 + checkLength(a[1], "DELETE length"));
    }
  },
  REPLACE: {
    params: ["IN1", "IN2", "L", "P"], result: same0,
    impl: a => {
      const s = String(a[0]);
      const p = checkPosition(a[3], s, "REPLACE");
      return s.slice(0, p - 1) + String(a[1]) + s.slice(p - 1 + checkLength(a[2], "REPLACE length"));
    }
  },
  FIND: { params: ["IN1", "IN2"], result: fixed("INT"), impl: a => String(a[0]).indexOf(String(a[1])) + 1 },

  // time and date (values are milliseconds)
  ADD_TIME: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] + a[1] },
  SUB_TIME: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] - a[1] },
  MUL_TIME: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] * Number(a[1]) },
  DIV_TIME: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => divide(a[0], a[1], "TIME") },
  ADD_TOD_TIME: { params: ["IN1", "IN2"], result: fixed("TOD"), impl: a => a[0] + a[1] },
  ADD_DT_TIME: { params: ["IN1", "IN2"], result: fixed("DT"), impl: a => a[0] + a[1] },
  SUB_TOD_TIME: { params: ["IN1", "IN2"], result: fixed("TOD"), impl: a => a[0] - a[1] },
  SUB_DT_TIME: { params: ["IN1", "IN2"], result: fixed("DT"), impl: a => a[0] - a[1] },
  SUB_DATE_DATE: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] - a[1] },
  SUB_TOD_TOD: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] - a[1] },
  SUB_DT_DT: { params: ["IN1", "IN2"], result: fixed("TIME"), impl: a => a[0] - a[1] },
  CONCAT_DATE_TOD: { params: ["IN1", "IN2"], result: fixed("DT"), impl: a => a[0] + a[1] }
};

DEFS.TRUNC = { params: ["IN"], result: fixed("DINT"), impl: a => Math.trunc(Number(a[0])) };

function paramNames(def, argc) {
  const names = (def.params || []).slice();
  if (def.ext) {
    const count = argc - names.length;
    for (let i = 0; i < count; i++) names.push(def.ext + (def.first + i));
  }
  return names;
}

function arityOk(def, argc) {
  const fixedCount = (def.params || []).length;
  return def.ext ? argc >= fixedCount + def.min : argc === fixedCount;
}

// ------------------------------------------------------------ conversions

function roundHalfAway(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

function toBcd(value) {
  let n = Math.trunc(Number(value));
  if (n < 0) throw new Error("BCD conversion of a negative number");
  let result = 0;
  let factor = 1;
  while (n > 0) {
    result += (n % 10) * factor;
    n = Math.floor(n / 10);
    factor *= 16;
  }
  return result;
}

function fromBcd(value) {
  let n = Math.trunc(Number(value));
  let result = 0;
  let factor = 1;
  while (n > 0) {
    const digit = n % 16;
    if (digit > 9) throw new Error("Invalid BCD value");
    result += digit * factor;
    n = Math.floor(n / 16);
    factor *= 10;
  }
  return result;
}

function convert(value, from, to, mode) {
  if (mode === "toBcd") return types.coerce(toBcd(value), to);
  if (mode === "fromBcd") return types.coerce(fromBcd(value), to);

  if (types.isStringType(to)) {
    if (types.isStringType(from)) return types.coerce(value, to);
    if ((to === "CHAR" || to === "WCHAR") && types.isInteger(from)) {
      return String.fromCharCode(Number(value));
    }
    const text = values.formatElementary(value, from);
    return types.coerce(text, to);
  }
  if (types.isStringType(from)) {
    if ((from === "CHAR" || from === "WCHAR") && types.isInteger(to)) {
      return types.coerce(String(value).charCodeAt(0) || 0, to);
    }
    return values.parseElementary(value, to);
  }
  if (to === "BOOL") return from === "BOOL" ? Boolean(value) : Number(value) !== 0;

  let n = from === "BOOL" ? (value ? 1 : 0) : Number(value);
  if (types.isReal(from) && !types.isReal(to)) n = mode === "trunc" ? Math.trunc(n) : roundHalfAway(n);
  return types.coerce(n, to);
}

function elementary(name) {
  const t = types.canonicalType(name);
  return types.isElementaryType(t) ? t : null;
}

// BCD conversions only exist between bit strings and unsigned integers.
function resolveConversion(name, argType) {
  const from0 = concrete(argType);
  let m;
  if ((m = /^(.+)_BCD_TO_(.+)$/.exec(name)) && elementary(m[1]) && elementary(m[2])) {
    return { from: elementary(m[1]), to: elementary(m[2]), mode: "fromBcd" };
  }
  if ((m = /^(.+)_TO_BCD_(.+)$/.exec(name)) && elementary(m[1]) && elementary(m[2])) {
    return { from: elementary(m[1]), to: elementary(m[2]), mode: "toBcd" };
  }
  if ((m = /^BCD_TO_(.+)$/.exec(name)) && elementary(m[1])) {
    return { from: from0, to: elementary(m[1]), mode: "fromBcd" };
  }
  if ((m = /^(.+)_TO_BCD$/.exec(name)) && elementary(m[1])) {
    const width = types.bitWidth(elementary(m[1]));
    const to = width <= 8 ? "BYTE" : width <= 16 ? "WORD" : width <= 32 ? "DWORD" : "LWORD";
    return { from: elementary(m[1]), to, mode: "toBcd" };
  }
  if ((m = /^(.+)_TRUNC_(.+)$/.exec(name)) && elementary(m[1]) && elementary(m[2])) {
    return { from: elementary(m[1]), to: elementary(m[2]), mode: "trunc" };
  }
  if ((m = /^TO_(.+)$/.exec(name)) && elementary(m[1])) {
    return { from: from0, to: elementary(m[1]), mode: "round" };
  }
  if ((m = /^(.+?)_TO_(.+)$/.exec(name)) && elementary(m[1]) && elementary(m[2])) {
    return { from: elementary(m[1]), to: elementary(m[2]), mode: "round" };
  }
  return null;
}

function typeError(name, param, expected, actual) {
  throw new Error(`${name} argument ${param} expects ${expected}, got ${actual}`);
}

function assertType(name, param, actual, expected, ok) {
  if (!ok(actual)) typeError(name, param, expected, actual);
}

function assertAll(name, params, argTypes, expected, ok) {
  for (let i = 0; i < argTypes.length; i++) assertType(name, params[i], argTypes[i], expected, ok);
}

// All inputs comparable with each other: all numeric, or all one other
// elementary type.
function assertSameKind(name, params, argTypes) {
  if (argTypes.every(isNumLike)) return;
  const first = argTypes.find(t => !isNumLike(t));
  const ok = t => t === first && types.isElementaryType(t);
  if (!types.isElementaryType(first)) typeError(name, params[argTypes.indexOf(first)], "an elementary type", first);
  for (let i = 0; i < argTypes.length; i++) {
    if (!ok(argTypes[i])) typeError(name, params[i], `${first} like the other inputs`, argTypes[i]);
  }
}

function validateDefinitionArgTypes(name, params, argTypes) {
  const isInt = t => isIntLike(t);
  const isNum = t => isNumLike(t);
  const isString = t => types.isStringType(t);
  const isTime = t => t === "TIME";
  const isDate = t => t === "DATE";
  const isTod = t => t === "TOD";
  const isDt = t => t === "DT";
  const isBool = t => t === "BOOL";
  const isBits = t => t === "ANY_INT" || types.isBitString(t);

  switch (name) {
    case "ABS":
    case "SQRT":
    case "LN":
    case "LOG":
    case "EXP":
    case "SIN":
    case "COS":
    case "TAN":
    case "ASIN":
    case "ACOS":
    case "ATAN":
    case "TRUNC":
      assertType(name, params[0], argTypes[0], "a numeric type", isNum);
      return;

    case "EXPT":
    case "ADD":
    case "MUL":
    case "SUB":
    case "DIV":
      assertAll(name, params, argTypes, "a numeric type", isNum);
      return;

    case "MOD":
      assertAll(name, params, argTypes, "an integer type", isInt);
      return;

    case "AND":
    case "OR":
    case "XOR":
    case "NOT":
      assertAll(name, params, argTypes, "a bit string type (BOOL, BYTE, WORD, DWORD, LWORD)", isBits);
      if (argTypes.some(isBool) && !argTypes.every(isBool)) typeError(name, params[0], "the same kind as the other inputs", "BOOL");
      return;

    case "SHL":
    case "SHR":
    case "ROL":
    case "ROR":
      assertType(name, params[0], argTypes[0], "an integer type", isInt);
      assertType(name, params[1], argTypes[1], "an integer type", isInt);
      return;

    case "SEL":
      assertType(name, params[0], argTypes[0], "BOOL", isBool);
      return;

    // ANY_ELEMENTARY (Tables 27 and 28): numbers with numbers, otherwise all
    // inputs of one type (TIME, DATE, TOD, DT, a string type, BOOL).
    case "MAX":
    case "MIN":
    case "GT":
    case "GE":
    case "EQ":
    case "LE":
    case "LT":
    case "NE":
    case "LIMIT":
      assertSameKind(name, params, argTypes);
      return;

    case "MUX":
      assertType(name, params[0], argTypes[0], "an integer type", isInt);
      assertSameKind(name, params.slice(1), argTypes.slice(1));
      return;

    case "LEN":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      return;

    case "LEFT":
    case "RIGHT":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "an integer type", isInt);
      return;

    case "MID":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "an integer type", isInt);
      assertType(name, params[2], argTypes[2], "an integer type", isInt);
      return;

    case "CONCAT":
      assertAll(name, params, argTypes, "a string type", isString);
      return;

    case "INSERT":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "a string type", isString);
      assertType(name, params[2], argTypes[2], "an integer type", isInt);
      return;

    case "DELETE":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "an integer type", isInt);
      assertType(name, params[2], argTypes[2], "an integer type", isInt);
      return;

    case "REPLACE":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "a string type", isString);
      assertType(name, params[2], argTypes[2], "an integer type", isInt);
      assertType(name, params[3], argTypes[3], "an integer type", isInt);
      return;

    case "FIND":
      assertType(name, params[0], argTypes[0], "a string type", isString);
      assertType(name, params[1], argTypes[1], "a string type", isString);
      return;

    case "ADD_TIME":
    case "SUB_TIME":
      assertType(name, params[0], argTypes[0], "TIME", isTime);
      assertType(name, params[1], argTypes[1], "TIME", isTime);
      return;

    case "MUL_TIME":
    case "DIV_TIME":
      assertType(name, params[0], argTypes[0], "TIME", isTime);
      assertType(name, params[1], argTypes[1], "a numeric type", isNum);
      return;

    case "ADD_TOD_TIME":
    case "SUB_TOD_TIME":
      assertType(name, params[0], argTypes[0], "TOD", isTod);
      assertType(name, params[1], argTypes[1], "TIME", isTime);
      return;

    case "ADD_DT_TIME":
    case "SUB_DT_TIME":
      assertType(name, params[0], argTypes[0], "DT", isDt);
      assertType(name, params[1], argTypes[1], "TIME", isTime);
      return;

    case "SUB_DATE_DATE":
      assertType(name, params[0], argTypes[0], "DATE", isDate);
      assertType(name, params[1], argTypes[1], "DATE", isDate);
      return;

    case "SUB_TOD_TOD":
      assertType(name, params[0], argTypes[0], "TOD", isTod);
      assertType(name, params[1], argTypes[1], "TOD", isTod);
      return;

    case "SUB_DT_DT":
      assertType(name, params[0], argTypes[0], "DT", isDt);
      assertType(name, params[1], argTypes[1], "DT", isDt);
      return;

    case "CONCAT_DATE_TOD":
      assertType(name, params[0], argTypes[0], "DATE", isDate);
      assertType(name, params[1], argTypes[1], "TOD", isTod);
      return;
  }
}

// Resolves a standard function call. argTypes are elementary type names,
// ANY_INT / ANY_REAL for untyped literals, or null when not elementary.
// Returns { kind: "fn", name, result, typeKey, params } |
//         { kind: "conv", from, to, mode, result, params } | null.
function resolve(name, argTypes) {
  const upper = name.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(DEFS, upper)) {
    const def = DEFS[upper];
    if (!arityOk(def, argTypes.length)) throw new Error(`Wrong number of arguments for ${upper}`);
    validateDefinitionArgTypes(upper, paramNames(def, argTypes.length), argTypes);
    const result = def.result(argTypes);
    const typeKey = upper === "SHL" || upper === "SHR" || upper === "ROL" || upper === "ROR"
      ? concrete(argTypes[0]) : result;
    return { kind: "fn", name: upper, result, typeKey, params: paramNames(def, argTypes.length) };
  }
  const conversion = resolveConversion(upper, argTypes[0]);
  if (!conversion) return null;
  if (argTypes.length !== 1) throw new Error(`Wrong number of arguments for ${upper}`);
  if (!conversion.from) throw new Error(`${upper} needs an elementary argument`);
  conversion.kind = "conv";
  conversion.result = conversion.to;
  conversion.params = ["IN"];
  return conversion;
}

// Names of the standard functions other than the type conversions.
function names() {
  return Object.keys(DEFS);
}

function isStandardFunction(name) {
  const upper = name.toUpperCase();
  return Object.prototype.hasOwnProperty.call(DEFS, upper) || resolveConversion(upper, "DINT") !== null;
}

// Formal parameter names for named-argument calls before types are known.
function formalParams(name, argc) {
  const upper = name.toUpperCase();
  return Object.prototype.hasOwnProperty.call(DEFS, upper) ? paramNames(DEFS[upper], argc) : ["IN"];
}

function call(name, args, typeKey) {
  return DEFS[name].impl(args, typeKey);
}

module.exports = {
  resolve, call, convert, isStandardFunction, formalParams, names,
  commonType, concrete, isIntLike, isRealLike, isNumLike
};
