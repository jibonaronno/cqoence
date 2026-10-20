const test = require("node:test");
const assert = require("node:assert/strict");
const { compile } = require("../engine-js/compiler");
const { VirtualMachine } = require("../engine-js/vm");

test("compiler emits expected bytecode for an assignment", () => {
  const program = compile("VAR x : INT; END_VAR x := 2 + 3 * 4;");
  const entry = program.pous[0].entry;
  assert.deepEqual(
    program.code.slice(entry, entry + 7).map(i => i.op),
    ["PUSH", "PUSH", "PUSH", "MUL", "ADD", "STORE", "RET"]
  );
});

test("vm evaluates precedence and stores truncated INT", () => {
  const vm = new VirtualMachine("VAR x : INT; END_VAR x := 2 + 3 * 4 / 8;");
  vm.run();
  assert.equal(vm.get("x"), 3);     // 2 + 1.5 -> trunc(3.5)
});

test("declared initial values run before the body", () => {
  const vm = new VirtualMachine(`
    VAR a : INT := 5; b : INT; END_VAR
    b := a * 2;
  `);
  vm.run();
  assert.equal(vm.get("b"), 10);
});

test("IF / ELSIF / ELSE picks the right branch", () => {
  const source = `
    VAR_INPUT x : INT; END_VAR
    VAR_OUTPUT y : INT; END_VAR
    IF x > 10 THEN y := 1;
    ELSIF x = 10 THEN y := 2;
    ELSE y := 3;
    END_IF;
  `;
  const vm = new VirtualMachine(source);

  for (const [input, expected] of [[42, 1], [10, 2], [0, 3]]) {
    const io = { x: input };
    vm.scan(io);
    assert.equal(io.y, expected);
  }
});

test("io map drives inputs and receives outputs", () => {
  const vm = new VirtualMachine(`
    VAR_INPUT BUTTON : BOOL; END_VAR
    VAR_OUTPUT GPIO_4 : BOOL; END_VAR
    GPIO_4 := NOT BUTTON;
  `);

  const io = { BUTTON: true };
  vm.scan(io);
  assert.equal(io.GPIO_4, false);

  io.BUTTON = false;
  vm.scan(io);
  assert.equal(io.GPIO_4, true);
});

test("breakpoint pauses before the instruction and resumes", () => {
  const vm = new VirtualMachine("VAR x : INT; y : INT; END_VAR x := 1; y := 2;");
  const storeX = vm.program.code.findIndex(i => i.op === "STORE");

  vm.setBreakpoint(storeX);
  const paused = vm.run();

  assert.equal(paused.status, "paused");
  assert.equal(vm.pc, storeX);
  assert.equal(vm.get("x"), 0);     // not stored yet

  vm.step();                         // single-step the STORE
  assert.equal(vm.get("x"), 1);

  assert.equal(vm.run().status, "halted");
  assert.equal(vm.get("y"), 2);
});

test("undeclared variables and division by zero are reported", () => {
  assert.throws(() => compile("x := 1;"), /Undeclared variable: x/);
  const vm = new VirtualMachine("VAR x : INT; y : INT; END_VAR x := y / 0;");
  assert.throws(() => vm.run(), /Division by zero/);
});
