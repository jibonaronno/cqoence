// IEC 61131-3 elementary types: classification, defaults, assignment
// coercion and bit-string operations.

const INT_RANGES = {
  SINT: [8, true], INT: [16, true], DINT: [32, true], LINT: [64, true],
  USINT: [8, false], UINT: [16, false], UDINT: [32, false], ULINT: [64, false],
  BYTE: [8, false], WORD: [16, false], DWORD: [32, false], LWORD: [64, false]
};

const INT_TYPES = new Set(Object.keys(INT_RANGES));     // ANY_INT plus multi-bit ANY_BIT
const BIT_TYPES = new Set(["BOOL", "BYTE", "WORD", "DWORD", "LWORD"]);
const REAL_TYPES = new Set(["REAL", "LREAL"]);
const STRING_TYPES = new Set(["STRING", "WSTRING", "CHAR", "WCHAR"]);
const DATE_TYPES = new Set(["DATE", "TOD", "DT"]);
const TYPE_ALIASES = { TIME_OF_DAY: "TOD", DATE_AND_TIME: "DT" };
const MS_PER_DAY = 86400000;
const TWO_32 = 4294967296;

function canonicalType(name) {
  const upper = String(name).toUpperCase();
  return Object.prototype.hasOwnProperty.call(TYPE_ALIASES, upper) ? TYPE_ALIASES[upper] : upper;
}

function isElementaryType(name) {
  return name === "BOOL" || name === "TIME" || INT_TYPES.has(name) || REAL_TYPES.has(name) ||
    STRING_TYPES.has(name) || DATE_TYPES.has(name);
}

const isInteger = name => INT_TYPES.has(name);
const isReal = name => REAL_TYPES.has(name);
const isNumeric = name => INT_TYPES.has(name) || REAL_TYPES.has(name);
const isBitString = name => BIT_TYPES.has(name);
const isStringType = name => STRING_TYPES.has(name);
const isDateType = name => DATE_TYPES.has(name);

function isIntLikeName(name) {
  return name === "ANY_INT" || INT_TYPES.has(name);
}

function isRealLikeName(name) {
  return name === "ANY_REAL" || REAL_TYPES.has(name);
}

function isNumLikeName(name) {
  return isIntLikeName(name) || isRealLikeName(name);
}

// Compile-time implicit assignment compatibility for elementary/subrange bases.
function canAssignImplicit(target, source) {
  if (target === source) return true;

  if (target === "ANY_INT") return isIntLikeName(source);
  if (target === "ANY_REAL") return isNumLikeName(source);

  if (target === "BOOL" || source === "BOOL") return target === "BOOL" && source === "BOOL";

  if (isStringType(target)) return isStringType(source);

  if (target === "TIME") return source === "TIME" || isNumLikeName(source);

  if (target === "DATE" || target === "TOD" || target === "DT") return source === target;

  if (isNumeric(target)) return isNumLikeName(source);

  return false;
}

function bitWidth(name) {
  return name === "BOOL" ? 1 : INT_RANGES[name][0];
}

function defaultValue(name) {
  if (name === "BOOL") return false;
  if (name === "STRING" || name === "WSTRING") return "";
  if (name === "CHAR" || name === "WCHAR") return "\u0000";
  if (isNumeric(name) || name === "TIME" || DATE_TYPES.has(name)) return 0;
  throw new Error(`Unsupported data type: ${name}`);
}

// Two's-complement wrap, as a PLC does on overflow. 64-bit types exceed
// double precision, so they are only truncated.
function wrapInteger(value, name) {
  const range = INT_RANGES[name];
  const n = Math.trunc(value);
  if (range[0] > 32) return n;
  const modulus = Math.pow(2, range[0]);
  let wrapped = ((n % modulus) + modulus) % modulus;
  if (range[1] && wrapped >= modulus / 2) wrapped -= modulus;
  return wrapped;
}

function coerce(value, name, length) {
  if (name === "BOOL") return Boolean(value);
  if (name === "STRING" || name === "WSTRING") {
    const text = String(value);
    return length !== undefined && text.length > length ? text.slice(0, length) : text;
  }
  if (name === "CHAR" || name === "WCHAR") return String(value).charAt(0) || "\u0000";

  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`Cannot assign ${JSON.stringify(value)} to ${name}`);
  }
  if (INT_TYPES.has(name)) return wrapInteger(number, name);
  if (REAL_TYPES.has(name)) return number;
  if (name === "TIME" || name === "DT") return Math.trunc(number);
  if (name === "DATE") return Math.floor(number / MS_PER_DAY) * MS_PER_DAY;
  if (name === "TOD") return ((Math.trunc(number) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  throw new Error(`Unsupported data type: ${name}`);
}

// 64-bit values are split into 32-bit halves; exact for |x| < 2^53.
function split(x) {
  const hi = Math.floor(x / TWO_32);
  return [hi, x - hi * TWO_32];
}

function bitwise(op, a, b, name) {
  if (name === "BOOL") {
    if (op === "AND") return Boolean(a) && Boolean(b);
    if (op === "OR") return Boolean(a) || Boolean(b);
    return Boolean(a) !== Boolean(b);
  }
  const apply = (x, y) => (op === "AND" ? x & y : op === "OR" ? x | y : x ^ y);
  if (bitWidth(name) <= 32) return wrapInteger(apply(Number(a), Number(b)) >>> 0, name);
  const x = split(Number(a));
  const y = split(Number(b));
  return apply(x[0], y[0]) * TWO_32 + (apply(x[1], y[1]) >>> 0);
}

function bitNot(a, name) {
  if (name === "BOOL") return !a;
  if (bitWidth(name) <= 32) return wrapInteger((~Number(a)) >>> 0, name);
  const x = split(Number(a));
  return (~x[0]) * TWO_32 + ((~x[1]) >>> 0);
}

// SHL / SHR / ROL / ROR on the unsigned bit pattern of `name`.
function shift(op, value, count, name) {
  const width = bitWidth(name);
  const modulus = Math.pow(2, width);
  const u = ((Math.trunc(Number(value)) % modulus) + modulus) % modulus;
  let n = Math.trunc(Number(count));
  if (n < 0) throw new Error(`${op}: negative shift count`);
  let result;
  if (op === "SHL") result = n >= width ? 0 : (u * Math.pow(2, n)) % modulus;
  else if (op === "SHR") result = n >= width ? 0 : Math.floor(u / Math.pow(2, n));
  else {
    n %= width;
    if (op === "ROR") n = (width - n) % width;
    result = (u * Math.pow(2, n)) % modulus + Math.floor(u / Math.pow(2, width - n));
  }
  return name === "BOOL" ? Boolean(result) : wrapInteger(result, name);
}

module.exports = {
  INT_TYPES, REAL_TYPES, BIT_TYPES, STRING_TYPES, DATE_TYPES, INT_RANGES, MS_PER_DAY,
  canonicalType, isElementaryType, isInteger, isReal, isNumeric, isBitString,
  isStringType, isDateType, canAssignImplicit, bitWidth, defaultValue, coerce, wrapInteger,
  bitwise, bitNot, shift
};
