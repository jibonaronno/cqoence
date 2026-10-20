const test = require("node:test");
const assert = require("node:assert/strict");
const { tokenize } = require("../engine-js/lexer");
const { parse } = require("../engine-js/parser");

test("lexer recognizes declarations and assignment", () => {
  const tokens = tokenize("VAR_INPUT x : INT; END_VAR; x := 2;");
  assert.deepEqual(
    tokens.map(token => token.type),
    [
      "VAR_INPUT", "IDENT", ":", "IDENT", ";", "END_VAR", ";",
      "IDENT", ":=", "NUMBER", ";", "EOF"
    ]
  );
});

test("lexer skips comments and tracks line numbers", () => {
  const tokens = tokenize("(* note *)\n// another note\nx := TRUE;");
  assert.equal(tokens[0].value, "x");
  assert.equal(tokens[0].line, 3);
});

test("parser builds declaration and assignment nodes", () => {
  const ast = parse(`
    VAR_INPUT x : INT; END_VAR;
    VAR result : INT := 0; END_VAR
    result := x + 2 * 3;
  `);

  const main = ast.pous[0];
  assert.equal(ast.type, "Unit");
  assert.equal(main.name, "MAIN");
  assert.equal(main.varBlocks[0].section, "VAR_INPUT");
  assert.deepEqual(main.varBlocks[0].decls[0].names, ["x"]);
  assert.equal(main.body[0].type, "Assignment");
  assert.equal(main.body[0].value.operator, "+");
  assert.equal(main.body[0].value.right.operator, "*");
});

test("parser builds IF / ELSIF / ELSE branches", () => {
  const ast = parse(`
    IF x > 10 THEN
      y := TRUE;
    ELSIF x = 10 THEN
      y := FALSE;
    ELSE
      y := NOT y;
    END_IF;
  `);

  const body = ast.pous[0].body;
  assert.equal(body[0].type, "IfStatement");
  assert.equal(body[0].branches.length, 2);
  assert.equal(body[0].elseBody.length, 1);
});

test("parser rejects incomplete expressions with a location", () => {
  assert.throws(
    () => parse("x := 1 + ;"),
    /Expected expression.*1:10/
  );
});

test("lexer rejects unterminated comments", () => {
  assert.throws(() => tokenize("(* unfinished"), /Unterminated comment/);
});
