// Dependency-free smoke test for the engine core.
// Uses no node: modules so it can run under JerryScript as well as Node:
//   node test/smoke.js
// Any failure throws at the end, giving a non-zero exit status on both.

const { compile } = require("../engine-js/compiler");
const { VirtualMachine } = require("../engine-js/vm");

// JerryScript's CLI exposes print(), not console.
const log = typeof console !== "undefined" && typeof console.log === "function"
  ? message => console.log(message)
  : message => print(message);

let passed = 0;
let failed = 0;

function check(name, body) {
  try {
    body();
    passed++;
    log("ok   - " + name);
  } catch (error) {
    failed++;
    log("FAIL - " + name + ": " + (error && error.message ? error.message : error));
  }
}

function equal(actual, expected, label) {
  if (actual !== expected) {
    throw new Error((label ? label + ": " : "") +
      "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function equalList(actual, expected, label) {
  equal(JSON.stringify(actual), JSON.stringify(expected), label);
}

function throws(body, pattern, label) {
  try {
    body();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (!pattern.test(message)) {
      throw new Error((label ? label + ": " : "") +
        "error " + JSON.stringify(message) + " does not match " + pattern);
    }
    return;
  }
  throw new Error((label ? label + ": " : "") + "expected an error matching " + pattern);
}

check("compiler emits expected bytecode for an assignment", () => {
  const program = compile("VAR x : INT; END_VAR x := 2 + 3 * 4;");
  const entry = program.pous[0].entry;
  equalList(
    program.code.slice(entry, entry + 7).map(i => i.op),
    ["PUSH", "PUSH", "PUSH", "MUL", "ADD", "STORE", "RET"]
  );
});

check("vm evaluates precedence and truncates INT stores", () => {
  const vm = new VirtualMachine("VAR x : INT; END_VAR x := 2 + 3 * 4 / 8;");
  equal(vm.run().status, "halted", "status");
  equal(vm.get("x"), 3);            // 2 + 1.5 -> trunc(3.5)
});

check("REAL keeps fractions, integer division truncates, MOD and unary minus work", () => {
  const vm = new VirtualMachine(`
    VAR r : REAL; q : INT; m : INT; n : DINT; END_VAR
    r := 7.0 / 2;
    q := 7 / 2;
    m := 17 MOD 5;
    n := -(m + 1);
  `);
  vm.run();
  equal(vm.get("r"), 3.5, "r");
  equal(vm.get("q"), 3, "q");
  equal(vm.get("m"), 2, "m");
  equal(vm.get("n"), -3, "n");
});

check("declared initial values run before the body", () => {
  const vm = new VirtualMachine(`
    VAR a : INT := 5; b : INT; END_VAR
    b := a * 2;
  `);
  vm.run();
  equal(vm.get("b"), 10);
});

check("IF / ELSIF / ELSE picks the right branch", () => {
  const vm = new VirtualMachine(`
    VAR_INPUT x : INT; END_VAR
    VAR_OUTPUT y : INT; END_VAR
    IF x > 10 THEN y := 1;
    ELSIF x = 10 THEN y := 2;
    ELSE y := 3;
    END_IF;
  `);
  const cases = [[42, 1], [10, 2], [0, 3]];
  for (let i = 0; i < cases.length; i++) {
    const io = { x: cases[i][0] };
    vm.scan(io);
    equal(io.y, cases[i][1], "x=" + cases[i][0]);
  }
});

check("io map drives BOOL inputs and receives outputs", () => {
  const vm = new VirtualMachine(`
    VAR_INPUT BUTTON : BOOL; END_VAR
    VAR_OUTPUT GPIO_4 : BOOL; END_VAR
    GPIO_4 := NOT BUTTON;
  `);
  const io = { BUTTON: true };
  vm.scan(io);
  equal(io.GPIO_4, false, "pressed");
  io.BUTTON = false;
  vm.scan(io);
  equal(io.GPIO_4, true, "released");
});

check("scan keeps memory between cycles and skips initialisers", () => {
  const vm = new VirtualMachine(`
    VAR count : INT := 100; END_VAR
    VAR_OUTPUT out : INT; END_VAR
    count := count + 1;
    out := count;
  `);
  vm.run();                          // first cycle runs the initialiser
  const io = {};
  vm.scan(io);
  vm.scan(io);
  equal(io.out, 103);
});

check("breakpoint pauses before the instruction and resumes", () => {
  const vm = new VirtualMachine("VAR x : INT; y : INT; END_VAR x := 1; y := 2;");
  const storeX = vm.program.code.map(i => i.op).indexOf("STORE");

  vm.setBreakpoint(storeX);
  const paused = vm.run();
  equal(paused.status, "paused", "status");
  equal(vm.pc, storeX, "pc");
  equal(vm.get("x"), 0, "x before step");

  vm.step();
  equal(vm.get("x"), 1, "x after step");

  equal(vm.run().status, "halted", "final status");
  equal(vm.get("y"), 2, "y");
});

check("errors are reported", () => {
  throws(() => compile("x := 1;"), /Undeclared variable: x/, "undeclared");
  throws(() => compile("VAR a : INT; A : INT; END_VAR"), /Duplicate declaration/, "duplicate");
  throws(() => compile("x := 1 + ;"), /Expected expression/, "syntax");

  const vm = new VirtualMachine("VAR x : INT; y : INT; END_VAR x := y / 0;");
  throws(() => vm.run(), /Division by zero/, "div by zero");
});

check("assignment compatibility is enforced at compile time", () => {
  throws(
    () => compile("VAR n : INT; END_VAR n := TRUE;"),
    /cannot assign BOOL to INT/,
    "BOOL to INT"
  );
  throws(
    () => compile("VAR b : BOOL; END_VAR b := 2;"),
    /cannot assign ANY_INT to BOOL/,
    "INT to BOOL"
  );
  throws(
    () => compile("VAR dt : DT; END_VAR dt := T#1s;"),
    /cannot assign TIME to DT/,
    "TIME to DT"
  );
});

check("step limit stops runaway execution", () => {
  const vm = new VirtualMachine("VAR x : INT; END_VAR x := 1; x := 2;");
  throws(() => vm.run({ maxSteps: 2 }), /Step limit \(2\) exceeded/);
});

// ------------------------------------------------------------ language

check("FOR / EXIT, WHILE, REPEAT, CASE, arrays and TIME literals", () => {
  const vm = new VirtualMachine(`
    VAR i : INT; s : INT; k : INT; c : INT; t : TIME;
        a : ARRAY [1..5] OF INT; END_VAR
    t := T#1m30s;
    FOR i := 1 TO 5 DO
      a[i] := i * i;
      IF i = 4 THEN EXIT; END_IF;
    END_FOR;
    WHILE k < 3 DO k := k + 1; END_WHILE;
    REPEAT s := s + a[1]; UNTIL s >= 3 END_REPEAT;
    CASE a[3] OF
      1, 2: c := 1;
      5..10: c := 2;
    ELSE
      c := 3;
    END_CASE;
  `);
  vm.run();
  equalList(vm.get("a"), [1, 4, 9, 16, 0], "a");
  equal(vm.get("i"), 4, "i");
  equal(vm.get("k"), 3, "k");
  equal(vm.get("s"), 3, "s");
  equal(vm.get("c"), 2, "c");
  equal(vm.get("t"), 90000, "t");
  throws(() => new VirtualMachine("VAR a : ARRAY [1..2] OF INT; END_VAR a[3] := 1;").run(),
    /out of bounds/, "bounds");
});

check("integer types wrap, STRING and standard functions", () => {
  const vm = new VirtualMachine(`
    PROGRAM Demo
    VAR s : SINT := 127; u : UINT; r : REAL; m : INT; n : INT; l : INT;
        g : INT; txt : STRING := 'ab'; len : INT; END_VAR
    s := s + 1;
    u := -1;
    r := SQRT(16) + ABS(-0.5);
    m := MIN(4, 2, 9);
    n := MAX(4, 2, 9);
    l := LIMIT(0, 120, 100);
    g := SEL(TRUE, 10, 20);
    txt := CONCAT(txt, '$'c', 'd');
    len := LEN(txt);
    END_PROGRAM
  `);
  vm.run();
  equal(vm.get("s"), -128, "SINT wrap");
  equal(vm.get("u"), 65535, "UINT wrap");
  equal(vm.get("r"), 4.5, "SQRT+ABS");
  equal(vm.get("m"), 2, "MIN");
  equal(vm.get("n"), 9, "MAX");
  equal(vm.get("l"), 100, "LIMIT");
  equal(vm.get("g"), 20, "SEL");
  equal(vm.get("txt"), "ab'cd", "CONCAT");
  equal(vm.get("len"), 5, "LEN");
  throws(() => compile("VAR x : INT; END_VAR x := NOPE(1);"), /Unknown function NOPE/);
  throws(() => compile("VAR x : INT; END_VAR x := MIN(1);"), /Wrong number of arguments/);
});

check("SR, XOR and & run the CMD_MONITOR example body", () => {
  const vm = new VirtualMachine(`
    VAR_INPUT AUTO_CMD, AUTO_MODE, MAN_CMD, MAN_CMD_CHK, FDBK, ACK : BOOL;
              T_CMD_MAX : TIME; END_VAR
    VAR_OUTPUT CMD, ALRM, DIFF : BOOL; END_VAR
    VAR CMD_TMR : TON; ALRM_FF : SR; END_VAR
    CMD := AUTO_CMD & AUTO_MODE OR MAN_CMD & NOT MAN_CMD_CHK & NOT AUTO_MODE;
    CMD_TMR(IN := CMD, PT := T_CMD_MAX);
    ALRM_FF(S1 := CMD_TMR.Q & NOT FDBK, R := ACK);
    ALRM := ALRM_FF.Q1;
    DIFF := AUTO_CMD XOR MAN_CMD;
  `);
  const io = { AUTO_CMD: true, AUTO_MODE: true, T_CMD_MAX: 500 };
  vm.scan(io, { now: 0 });
  equal(io.CMD, true, "CMD");
  equal(io.ALRM, false, "no alarm yet");
  equal(io.DIFF, true, "XOR");
  vm.scan(io, { now: 600 });
  equal(io.ALRM, true, "alarm after T_CMD_MAX");
  io.AUTO_CMD = false;
  io.ACK = true;
  vm.scan(io, { now: 700 });
  equal(io.ALRM, false, "ACK clears alarm once CMD dropped");
  throws(() => compile("VAR t : TON; END_VAR t(S1 := TRUE);"), /TON has no input S1/);
});

check("errors carry source lines", () => {
  let error = null;
  try { compile("VAR x : INT; END_VAR\nx := 1;\ny := 2;"); } catch (e) { error = e; }
  equal(error.line, 3, "compile error line");
  try { compile("VAR x : INT; END_VAR\n\nx := 1 +;"); } catch (e) { error = e; }
  equal(error.line, 3, "syntax error line");
});

// ------------------------------------------------- scheduler / debugger

const { Runtime, Protocol } = require("../engine-js/index");

function makeRuntime(extra) {
  const state = { time: 0, events: [] };
  const options = {
    clock: () => state.time,
    cycleTimeMs: 10,
    onEvent: event => state.events.push(event)
  };
  for (const key in extra) options[key] = extra[key];
  state.runtime = new Runtime(options);
  state.last = name => {
    for (let i = state.events.length - 1; i >= 0; i--) {
      if (state.events[i].evt === name) return state.events[i];
    }
    return null;
  };
  return state;
}

const DEBUG_SOURCE = [
  "VAR_INPUT start : BOOL; END_VAR",       // 1
  "VAR_OUTPUT lamp : BOOL; END_VAR",       // 2
  "VAR n : INT; END_VAR",                  // 3
  "n := n + 1;",                           // 4
  "",                                      // 5
  "IF start THEN",                         // 6
  "  lamp := TRUE;",                       // 7
  "END_IF;"                                // 8
].join("\n");

check("scheduler runs cycles on the injected clock and moves I/O", () => {
  const io = { start: true };
  const s = makeRuntime({ io });
  equal(s.runtime.load(DEBUG_SOURCE).ok, true, "compiled");
  s.runtime.run();
  s.runtime.tick();
  s.runtime.tick();                        // same instant: no second cycle
  equal(s.runtime.get("n"), 1, "one cycle");
  equal(io.lamp, true, "output written");
  s.time = 10;
  s.runtime.tick();
  equal(s.runtime.get("n"), 2, "next cycle after cycleTimeMs");
  equal(s.last("cycle").n, 2, "cycle event");
});

check("line breakpoints pause, step by statement and step out", () => {
  const s = makeRuntime({ io: { start: true } });
  s.runtime.load(DEBUG_SOURCE);
  equalList(s.runtime.setBreakpoints([5]), [6], "line without code moves to next statement");
  s.runtime.run();
  s.runtime.tick();
  equal(s.runtime.getState().state, "paused", "paused");
  equal(s.last("paused").line, 6, "at breakpoint");
  equal(s.last("paused").reason, "breakpoint", "reason");
  equal(s.last("vars").data.n, "1", "vars sent on pause");

  s.runtime.step();
  equal(s.last("paused").line, 7, "step into IF body");
  s.runtime.stepOut();
  equal(s.last("paused").line, null, "end of cycle");
  equal(s.runtime.get("lamp"), true, "cycle completed");

  s.runtime.step();
  equal(s.last("paused").line, 4, "step enters next cycle at first statement");
  s.runtime.setBreakpoints([]);
  s.time += 1000;                          // a long debugger pause is not an overrun
  s.runtime.run();
  s.runtime.tick();
  equal(s.runtime.getState().state, "running", "resumed");
  equal(s.runtime.get("n"), 2, "cycle finished after resume");
  equal(s.runtime.getState().stats.overruns, 0, "no overrun from debugging");
});

check("pause lands on a statement; instruction stepping works", () => {
  const s = makeRuntime({ budget: 3 });
  s.runtime.load(DEBUG_SOURCE);
  s.runtime.run();
  s.runtime.tick();                        // into the first instruction of line 4
  s.runtime.pause();
  for (let n = 0; n < 20 && s.runtime.getState().state === "running"; n++) s.runtime.tick();
  equal(s.last("paused").reason, "pause", "reason");
  equal(s.last("paused").line, 6, "next statement boundary");
  const pc = s.runtime.getState().pc;
  s.runtime.stepInstruction();
  equal(s.runtime.getState().pc, pc + 1, "one instruction");
});

check("budget slices a long cycle without changing the result", () => {
  const s = makeRuntime({ budget: 5 });
  s.runtime.load("VAR i : INT; sum : DINT; END_VAR FOR i := 1 TO 100 DO sum := sum + i; END_FOR;");
  s.runtime.run();
  let ticks = 0;
  while (s.runtime.get("sum") !== 5050 && ticks < 1000) {
    s.runtime.tick();
    ticks++;
  }
  equal(s.runtime.get("sum"), 5050, "sum");
  equal(ticks > 1, true, "needed several ticks");
});

check("watchdog and runtime errors report the line", () => {
  const s = makeRuntime({ watchdogSteps: 500 });
  s.runtime.load("VAR x : INT; END_VAR\nx := 1;\nWHILE TRUE DO\n  x := x + 1;\nEND_WHILE;");
  s.runtime.run();
  s.runtime.tick();
  equal(s.runtime.getState().state, "error", "state");
  equal(/Step limit/.test(s.last("error").msg), true, "watchdog message");

  s.runtime.load("VAR x : INT; y : INT; END_VAR\nx := 1;\ny := x / 0;");
  s.runtime.run();
  s.runtime.tick();
  equal(s.last("error").line, 3, "division error line");
});

check("write forces scalars, elements and FB fields", () => {
  const s = makeRuntime();
  s.runtime.load("VAR x : INT; a : ARRAY [0..2] OF BOOL; t : TON; END_VAR x := x;");
  s.runtime.write("x", 7.9);
  s.runtime.write("a[2]", "TRUE");
  s.runtime.write("t.PT", "T#250ms");
  equal(s.runtime.get("x"), 7, "x");
  equal(s.runtime.get("a[2]"), true, "a[2]");
  equal(s.runtime.get("t.PT"), 250, "t.PT");
  equal(s.runtime.vars()["t.PT"], "T#250ms", "display text");
  throws(() => s.runtime.write("t.nope", 1), /has no field/);
  throws(() => s.runtime.write("x", "abc"), /not a valid INT|Not a/);
});

check("protocol maps JSON commands to runtime events", () => {
  let time = 0;
  const sent = [];
  const runtime = new Runtime({ clock: () => time, cycleTimeMs: 10 });
  const protocol = new Protocol(runtime, text => sent.push(JSON.parse(text)));

  protocol.handle(JSON.stringify({ cmd: "load", src: "VAR x : INT; END_VAR\nx := x + 1;" }));
  equal(sent[sent.length - 1].evt, "compiled", "compiled");
  equal(sent[sent.length - 1].ok, true, "ok");
  protocol.handle(JSON.stringify({ cmd: "bp", lines: [2] }));
  equalList(sent[sent.length - 1].lines, [2], "breakpoints");
  protocol.handle(JSON.stringify({ cmd: "run" }));
  runtime.tick();
  const paused = sent.filter(e => e.evt === "paused");
  equal(paused[0].line, 2, "paused event");
  protocol.handle("{bad json");
  equal(sent[sent.length - 1].msg, "Invalid JSON", "bad json");
  protocol.handle(JSON.stringify({ cmd: "launchMissiles" }));
  equal(sent[sent.length - 1].msg, "Unknown command", "unknown cmd");
  protocol.handle(JSON.stringify({ cmd: "load", src: "x := ;" }));
  equal(sent[sent.length - 1].ok, false, "compile error reported");
  equal(sent[sent.length - 1].errors[0].line, 1, "compile error line");
});

log("");
log(passed + " passed, " + failed + " failed");

if (failed > 0) {
  throw new Error(failed + " smoke check(s) failed");
}
