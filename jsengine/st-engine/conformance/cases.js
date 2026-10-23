const { compile } = require("../engine-js/compiler");
const { VirtualMachine } = require("../engine-js/vm");

function expectCompileOk(source) {
  compile(source);
}

function expectCompileError(source, pattern) {
  let thrown = null;
  try {
    compile(source);
  } catch (error) {
    thrown = error;
  }
  if (!thrown) {
    throw new Error("Expected compile error, but compilation succeeded");
  }
  const msg = thrown && thrown.message ? thrown.message : String(thrown);
  if (!pattern.test(msg)) {
    throw new Error("Compile error did not match pattern. got=" + JSON.stringify(msg) + " pattern=" + pattern);
  }
}

function expectRunValue(source, path, expected, io, now) {
  const vm = new VirtualMachine(source);
  vm.scan(io || {}, { now: now || 0 });
  const actual = vm.get(path);
  if (actual !== expected) {
    throw new Error("Value mismatch at " + path + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function expectRuntimeError(source, pattern) {
  const vm = new VirtualMachine(source);
  let thrown = null;
  try {
    vm.run();
  } catch (error) {
    thrown = error;
  }
  if (!thrown) {
    throw new Error("Expected runtime error, but execution succeeded");
  }
  const msg = thrown && thrown.message ? thrown.message : String(thrown);
  if (!pattern.test(msg)) {
    throw new Error("Runtime error did not match pattern. got=" + JSON.stringify(msg) + " pattern=" + pattern);
  }
}

module.exports = [
  {
    id: "CF-ASSIGN-OK-001",
    featureId: "ST-TYPE-ASSIGN-001",
    title: "Compatible assignment compiles and runs",
    run: () => expectRunValue("VAR x : INT; END_VAR x := 1 + 2;", "x", 3)
  },
  {
    id: "CF-ASSIGN-ERR-001",
    featureId: "ST-TYPE-ASSIGN-001",
    title: "Incompatible assignment is rejected",
    run: () => expectCompileError("VAR x : INT; END_VAR x := TRUE;", /cannot assign BOOL to INT/)
  },
  {
    id: "CF-CALL-ERR-001",
    featureId: "ST-CALL-001",
    title: "VAR_IN_OUT binding is mandatory",
    run: () => expectCompileError(
      "FUNCTION Mix : INT VAR_INPUT a : INT; END_VAR VAR_IN_OUT b : INT; END_VAR Mix := a + b; END_FUNCTION VAR x : INT; END_VAR x := Mix(a := 1);",
      /VAR_IN_OUT Mix\.b must be connected with :=/
    )
  },
  {
    id: "CF-CALL-ERR-002",
    featureId: "ST-CALL-001",
    title: "Direction mismatch emits explicit diagnostic",
    run: () => expectCompileError(
      "FUNCTION Mix : INT VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := a; Mix := o; END_FUNCTION VAR x : INT; END_VAR x := Mix(a => x, o => x);",
      /is input; use := instead of =>/
    )
  },
  {
    id: "CF-STDFN-ERR-001",
    featureId: "ST-STDFN-001",
    title: "Standard function reports parameter type mismatch",
    run: () => expectCompileError("VAR x : REAL; END_VAR x := SQRT(TRUE);", /SQRT argument IN expects a numeric type, got BOOL/)
  },
  {
    id: "CF-CONFIG-ERR-001",
    featureId: "ST-CONFIG-001",
    title: "PROGRAM binding mismatch is rejected",
    run: () => expectCompileError(
      "PROGRAM P VAR_INPUT gain : INT; END_VAR END_PROGRAM VAR_GLOBAL b : BOOL; END_VAR CONFIGURATION C RESOURCE R ON CPU TASK T (INTERVAL := T#100ms, PRIORITY := 1); PROGRAM p WITH T : P (gain := b); END_RESOURCE END_CONFIGURATION",
      /PROGRAM binding P\.gain expects INT, got BOOL/
    )
  },
  {
    id: "CF-ENENO-OK-001",
    featureId: "ST-ENENO-001",
    title: "EN = FALSE skips a function and gives ENO = FALSE",
    run: () => {
      const src = "FUNCTION F : INT VAR_INPUT x : INT; END_VAR F := x + 1; END_FUNCTION " +
        "VAR r : INT := 9; ok : BOOL := TRUE; END_VAR r := F(EN := FALSE, x := 1, ENO => ok);";
      expectRunValue(src, "r", 0);
      expectRunValue(src, "ok", false);
    }
  },
  {
    id: "CF-ENENO-OK-002",
    featureId: "ST-ENENO-001",
    title: "Standard function error with ENO connected gives ENO = FALSE",
    run: () => expectRunValue("VAR b : WORD; ok : BOOL := TRUE; END_VAR b := INT_TO_BCD(IN := -5, ENO => ok);", "ok", false)
  },
  {
    id: "CF-ENENO-ERR-001",
    featureId: "ST-ENENO-001",
    title: "ENO must be connected with =>",
    run: () => expectCompileError("VAR x : INT; e : BOOL; END_VAR x := ADD(IN1 := 1, IN2 := 2, ENO := e);", /ENO must be connected with =>/)
  },
  {
    id: "CF-ENENO-ERR-002",
    featureId: "ST-ENENO-001",
    title: "EN / ENO require a formal invocation (table 19a)",
    run: () => expectCompileError("VAR x : INT; END_VAR x := ADD(EN := TRUE, 2, 3);", /need a formal call/)
  },
  {
    id: "CF-ENENO-OK-003",
    featureId: "ST-ENENO-001",
    title: "FB outputs keep their previous values when the body sets ENO := FALSE",
    run: () => {
      const src = "FUNCTION_BLOCK B VAR_OUTPUT y : INT; END_VAR y := y + 1; IF y > 1 THEN ENO := FALSE; END_IF; END_FUNCTION_BLOCK " +
        "PROGRAM Main VAR b : B; END_VAR b(); b(); END_PROGRAM";
      expectRunValue(src, "Main.b.y", 1);
    }
  },
  {
    id: "CF-SUBRANGE-PARTIAL-001",
    featureId: "ST-SUBRANGE-001",
    title: "Out-of-range subrange value currently fails at runtime",
    run: () => {
      expectCompileOk("TYPE Pct : INT (0..100); END_TYPE VAR p : Pct; END_VAR p := 101;");
      expectRuntimeError("TYPE Pct : INT (0..100); END_TYPE VAR p : Pct; END_VAR p := 101;", /outside the subrange/);
    }
  }
];
