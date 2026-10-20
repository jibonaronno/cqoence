// Text <-> value conversion for elementary types, shared by the debugger
// (watch display, forcing values) and the *_TO_STRING / STRING_TO_* functions.

const { tokenize } = require("./lexer");
const types = require("./types");

function pad(n, width) {
  let text = String(n);
  while (text.length < width) text = "0" + text;
  return text;
}

function formatTime(ms) {
  if (ms === 0) return "T#0ms";
  let rest = Math.abs(ms);
  const parts = [];
  const units = [["d", 86400000], ["h", 3600000], ["m", 60000], ["s", 1000], ["ms", 1]];
  for (const unit of units) {
    const n = Math.floor(rest / unit[1]);
    if (n > 0) parts.push(n + unit[0]);
    rest -= n * unit[1];
  }
  return (ms < 0 ? "T#-" : "T#") + parts.join("");
}

function datePart(ms) {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

function todPart(ms) {
  const t = ((ms % types.MS_PER_DAY) + types.MS_PER_DAY) % types.MS_PER_DAY;
  const millis = t % 1000;
  const seconds = Math.floor(t / 1000);
  const text = `${pad(Math.floor(seconds / 3600), 2)}:${pad(Math.floor(seconds / 60) % 60, 2)}:${pad(seconds % 60, 2)}`;
  return millis ? `${text}.${pad(millis, 3)}` : text;
}

function formatString(text, wide) {
  const quote = wide ? "\"" : "'";
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const code = text.charCodeAt(i);
    if (c === "$") out += "$$";
    else if (c === quote) out += "$" + quote;
    else if (c === "\n") out += "$N";
    else if (c === "\r") out += "$R";
    else if (c === "\t") out += "$T";
    else if (code < 32 || (!wide && code > 255)) out += "$" + pad(code.toString(16).toUpperCase(), wide ? 4 : 2);
    else out += c;
  }
  return quote + out + quote;
}

function formatReal(value) {
  const text = String(value);
  return /[.eEn]/.test(text) ? text : text + ".0";
}

function formatElementary(value, name) {
  switch (name) {
    case "BOOL": return value ? "TRUE" : "FALSE";
    case "TIME": return formatTime(value);
    case "DATE": return "D#" + datePart(value);
    case "TOD": return "TOD#" + todPart(value);
    case "DT": return "DT#" + datePart(value) + "-" + todPart(value);
    case "STRING": case "CHAR": return formatString(value, false);
    case "WSTRING": case "WCHAR": return formatString(value, true);
    case "REAL": case "LREAL": return formatReal(value);
    default: return String(value);
  }
}

// Parses a single literal written the way it would appear in ST source.
// Returns { kind, value, typeName?, enumName? }.
function parseLiteral(text) {
  const tokens = tokenize(String(text).trim());
  let i = 0;
  let typeName = null;
  if (tokens[i].type === "IDENT" && tokens[i + 1].type === "#") {
    typeName = types.canonicalType(tokens[i].value);
    i += 2;
  }
  let sign = 1;
  if (tokens[i].type === "-") {
    sign = -1;
    i++;
  }
  const token = tokens[i];
  if (tokens[i + 1].type !== "EOF") throw new Error(`Not a single literal: ${text}`);

  switch (token.type) {
    case "NUMBER": return { kind: token.real ? "real" : "int", value: sign * token.value, typeName };
    case "TRUE": case "FALSE": return { kind: "bool", value: token.type === "TRUE", typeName };
    case "TIME": case "DATE": case "TOD": case "DT": return { kind: token.type, value: token.value };
    case "STRING_LIT": return { kind: "string", value: token.value };
    case "WSTRING_LIT": return { kind: "wstring", value: token.value };
    case "IDENT": return { kind: "enum", value: token.value, typeName };
  }
  throw new Error(`Not a literal: ${text}`);
}

// Text typed by a user (watch window) for an elementary type. Plain text is
// accepted for strings, a bare number for TIME (milliseconds).
function parseElementary(text, name) {
  if (types.isStringType(name)) {
    const trimmed = String(text).trim();
    if (/^(['"]).*\1$/.test(trimmed)) return types.coerce(parseLiteral(trimmed).value, name);
    return types.coerce(String(text), name);
  }
  const literal = parseLiteral(text);
  if (name === "BOOL") {
    if (literal.kind === "bool") return literal.value;
    if (literal.kind === "int" && (literal.value === 0 || literal.value === 1)) return literal.value === 1;
  } else if (types.isInteger(name)) {
    if (literal.kind === "int") return types.coerce(literal.value, name);
  } else if (types.isReal(name)) {
    if (literal.kind === "int" || literal.kind === "real") return literal.value;
  } else if (name === "TIME" || types.isDateType(name)) {
    if (literal.kind === name || (name === "TIME" && literal.kind === "int")) return types.coerce(literal.value, name);
  }
  throw new Error(`'${text}' is not a valid ${name}`);
}

module.exports = { formatElementary, formatTime, parseLiteral, parseElementary };
