// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

const { tokenize, syntaxError } = require("./lexer");

// Recursive-descent parser for IEC 61131-3 Structured Text compilation units.
//
// Unit           { types, pous, configurations, globals }
// Pou            { kind: PROGRAM|FUNCTION|FUNCTION_BLOCK, name, returnType, varBlocks, body, implicit }
// VarBlock       { section, qualifiers: { constant, retain, persistent }, decls }
// Decl           { names, location, typeRef, init }
// TypeRef        named { name, length? } | array { dims:[{lo,hi}], of } | struct { fields }
//                | enum { values:[{name,value}], base? } | subrange { name, lo, hi }
// Configuration  { name, globals, tasks:[{name, props}], programs:[{instance, task, pou, args}] }
// Every node carries the source `line` it starts on.

const VAR_SECTIONS = new Set([
  "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_TEMP", "VAR_GLOBAL", "VAR_EXTERNAL"
]);
const QUALIFIERS = new Set(["CONSTANT", "RETAIN", "NON_RETAIN", "PERSISTENT"]);
const POU_KINDS = new Set(["PROGRAM", "FUNCTION", "FUNCTION_BLOCK"]);
const BITWISE_CALLS = new Set(["AND", "OR", "XOR", "NOT"]);

// IEC 61131-3 operator precedence, loosest first; unary binds tighter than **.
const PRECEDENCE = {
  OR: 1, XOR: 2, AND: 3, "&": 3,
  "=": 4, "<>": 4,
  "<": 5, "<=": 5, ">": 5, ">=": 5,
  "+": 6, "-": 6,
  "*": 7, "/": 7, MOD: 7,
  "**": 8
};

const LITERAL_TOKENS = {
  TIME: "TIME", DATE: "DATE", TOD: "TOD", DT: "DT", STRING_LIT: "STRING", WSTRING_LIT: "WSTRING"
};

function parse(source) {
  const tokens = tokenize(source);
  let position = 0;

  const peek = offset => tokens[Math.min(position + (offset || 0), tokens.length - 1)];

  function fail(message, token) {
    return syntaxError(message, token.line, token.column);
  }

  function take(type) {
    if (peek().type !== type) throw fail(`Expected ${type}, got ${describe(peek())}`, peek());
    return tokens[position++];
  }

  function describe(token) {
    return token.type === "IDENT" ? `'${token.value}'` : token.type;
  }

  function optional(type) {
    if (peek().type !== type) return false;
    position++;
    return true;
  }

  function ident() {
    return take("IDENT").value;
  }

  // ------------------------------------------------------------------ types

  function parseTypeRef() {
    const line = peek().line;

    if (optional("ARRAY")) {
      take("[");
      const dims = [];
      do {
        const lo = parseExpression();
        take("..");
        dims.push({ lo, hi: parseExpression() });
      } while (optional(","));
      take("]");
      take("OF");
      return { kind: "array", dims, of: parseTypeRef(), line };
    }

    if (optional("STRUCT")) {
      const fields = parseDeclList("END_STRUCT", false);
      take("END_STRUCT");
      return { kind: "struct", fields, line };
    }

    if (peek().type === "(") return parseEnum(null, line);

    const name = ident().toUpperCase();
    if ((name === "STRING" || name === "WSTRING") && (peek().type === "[" || peek().type === "(")) {
      const close = tokens[position++].type === "[" ? "]" : ")";
      const length = parseExpression();
      take(close);
      return { kind: "named", name, length, line };
    }
    if (peek().type === "(") {
      const enumLike = peek(1).type === "IDENT" &&
        [":=", ",", ")"].indexOf(peek(2).type) !== -1;
      if (enumLike) return parseEnum(name, line);
      take("(");
      const lo = parseExpression();
      take("..");
      const hi = parseExpression();
      take(")");
      return { kind: "subrange", name, lo, hi, line };
    }
    return { kind: "named", name, line };
  }

  function parseEnum(base, line) {
    take("(");
    const values = [];
    do {
      const name = ident();
      values.push({ name, value: optional(":=") ? parseExpression() : null });
    } while (optional(","));
    take(")");
    return { kind: "enum", values, base, line };
  }

  function parseInitializer() {
    const line = peek().line;
    if (optional("[")) {
      const items = [];
      do {
        if (peek().type === "NUMBER" && peek(1).type === "(") {
          const count = take("NUMBER").value;
          take("(");
          const value = peek().type === ")" ? null : parseInitializer();
          take(")");
          items.push({ count, value });
        } else {
          items.push({ count: 1, value: parseInitializer() });
        }
      } while (optional(","));
      take("]");
      return { type: "ArrayInit", items, line };
    }
    if (peek().type === "(" && peek(1).type === "IDENT" && peek(2).type === ":=") {
      take("(");
      const fields = [];
      do {
        const name = ident();
        take(":=");
        fields.push({ name, value: parseInitializer() });
      } while (optional(","));
      take(")");
      return { type: "StructInit", fields, line };
    }
    return parseExpression();
  }

  function parseDeclList(end, allowLocation) {
    const decls = [];
    while (peek().type !== end) {
      if (peek().type === "EOF") take(end);
      const line = peek().line;
      const names = [ident()];
      while (optional(",")) names.push(ident());
      let location = null;
      if (peek().type === "AT") {
        if (!allowLocation) throw fail("AT is not allowed here", peek());
        position++;
        location = take("ADDRESS").value;
      }
      take(":");
      const typeRef = parseTypeRef();
      const init = optional(":=") ? parseInitializer() : null;
      take(";");
      decls.push({ names, location, typeRef, init, line });
    }
    return decls;
  }

  function parseVarBlock() {
    const token = tokens[position++];
    const qualifiers = { constant: false, retain: false, persistent: false };
    while (QUALIFIERS.has(peek().type)) {
      const q = tokens[position++].type;
      if (q === "CONSTANT") qualifiers.constant = true;
      else if (q === "RETAIN") qualifiers.retain = true;
      else if (q === "PERSISTENT") qualifiers.persistent = true;
      else qualifiers.retain = false;
    }
    const decls = parseDeclList("END_VAR", true);
    take("END_VAR");
    optional(";");
    return { section: token.type, qualifiers, decls, line: token.line };
  }

  function parseTypeDecls() {
    take("TYPE");
    const decls = [];
    while (peek().type !== "END_TYPE") {
      if (peek().type === "EOF") take("END_TYPE");
      const line = peek().line;
      const name = ident();
      take(":");
      const typeRef = parseTypeRef();
      const init = optional(":=") ? parseInitializer() : null;
      optional(";");
      decls.push({ name, typeRef, init, line });
    }
    take("END_TYPE");
    optional(";");
    return decls;
  }

  // ------------------------------------------------------------------- POUs

  function parsePou() {
    const token = tokens[position++];
    const kind = token.type;
    const name = ident();
    const returnType = kind === "FUNCTION" && optional(":") ? parseTypeRef() : null;
    const varBlocks = [];
    while (VAR_SECTIONS.has(peek().type)) varBlocks.push(parseVarBlock());
    const end = "END_" + kind;
    const body = parseStatements(new Set([end]));
    const endLine = take(end).line;
    optional(";");
    return { type: "Pou", kind, name, returnType, varBlocks, body, line: token.line, endLine };
  }

  function parseConfiguration() {
    const line = take("CONFIGURATION").line;
    const config = { type: "Configuration", name: ident(), globals: [], tasks: [], programs: [], line };

    function element(end) {
      if (peek().type === "VAR_GLOBAL") config.globals.push(parseVarBlock());
      else if (peek().type === "TASK") config.tasks.push(parseTask());
      else if (peek().type === "PROGRAM") config.programs.push(parseProgramConfig());
      else throw fail(`Unexpected ${describe(peek())} in ${end === "END_RESOURCE" ? "RESOURCE" : "CONFIGURATION"}`, peek());
    }

    while (peek().type !== "END_CONFIGURATION") {
      if (optional("RESOURCE")) {
        ident();
        take("ON");
        ident();
        while (peek().type !== "END_RESOURCE") element("END_RESOURCE");
        take("END_RESOURCE");
        optional(";");
      } else {
        element("END_CONFIGURATION");
      }
    }
    take("END_CONFIGURATION");
    optional(";");
    return config;
  }

  function parseTask() {
    const line = take("TASK").line;
    const name = ident();
    const props = {};
    take("(");
    do {
      const key = ident().toUpperCase();
      take(":=");
      props[key] = parseExpression();
    } while (optional(","));
    take(")");
    take(";");
    return { name, props, line };
  }

  function parseProgramConfig() {
    const line = take("PROGRAM").line;
    optional("RETAIN") || optional("NON_RETAIN");
    const instance = ident();
    const task = optional("WITH") ? ident() : null;
    take(":");
    const pou = ident();
    const args = optional("(") ? parseArguments() : [];
    take(";");
    return { instance, task, pou, args, line };
  }

  // ------------------------------------------------------------- statements

  function atCaseLabel() {
    const token = peek();
    if (token.type === "NUMBER" || token.type === "-") return true;
    if (token.type !== "IDENT") return false;
    const next = peek(1).type;
    return next === ":" || next === "," || next === ".." || next === "#";
  }

  function parseStatements(stopAt, isCaseBody) {
    const statements = [];
    while (!stopAt.has(peek().type) && !(isCaseBody && atCaseLabel())) {
      if (peek().type === "EOF") throw fail("Unexpected end of input in statement block", peek());
      if (optional(";")) continue;
      statements.push(parseStatement());
    }
    return statements;
  }

  function parseStatement() {
    const line = peek().line;
    const node = parseStatementNode();
    node.line = line;
    return node;
  }

  function parseStatementNode() {
    switch (peek().type) {
      case "IF": return parseIf();
      case "FOR": return parseFor();
      case "WHILE": return parseWhile();
      case "REPEAT": return parseRepeat();
      case "CASE": return parseCase();
      case "EXIT": case "CONTINUE": case "RETURN": {
        const type = tokens[position++].type;
        take(";");
        return { type: type === "EXIT" ? "ExitStatement" : type === "CONTINUE" ? "ContinueStatement" : "ReturnStatement" };
      }
    }

    if (peek().type !== "IDENT" && peek().type !== "ADDRESS") {
      throw fail(`Expected statement, got ${describe(peek())}`, peek());
    }
    const target = parsePostfix();
    if (optional(":=")) {
      const value = parseExpression();
      take(";");
      return { type: "Assignment", target, value };
    }
    if (target.type === "Call") {
      take(";");
      return { type: "CallStatement", call: target };
    }
    throw fail(`Expected := or a call, got ${describe(peek())}`, peek());
  }

  function parseIf() {
    const branches = [];
    let line = take("IF").line;
    let condition = parseExpression();
    take("THEN");
    branches.push({ condition, line, body: parseStatements(new Set(["ELSIF", "ELSE", "END_IF"])) });

    while (peek().type === "ELSIF") {
      line = take("ELSIF").line;
      condition = parseExpression();
      take("THEN");
      branches.push({ condition, line, body: parseStatements(new Set(["ELSIF", "ELSE", "END_IF"])) });
    }

    const elseBody = optional("ELSE") ? parseStatements(new Set(["END_IF"])) : [];
    take("END_IF");
    optional(";");
    return { type: "IfStatement", branches, elseBody };
  }

  function parseFor() {
    take("FOR");
    const variable = ident();
    take(":=");
    const from = parseExpression();
    take("TO");
    const to = parseExpression();
    const by = optional("BY") ? parseExpression() : null;
    take("DO");
    const body = parseStatements(new Set(["END_FOR"]));
    take("END_FOR");
    optional(";");
    return { type: "ForStatement", variable, from, to, by, body };
  }

  function parseWhile() {
    take("WHILE");
    const condition = parseExpression();
    take("DO");
    const body = parseStatements(new Set(["END_WHILE"]));
    take("END_WHILE");
    optional(";");
    return { type: "WhileStatement", condition, body };
  }

  function parseRepeat() {
    take("REPEAT");
    const body = parseStatements(new Set(["UNTIL"]));
    const untilLine = take("UNTIL").line;
    const condition = parseExpression();
    take("END_REPEAT");
    optional(";");
    return { type: "RepeatStatement", body, condition, untilLine };
  }

  function parseCase() {
    take("CASE");
    const selector = parseExpression();
    take("OF");
    const cases = [];
    while (peek().type !== "END_CASE" && peek().type !== "ELSE") {
      if (peek().type === "EOF") take("END_CASE");
      const line = peek().line;
      const labels = [];
      do {
        const first = parseExpression();
        if (optional("..")) labels.push({ kind: "range", from: first, to: parseExpression() });
        else labels.push({ kind: "single", value: first });
      } while (optional(","));
      take(":");
      cases.push({ labels, line, body: parseStatements(new Set(["END_CASE", "ELSE"]), true) });
    }
    const elseBody = optional("ELSE") ? parseStatements(new Set(["END_CASE"])) : [];
    take("END_CASE");
    optional(";");
    return { type: "CaseStatement", selector, cases, elseBody };
  }

  // ------------------------------------------------------------ expressions

  function parseArguments() {
    const args = [];
    if (optional(")")) return args;
    do {
      const line = peek().line;
      if (peek().type === "IDENT" && peek(1).type === ":=") {
        const name = ident();
        position++;
        args.push({ name, value: parseExpression(), line });
      } else if (peek().type === "IDENT" && peek(1).type === "=>") {
        const name = ident();
        position++;
        args.push({ name, output: true, target: parsePostfix(), line });
      } else {
        args.push({ name: null, value: parseExpression(), line });
      }
    } while (optional(","));
    take(")");
    return args;
  }

  function parsePostfix() {
    const token = tokens[position++];
    let node;
    if (token.type === "ADDRESS") return { type: "Address", address: token.value, line: token.line };
    if (token.type !== "IDENT") throw fail(`Expected identifier, got ${describe(token)}`, token);
    node = { type: "Identifier", name: token.value, line: token.line };

    for (;;) {
      if (optional("[")) {
        const indices = [];
        do indices.push(parseExpression()); while (optional(","));
        take("]");
        node = { type: "Index", object: node, indices, line: token.line };
      } else if (optional(".")) {
        node = { type: "Member", object: node, property: ident(), line: token.line };
      } else if (optional("(")) {
        return { type: "Call", callee: node, args: parseArguments(), line: token.line };
      } else {
        return node;
      }
    }
  }

  function parsePrimary() {
    const token = peek();

    if (token.type === "NUMBER") {
      position++;
      return { type: "Literal", value: token.value, litType: token.real ? "ANY_REAL" : "ANY_INT", line: token.line };
    }
    if (token.type === "TRUE" || token.type === "FALSE") {
      position++;
      return { type: "Literal", value: token.type === "TRUE", litType: "BOOL", line: token.line };
    }
    if (Object.prototype.hasOwnProperty.call(LITERAL_TOKENS, token.type)) {
      position++;
      return { type: "Literal", value: token.value, litType: LITERAL_TOKENS[token.type], line: token.line };
    }
    if (token.type === "IDENT" && peek(1).type === "#") return parseTypedLiteral();
    // MOD is also the standard function MOD(IN1, IN2) (Table 24 #16a), not only an operator.
    // AND, OR, XOR and NOT are also the bitwise Boolean functions (Table 26), e.g.
    // AND(IN1 := a, IN2 := b): AND, OR and XOR cannot start an expression, and
    // NOT only takes this path with a formal argument (parseUnary).
    if ((token.type === "MOD" || BITWISE_CALLS.has(token.type)) && peek(1).type === "(") {
      position += 2;
      return { type: "Call", callee: { type: "Identifier", name: token.type, line: token.line }, args: parseArguments(), line: token.line };
    }
    if (token.type === "IDENT" || token.type === "ADDRESS") return parsePostfix();
    if (optional("(")) {
      const expression = parseExpression();
      take(")");
      return expression;
    }
    throw fail(`Expected expression, got ${describe(token)}`, token);
  }

  // TYPE#value, e.g. INT#5, BYTE#16#FF, REAL#1.5, BOOL#TRUE, Color#Red
  function parseTypedLiteral() {
    const token = tokens[position];
    const typeName = ident().toUpperCase();
    take("#");
    if (peek().type === "IDENT") {
      return { type: "EnumLiteral", typeName, name: ident(), line: token.line };
    }
    const negative = optional("-");
    const value = peek();
    position++;
    if (value.type === "NUMBER") {
      return { type: "Literal", value: negative ? -value.value : value.value, litType: typeName, typed: true, line: token.line };
    }
    if ((value.type === "TRUE" || value.type === "FALSE") && !negative) {
      return { type: "Literal", value: value.type === "TRUE", litType: typeName, typed: true, line: token.line };
    }
    if ((value.type === "STRING_LIT" || value.type === "WSTRING_LIT") && !negative) {
      return { type: "Literal", value: value.value, litType: typeName, typed: true, line: token.line };
    }
    throw fail(`Invalid ${typeName} literal`, value);
  }

  function parseUnary() {
    const token = peek();
    const notCall = token.type === "NOT" && peek(1).type === "(" && peek(2).type === "IDENT" &&
      (peek(3).type === ":=" || peek(3).type === "=>");
    if (notCall) return parsePrimary();
    if (token.type === "NOT" || token.type === "-" || token.type === "+") {
      position++;
      return { type: "Unary", operator: token.type, argument: parseUnary(), line: token.line };
    }
    return parsePrimary();
  }

  function parseExpression(minPrecedence) {
    const min = minPrecedence || 1;
    let left = parseUnary();
    while ((PRECEDENCE[peek().type] || 0) >= min) {
      const token = tokens[position++];
      const right = parseExpression(PRECEDENCE[token.type] + 1);
      const operator = token.type === "&" ? "AND" : token.type;
      left = { type: "Binary", operator, left, right, line: token.line };
    }
    return left;
  }

  // ------------------------------------------------------------ top level

  const unit = { type: "Unit", types: [], pous: [], configurations: [], globals: [] };
  const implicit = { varBlocks: [], body: [], line: null };

  while (peek().type !== "EOF") {
    const type = peek().type;
    if (type === "TYPE") unit.types = unit.types.concat(parseTypeDecls());
    else if (POU_KINDS.has(type)) unit.pous.push(parsePou());
    else if (type === "CONFIGURATION") unit.configurations.push(parseConfiguration());
    else if (type === "VAR_GLOBAL") unit.globals.push(parseVarBlock());
    else if (VAR_SECTIONS.has(type)) {
      if (implicit.line === null) implicit.line = peek().line;
      implicit.varBlocks.push(parseVarBlock());
    } else if (optional(";")) {
      continue;
    } else {
      if (implicit.line === null) implicit.line = peek().line;
      implicit.body.push(parseStatement());
    }
  }

  // Bare declarations and statements form an implicit PROGRAM MAIN.
  if (implicit.line !== null) {
    unit.pous.push({
      type: "Pou", kind: "PROGRAM", name: "MAIN", returnType: null, implicit: true,
      varBlocks: implicit.varBlocks, body: implicit.body, line: implicit.line, endLine: peek().line
    });
  }
  return unit;
}

module.exports = { parse };
