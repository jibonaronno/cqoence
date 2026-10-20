const KEYWORDS = new Set([
  "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_TEMP", "VAR_GLOBAL",
  "VAR_EXTERNAL", "END_VAR", "CONSTANT", "RETAIN", "NON_RETAIN", "PERSISTENT", "AT",
  "IF", "THEN", "ELSIF", "ELSE", "END_IF",
  "TRUE", "FALSE", "AND", "OR", "XOR", "NOT", "MOD",
  "PROGRAM", "END_PROGRAM", "FUNCTION", "END_FUNCTION",
  "FUNCTION_BLOCK", "END_FUNCTION_BLOCK", "TYPE", "END_TYPE", "STRUCT", "END_STRUCT",
  "CONFIGURATION", "END_CONFIGURATION", "RESOURCE", "END_RESOURCE", "ON", "TASK", "WITH",
  "FOR", "TO", "BY", "DO", "END_FOR",
  "WHILE", "END_WHILE", "REPEAT", "UNTIL", "END_REPEAT",
  "CASE", "OF", "END_CASE", "EXIT", "CONTINUE", "RETURN", "ARRAY"
]);

const TIME_UNITS = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
const TIME_PART = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)/;
const STRING_ESCAPES = { "$": "$", "'": "'", "\"": "\"", L: "\n", N: "\n", P: "\f", R: "\r", T: "\t" };
const DATE_PREFIX = {
  T: "TIME", TIME: "TIME", D: "DATE", DATE: "DATE",
  TOD: "TOD", TIME_OF_DAY: "TOD", DT: "DT", DATE_AND_TIME: "DT"
};

function syntaxError(message, line, column) {
  const error = new SyntaxError(`${message} at ${line}:${column}`);
  error.line = line;
  error.column = column;
  return error;
}

function invalid(kind, text, line, column) {
  return syntaxError(`Invalid ${kind} literal ${text}`, line, column);
}

function parseTimeLiteral(text, line, column) {   // text after "T#"
  let clean = text.toLowerCase().replace(/_/g, "");
  let sign = 1;
  if (clean[0] === "-") {
    sign = -1;
    clean = clean.slice(1);
  }
  let total = 0;
  let rest = clean;
  while (rest.length > 0) {
    const match = TIME_PART.exec(rest);
    if (!match) break;
    total += Number(match[1]) * TIME_UNITS[match[2]];
    rest = rest.slice(match[0].length);
  }
  if (clean.length === 0 || rest.length > 0) throw invalid("TIME", `T#${text}`, line, column);
  return sign * Math.trunc(total);
}

function parseDateLiteral(text, line, column) {    // yyyy-mm-dd -> ms since epoch (UTC)
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) {
    throw invalid("DATE", `D#${text}`, line, column);
  }
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function parseTodLiteral(text, line, column) {     // hh:mm:ss[.fff] -> ms since midnight
  const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(\.\d+)?)?$/.exec(text);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || Number(m[3] || 0) > 59) {
    throw invalid("TIME_OF_DAY", `TOD#${text}`, line, column);
  }
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3] || 0)) * 1000 +
    Math.round(Number(m[4] || 0) * 1000);
}

function parseDtLiteral(text, line, column) {      // yyyy-mm-dd-hh:mm:ss[.fff]
  const m = /^(\d{4}-\d{1,2}-\d{1,2})-(.+)$/.exec(text);
  if (!m) throw invalid("DATE_AND_TIME", `DT#${text}`, line, column);
  return parseDateLiteral(m[1], line, column) + parseTodLiteral(m[2], line, column);
}

const DATE_PARSERS = { TIME: parseTimeLiteral, DATE: parseDateLiteral, TOD: parseTodLiteral, DT: parseDtLiteral };

function tokenize(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let column = 1;

  function advance() {
    const char = source[i++];
    if (char === "\n") {
      line++;
      column = 1;
    } else {
      column++;
    }
    return char;
  }

  function emit(type, value, startLine, startColumn, extra) {
    const token = { type, value, line: startLine, column: startColumn };
    if (extra) Object.assign(token, extra);
    tokens.push(token);
  }

  function skipBlock(open, close) {
    const startLine = line;
    const startColumn = column;
    for (let n = 0; n < open.length; n++) advance();
    while (i < source.length && !source.startsWith(close, i)) advance();
    if (i >= source.length) throw syntaxError("Unterminated comment", startLine, startColumn);
    for (let n = 0; n < close.length; n++) advance();
  }

  function readWhile(pattern) {
    let text = "";
    while (i < source.length && pattern.test(source[i])) text += advance();
    return text;
  }

  while (i < source.length) {
    const char = source[i];

    if (/\s/.test(char)) {
      advance();
      continue;
    }

    if (source.startsWith("//", i)) {
      while (i < source.length && source[i] !== "\n") advance();
      continue;
    }
    if (source.startsWith("(*", i)) { skipBlock("(*", "*)"); continue; }
    if (source.startsWith("/*", i)) { skipBlock("/*", "*/"); continue; }
    if (char === "{") { skipBlock("{", "}"); continue; }      // pragmas are ignored

    const startLine = line;
    const startColumn = column;

    if (/[A-Za-z_]/.test(char)) {
      const text = readWhile(/[A-Za-z0-9_]/);
      const upper = text.toUpperCase();
      if (source[i] === "#" && Object.prototype.hasOwnProperty.call(DATE_PREFIX, upper)) {
        advance();
        const kind = DATE_PREFIX[upper];
        const literal = readWhile(kind === "TIME" ? /[0-9A-Za-z_.\-]/ : /[0-9:.\-]/);
        emit(kind, DATE_PARSERS[kind](literal, startLine, startColumn), startLine, startColumn);
        continue;
      }
      emit(KEYWORDS.has(upper) ? upper : "IDENT", text, startLine, startColumn);
      continue;
    }

    if (/[0-9]/.test(char)) {
      let text = readWhile(/[0-9_]/).replace(/_/g, "");
      if (source[i] === "#" && (text === "2" || text === "8" || text === "16")) {
        advance();
        const digits = readWhile(/[0-9A-Fa-f_]/).replace(/_/g, "");
        const base = Number(text);
        const valid = { 2: /^[01]+$/, 8: /^[0-7]+$/, 16: /^[0-9A-Fa-f]+$/ }[base];
        if (!valid.test(digits)) throw syntaxError(`Invalid base-${base} literal`, startLine, startColumn);
        emit("NUMBER", parseInt(digits, base), startLine, startColumn, { real: false });
        continue;
      }
      let real = false;
      if (source[i] === "." && /[0-9]/.test(source[i + 1] || "")) {
        real = true;
        text += advance() + readWhile(/[0-9_]/).replace(/_/g, "");
      }
      if (/[eE]/.test(source[i] || "") && /[0-9+\-]/.test(source[i + 1] || "")) {
        real = true;
        text += advance();
        if (source[i] === "+" || source[i] === "-") text += advance();
        text += readWhile(/[0-9]/);
      }
      emit("NUMBER", Number(text), startLine, startColumn, { real });
      continue;
    }

    if (char === "%") {
      advance();
      const match = /^([IQM])([XBWDL]?)(\d+(?:\.\d+)*)/i.exec(source.slice(i));
      if (!match) throw syntaxError("Invalid direct address", startLine, startColumn);
      for (let n = 0; n < match[0].length; n++) advance();
      const address = "%" + match[1].toUpperCase() + (match[2] || "X").toUpperCase() + match[3];
      emit("ADDRESS", address, startLine, startColumn);
      continue;
    }

    if (char === "'" || char === "\"") {
      const wide = char === "\"";
      advance();
      let text = "";
      while (i < source.length && source[i] !== char && source[i] !== "\n") {
        const c = advance();
        if (c !== "$") {
          text += c;
          continue;
        }
        const hexLength = wide ? 4 : 2;
        const hex = source.slice(i, i + hexLength);
        if (new RegExp(`^[0-9A-Fa-f]{${hexLength}}$`).test(hex)) {
          for (let n = 0; n < hexLength; n++) advance();
          text += String.fromCharCode(parseInt(hex, 16));
          continue;
        }
        const code = (source[i] || "").toUpperCase();
        if (!Object.prototype.hasOwnProperty.call(STRING_ESCAPES, code)) {
          throw syntaxError("Invalid escape in string", line, column);
        }
        advance();
        text += STRING_ESCAPES[code];
      }
      if (source[i] !== char) throw syntaxError("Unterminated string", startLine, startColumn);
      advance();
      emit(wide ? "WSTRING_LIT" : "STRING_LIT", text, startLine, startColumn);
      continue;
    }

    const two = source.slice(i, i + 2);
    if ([":=", "=>", "<=", ">=", "<>", "..", "**"].indexOf(two) !== -1) {
      advance();
      advance();
      emit(two, two, startLine, startColumn);
      continue;
    }

    if (";,:()+-*/=<>.[]&#".indexOf(char) !== -1) {
      advance();
      emit(char, char, startLine, startColumn);
      continue;
    }

    throw syntaxError(`Unexpected character ${JSON.stringify(char)}`, line, column);
  }

  emit("EOF", null, line, column);
  return tokens;
}

module.exports = {
  tokenize, syntaxError, KEYWORDS,
  parseTimeLiteral, parseDateLiteral, parseTodLiteral, parseDtLiteral
};
