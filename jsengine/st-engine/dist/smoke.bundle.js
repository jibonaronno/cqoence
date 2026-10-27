(function (root) {
"use strict";
var defs = [
  [function (module, exports, require) {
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

  }, {"../engine-js/compiler":1,"../engine-js/vm":10,"../engine-js/index":12}] /* test/smoke.js */,
  [function (module, exports, require) {
// Compiles an IEC 61131-3 Structured Text unit to flat bytecode.
//
// Storage model: every value lives in a JS array slot. Globals, program and
// function block instances, function locals, structs and arrays are arrays;
// standard FB instances are objects keyed by field name. A storage location
// is therefore (container, key), which is what ADDR / FIELD / INDEX build on
// the stack and LOADX / STOREX consume. VAR_IN_OUT parameters hold a
// reference { $ref, c, k } to the caller's location.
//
// Each instruction carries the source `line`; `stmt: true` marks the first
// instruction of a statement (line stepping and breakpoints stop there).

const { parse } = require("./parser");
const types = require("./types");
const stdlib = require("./stdlib");
const functions = require("./functions");
const LIMITS = require("./limits");
const image = require("./image");

const ARITHMETIC = { "+": "ADD", "-": "SUB", "*": "MUL", "/": "DIV", MOD: "MOD", "**": "POW" };
const COMPARISON = { "=": "EQ", "<>": "NE", "<": "LT", "<=": "LE", ">": "GT", ">=": "GE" };
const LOGICAL = { AND: true, OR: true, XOR: true };
const PARAM_SECTIONS = { VAR_INPUT: true, VAR_IN_OUT: true, VAR_OUTPUT: true };
const EN_ENO = { EN: true, ENO: true };
const ADDRESS_TYPES = { X: "BOOL", B: "BYTE", W: "WORD", D: "DWORD", L: "LWORD" };

const ANY_INT = { kind: "elem", name: "ANY_INT" };
const ANY_REAL = { kind: "elem", name: "ANY_REAL" };
const ELEM_CACHE = {};

function elem(name, length) {
  if (name === "ANY_INT") return ANY_INT;
  if (name === "ANY_REAL") return ANY_REAL;
  if (name === "STRING" || name === "WSTRING") {
    return { kind: "elem", name, length: length === undefined ? LIMITS.STRING_DEFAULT_LENGTH : length };
  }
  if (!ELEM_CACHE[name]) ELEM_CACHE[name] = { kind: "elem", name };
  return ELEM_CACHE[name];
}

function elemName(t) {
  if (!t) return null;
  if (t.kind === "elem" || t.kind === "subrange") return t.name;
  return null;
}

function isScalar(t) {
  return t.kind === "elem" || t.kind === "enum" || t.kind === "subrange";
}

function typeName(t) {
  if (t.alias) return t.alias;
  switch (t.kind) {
    case "elem":
      return t.length !== undefined && t.length !== LIMITS.STRING_DEFAULT_LENGTH ? `${t.name}[${t.length}]` : t.name;
    case "subrange": return `${t.name}(${t.lo}..${t.hi})`;
    case "array": return `ARRAY[${t.dims.map(d => d.lo + ".." + d.hi).join(",")}] OF ${typeName(t.elem)}`;
    default: return t.name;
  }
}

function located(message, line) {
  const error = new Error(line ? `${message} (line ${line})` : message);
  if (line) error.line = line;
  return error;
}

function compile(input) {
  const unit = typeof input === "string" ? parse(input) : input;

  const code = [];
  const rtTypes = [];
  const typeIds = new Map();
  const templates = [];
  const typeDecls = new Map();     // UPPER -> { decl, type, resolving }
  const enumValues = new Map();    // UPPER value name -> [{ type, number }]
  const stdfbTypes = {};
  const pous = [];
  const pouIndex = new Map();      // UPPER -> POU record
  const globals = { vars: [], index: new Map() };
  const addresses = new Map();
  const instances = [];
  const tasks = [];

  let ctx = null;                  // { pou, loops, returns } while compiling a POU body
  let currentLine = null;
  let pendingStatement = false;

  // ------------------------------------------------------------- emitting

  function emit(op, arg) {
    const instruction = arg === undefined ? { op } : { op, arg };
    instruction.line = currentLine;
    if (pendingStatement) {
      instruction.stmt = true;
      pendingStatement = false;
    }
    code.push(instruction);
    return code.length - 1;
  }

  function markStatement(line) {
    currentLine = line;
    pendingStatement = true;
  }

  function withLine(line, body) {
    try {
      return body();
    } catch (error) {
      if (error.line === undefined && line) {
        error.line = line;
        error.message += ` (line ${line})`;
      }
      throw error;
    }
  }

  function addTemplate(value) {
    templates.push(value);
    return templates.length - 1;
  }

  function typeId(t) {
    if (typeIds.has(t)) return typeIds.get(t);
    const id = rtTypes.length;
    typeIds.set(t, id);
    rtTypes.push(null);
    let desc;
    switch (t.kind) {
      case "elem":
        desc = { k: "e", n: t.name };
        if (t.length !== undefined) desc.len = t.length;
        break;
      case "enum": desc = { k: "en", n: t.name, names: t.values, nums: t.numbers }; break;
      case "subrange": desc = { k: "sr", n: t.name, lo: t.lo, hi: t.hi }; break;
      case "array": desc = { k: "a", dims: t.dims.map(d => [d.lo, d.size]), e: typeId(t.elem), size: t.size }; break;
      case "struct": desc = { k: "st", n: t.name, f: t.fields.map(f => ({ n: f.name, t: typeId(f.type) })) }; break;
      case "fb": desc = { k: "fb", n: t.name, pou: t.pou.index }; break;
      case "stdfb": desc = { k: "sfb", n: t.name }; break;
      default: throw new Error(`Internal: no runtime type for ${t.kind}`);
    }
    desc.d = typeName(t);
    rtTypes[id] = desc;
    return id;
  }

  // ---------------------------------------------------------------- types

  function constInt(node, what) {
    const c = constEval(node);
    if (!c || typeof c.value !== "number" || !Number.isInteger(c.value)) {
      throw located(`${what} must be a constant integer`, node.line);
    }
    return c.value;
  }

  function resolveTypeRef(ref) {
    switch (ref.kind) {
      case "named": return namedType(ref);
      case "array": {
        if (ref.dims.length > LIMITS.ARRAY_MAX_DIMENSIONS) throw located("Too many array dimensions", ref.line);
        const dims = ref.dims.map(d => {
          const lo = constInt(d.lo, "Array bound");
          const hi = constInt(d.hi, "Array bound");
          if (hi < lo) throw located(`Invalid array bounds [${lo}..${hi}]`, ref.line);
          return { lo, hi, size: hi - lo + 1 };
        });
        const size = dims.reduce((n, d) => n * d.size, 1);
        if (size > LIMITS.ARRAY_MAX_ELEMENTS) throw located(`Array exceeds ${LIMITS.ARRAY_MAX_ELEMENTS} elements`, ref.line);
        return { kind: "array", dims, elem: resolveTypeRef(ref.of), size };
      }
      case "struct": {
        const t = { kind: "struct", name: "STRUCT", fields: [], index: new Map() };
        for (const decl of ref.fields) {
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            if (t.index.has(upper)) throw located(`Duplicate field ${name}`, decl.line);
            const type = resolveTypeRef(decl.typeRef);
            if (type.kind === "fb" || type.kind === "stdfb") {
              throw located("Function block instances are not supported in STRUCT", decl.line);
            }
            t.index.set(upper, t.fields.length);
            t.fields.push({ name, type, init: decl.init, line: decl.line });
          }
        }
        return t;
      }
      case "enum": {
        const t = { kind: "enum", name: "ENUM", values: [], numbers: [] };
        let next = 0;
        for (const v of ref.values) {
          const number = v.value ? constInt(v.value, "Enumeration value") : next;
          if (t.values.indexOf(v.name) !== -1) throw located(`Duplicate enumeration value ${v.name}`, ref.line);
          t.values.push(v.name);
          t.numbers.push(number);
          next = number + 1;
          const upper = v.name.toUpperCase();
          if (!enumValues.has(upper)) enumValues.set(upper, []);
          enumValues.get(upper).push({ type: t, number });
        }
        t.init = t.numbers[0];
        return t;
      }
      case "subrange": {
        const base = types.canonicalType(ref.name);
        if (!types.isInteger(base)) throw located(`Subrange base must be an integer type, not ${ref.name}`, ref.line);
        const lo = constInt(ref.lo, "Subrange limit");
        const hi = constInt(ref.hi, "Subrange limit");
        if (hi < lo) throw located(`Invalid subrange ${lo}..${hi}`, ref.line);
        return { kind: "subrange", name: base, lo, hi, init: lo };
      }
    }
    throw located(`Unsupported type form ${ref.kind}`, ref.line);
  }

  function namedType(ref) {
    const name = types.canonicalType(ref.name);
    if (name === "STRING" || name === "WSTRING") {
      const length = ref.length ? constInt(ref.length, "String length") : undefined;
      if (length !== undefined && (length < 1 || length > LIMITS.STRING_MAX_LENGTH)) {
        throw located(`String length must be 1..${LIMITS.STRING_MAX_LENGTH}`, ref.line);
      }
      return elem(name, length);
    }
    if (types.isElementaryType(name)) return elem(name);
    if (typeDecls.has(name)) return resolveDeclaredType(name);
    if (stdlib.isFunctionBlock(name)) {
      if (!stdfbTypes[name]) stdfbTypes[name] = { kind: "stdfb", name };
      return stdfbTypes[name];
    }
    const pou = pouIndex.get(name);
    if (pou && pou.kind === "FUNCTION_BLOCK") return pou.fbType;
    if (pou) throw located(`${pou.kind} ${pou.name} cannot be used as a data type`, ref.line);
    throw located(`Unknown type: ${ref.name}`, ref.line);
  }

  function resolveDeclaredType(upper) {
    const entry = typeDecls.get(upper);
    if (entry.type) return entry.type;
    if (entry.resolving) throw located(`Recursive type definition ${entry.decl.name}`, entry.decl.line);
    entry.resolving = true;
    const decl = entry.decl;
    let t = withLine(decl.line, () => resolveTypeRef(decl.typeRef));
    if (decl.typeRef.kind === "struct" || decl.typeRef.kind === "enum") t.name = decl.name;
    else t = Object.assign({}, t, { alias: decl.name });
    entry.type = t;
    if (decl.init) t.init = withLine(decl.line, () => initValue(decl.init, t));
    entry.resolving = false;
    return t;
  }

  // ------------------------------------------------------- initial values

  function defaultTemplate(t) {
    if (t.init !== undefined) return t.init;
    switch (t.kind) {
      case "elem": return types.defaultValue(t.name);
      case "enum": return t.numbers[0];
      case "subrange": return t.lo;
      case "array": {
        const element = defaultTemplate(t.elem);
        const items = new Array(t.size);
        for (let i = 0; i < t.size; i++) items[i] = element;
        return items;
      }
      case "struct":
        return t.fields.map(f => (f.init ? withLine(f.line, () => initValue(f.init, f.type)) : defaultTemplate(f.type)));
      case "fb": return pouTemplate(t.pou);
      case "stdfb": return { $fb: t.name };
    }
    throw new Error(`Internal: no default for ${t.kind}`);
  }

  function initValue(init, t) {
    if (init.type === "ArrayInit") {
      if (t.kind !== "array") throw located(`Array initializer used for ${typeName(t)}`, init.line);
      const items = defaultTemplate(t).slice();
      let i = 0;
      for (const item of init.items) {
        const value = item.value ? initValue(item.value, t.elem) : defaultTemplate(t.elem);
        for (let n = 0; n < item.count; n++) {
          if (i >= t.size) throw located("Too many initial values for array", init.line);
          items[i++] = value;
        }
      }
      return items;
    }
    if (init.type === "StructInit") {
      if (t.kind === "struct") {
        const fields = defaultTemplate(t).slice();
        for (const f of init.fields) {
          const i = t.index.get(f.name.toUpperCase());
          if (i === undefined) throw located(`${typeName(t)} has no field ${f.name}`, init.line);
          fields[i] = initValue(f.value, t.fields[i].type);
        }
        return fields;
      }
      if (t.kind === "fb") {
        const vars = pouTemplate(t.pou).slice();
        for (const f of init.fields) {
          const v = t.pou.varIndex.get(f.name.toUpperCase());
          if (!v || v.alias || v.ref) throw located(`${t.name} has no initializable member ${f.name}`, init.line);
          vars[v.slot] = initValue(f.value, v.type);
        }
        return vars;
      }
      if (t.kind === "stdfb") {
        const marker = { $fb: t.name, init: {} };
        for (const f of init.fields) {
          const upper = f.name.toUpperCase();
          const ft = stdlib.fieldType(t.name, upper, "inputs");
          if (!ft) throw located(`${t.name} has no input ${f.name}`, init.line);
          marker.init[upper] = initValue(f.value, elem(ft));
        }
        return marker;
      }
      throw located(`Structure initializer used for ${typeName(t)}`, init.line);
    }
    const c = constEval(boolLiteral(t, init));
    if (!c) throw located("Initial value must be a constant expression", init.line);
    return constTo(c, t, init.line);
  }

  function constTo(c, t, line) {
    if (t.kind === "enum") {
      if (c.type !== t) throw located(`Value is not of enumeration ${typeName(t)}`, line);
      return c.value;
    }
    if (t.kind === "elem" || t.kind === "subrange") {
      const source = elemName(c.type);
      if (types.isStringType(t.name) !== (source !== null && types.isStringType(source))) {
        throw located(`Cannot initialize ${typeName(t)} with this value`, line);
      }
      if (t.name === "BOOL" && source !== "BOOL") {
        throw located(`Cannot initialize BOOL with ${typeName(c.type)} (use TRUE, FALSE, 0 or 1)`, line);
      }
      const value = types.coerce(c.value, t.name, t.length);
      if (t.kind === "subrange" && (value < t.lo || value > t.hi)) {
        throw located(`Value ${value} outside subrange ${t.lo}..${t.hi}`, line);
      }
      return value;
    }
    throw located(`Cannot initialize ${typeName(t)} with a single value`, line);
  }

  // Compile-time evaluation; returns { value, type } or null.
  function constEval(node) {
    switch (node.type) {
      case "Literal": {
        const t = literalType(node);
        return { value: literalValue(node, t), type: t };
      }
      case "EnumLiteral": {
        const r = enumLiteral(node);
        return { value: r.number, type: r.type };
      }
      case "Identifier": {
        const d = lookup(node.name);
        if (!d) return null;
        if (d.enumValue) return { value: d.enumValue.number, type: d.enumValue.type };
        if (d.constValue !== undefined && isScalar(d.type)) return { value: d.constValue, type: d.type };
        return null;
      }
      case "Unary": {
        const a = constEval(node.argument);
        if (!a) return null;
        if (node.operator === "+") return a;
        if (node.operator === "-") return { value: -a.value, type: a.type };
        const n = elemName(a.type);
        if (n === "BOOL") return { value: !a.value, type: a.type };
        if (n && (types.isInteger(n) || n === "ANY_INT")) {
          return { value: types.bitNot(a.value, functions.concrete(n)), type: a.type };
        }
        return null;
      }
      case "Binary": {
        const l = constEval(node.left);
        const r = constEval(node.right);
        if (!l || !r) return null;
        const ln = elemName(l.type);
        const rn = elemName(r.type);
        const op = node.operator;
        if (COMPARISON[op]) {
          const map = { EQ: l.value === r.value, NE: l.value !== r.value, LT: l.value < r.value,
            LE: l.value <= r.value, GT: l.value > r.value, GE: l.value >= r.value };
          return { value: map[COMPARISON[op]], type: elem("BOOL") };
        }
        if (!ln || !rn) return null;
        if (LOGICAL[op]) {
          if (ln === "BOOL" && rn === "BOOL") return { value: types.bitwise(op, l.value, r.value, "BOOL"), type: elem("BOOL") };
          const t = functions.commonType(ln, rn);
          return { value: types.bitwise(op, l.value, r.value, functions.concrete(t)), type: elem(t) };
        }
        if (!ARITHMETIC[op] || !functions.isNumLike(ln) || !functions.isNumLike(rn)) return null;
        const t = op === "**" ? "LREAL" : functions.commonType(ln, rn);
        let value;
        switch (op) {
          case "+": value = l.value + r.value; break;
          case "-": value = l.value - r.value; break;
          case "*": value = l.value * r.value; break;
          case "**": value = Math.pow(l.value, r.value); break;
          default:
            if (r.value === 0) throw located("Division by zero in constant expression", node.line);
            value = op === "MOD" ? l.value % r.value
              : functions.isIntLike(t) ? Math.trunc(l.value / r.value) : l.value / r.value;
        }
        return { value, type: elem(t) };
      }
    }
    return null;
  }

  function literalType(node) {
    if (!node.typed) return elem(node.litType);
    const name = types.canonicalType(node.litType);
    if (!types.isElementaryType(name)) throw located(`Invalid typed literal ${node.litType}#`, node.line);
    if (types.isStringType(name) !== (typeof node.value === "string")) {
      throw located(`Invalid ${name} literal`, node.line);
    }
    if (typeof node.value === "number" && !Number.isInteger(node.value) && !types.isReal(name)) {
      throw located(`${name} literal must be an integer`, node.line);
    }
    return elem(name);
  }

  function literalValue(node, t) {
    return node.typed ? types.coerce(node.value, t.name, t.length) : node.value;
  }

  function enumLiteral(node) {
    const upper = node.typeName.toUpperCase();
    const t = typeDecls.has(upper) ? resolveDeclaredType(upper) : null;
    if (!t || t.kind !== "enum") throw located(`${node.typeName} is not an enumeration type`, node.line);
    const i = t.values.map(v => v.toUpperCase()).indexOf(node.name.toUpperCase());
    if (i === -1) throw located(`${node.typeName} has no value ${node.name}`, node.line);
    return { type: t, number: t.numbers[i] };
  }

  // ------------------------------------------------------------ variables

  function lookup(name) {
    const upper = name.toUpperCase();
    if (ctx && ctx.pou) {
      const v = ctx.pou.varIndex.get(upper);
      if (v) return v.alias ? globalDesc(v.alias, v.constant) : localDesc(v);
    }
    const g = globals.index.get(upper);
    if (g) return globalDesc(g, false);
    const values = enumValues.get(upper);
    if (values) {
      if (values.length > 1) throw new Error(`Enumeration value ${name} is ambiguous; write Type#${name}`);
      return { enumValue: values[0] };
    }
    return null;
  }

  function localDesc(v) {
    return { scope: "S", slot: v.slot, type: v.type, ref: Boolean(v.ref), constant: Boolean(v.constant),
      constValue: v.constValue, name: v.name };
  }

  function globalDesc(g, constant) {
    return { scope: "G", slot: g.slot, type: g.type, ref: false, constant: Boolean(g.constant || constant),
      constValue: g.constValue, name: g.name };
  }

  function addressVar(address, declaredType, line) {
    const existing = addresses.get(address);
    if (existing) {
      if (declaredType && typeName(declaredType) !== typeName(existing.type)) {
        throw located(`${address} expects ${typeName(existing.type)}, got ${typeName(declaredType)}`, line);
      }
      return existing;
    }
    const t = declaredType || elem(ADDRESS_TYPES[address[2]]);
    if (t.kind !== "elem") throw located(`${address} must have an elementary type`, line);
    let info;
    try {
      info = image.parseAddress(address);
    } catch (error) {
      throw located(error.message, line);
    }
    if (!image.fits(info.size, t.name)) throw located(`${address} cannot hold ${typeName(t)}`, line);
    const g = { name: address, type: t, slot: globals.vars.length, section: "ADDRESS", address, line, template: defaultTemplate(t) };
    globals.vars.push(g);
    globals.index.set(address, g);
    addresses.set(address, g);
    return g;
  }

  function declareGlobal(name, t, qualifiers, init, line) {
    const upper = name.toUpperCase();
    if (globals.index.has(upper)) throw located(`Duplicate global ${name}`, line);
    const g = {
      name, type: t, slot: globals.vars.length, section: "VAR_GLOBAL", line,
      constant: qualifiers.constant, retain: qualifiers.retain, persistent: qualifiers.persistent
    };
    g.template = init ? withLine(line, () => initValue(init, t)) : defaultTemplate(t);
    if (g.constant && isScalar(t)) g.constValue = g.template;
    globals.vars.push(g);
    globals.index.set(upper, g);
    return g;
  }

  function declareGlobalBlock(block) {
    for (const decl of block.decls) {
      for (const name of decl.names) {
        withLine(decl.line, () => {
          const t = resolveTypeRef(decl.typeRef);
          if (decl.location) {
            if (globals.index.has(name.toUpperCase())) throw new Error(`Duplicate global ${name}`);
            globals.index.set(name.toUpperCase(), addressVar(decl.location, t, decl.line));
          } else {
            declareGlobal(name, t, block.qualifiers, decl.init, decl.line);
          }
        });
      }
    }
  }

  // ---------------------------------------------------------------- POUs

  function registerPou(node) {
    const upper = node.name.toUpperCase();
    if (pouIndex.has(upper) || typeDecls.has(upper) || types.isElementaryType(upper) ||
        stdlib.isFunctionBlock(upper) || functions.isStandardFunction(upper)) {
      throw located(`Name ${node.name} is already defined`, node.line);
    }
    const rec = {
      name: node.name, kind: node.kind, node, index: pous.length,
      vars: [], varIndex: new Map(), positional: [], slotCount: 0,
      state: "new", templateArr: null, templateId: -1, entry: -1, returnType: null
    };
    if (node.kind !== "FUNCTION") rec.fbType = { kind: "fb", name: node.name, pou: rec };
    pous.push(rec);
    pouIndex.set(upper, rec);
  }

  function addVar(rec, v) {
    const upper = v.name.toUpperCase();
    if (rec.varIndex.has(upper)) throw new Error(`Duplicate declaration of ${v.name}`);
    if (!v.alias) v.slot = rec.slotCount++;
    rec.vars.push(v);
    rec.varIndex.set(upper, v);
    return v;
  }

  function addHidden(rec, t) {
    const v = addVar(rec, { name: `$tmp${rec.slotCount}`, type: t, section: "VAR", hidden: true });
    rec.templateArr.push(defaultTemplate(t));
    return localDesc(v);
  }

  function layout(rec) {
    if (rec.state === "done") return;
    if (rec.state === "busy") throw located(`${rec.name} contains an instance of itself`, rec.node.line);
    rec.state = "busy";
    const saved = ctx;
    ctx = { pou: rec };
    const node = rec.node;

    if (rec.kind === "FUNCTION" && node.returnType) {
      rec.returnType = withLine(node.line, () => resolveTypeRef(node.returnType));
      if (!isScalar(rec.returnType) && rec.returnType.kind !== "array" && rec.returnType.kind !== "struct") {
        throw located("A FUNCTION cannot return a function block", node.line);
      }
      addVar(rec, { name: rec.name, type: rec.returnType, section: "RETURN", template: defaultTemplate(rec.returnType) });
    }

    for (const block of node.varBlocks) {
      const section = block.section;
      const q = block.qualifiers;
      if (section === "VAR_GLOBAL" && rec.kind !== "PROGRAM") {
        throw located(`VAR_GLOBAL is not allowed in a ${rec.kind}`, block.line);
      }
      if (rec.kind === "FUNCTION" && (q.retain || q.persistent)) {
        throw located("RETAIN / PERSISTENT are not allowed in a FUNCTION", block.line);
      }
      if (section === "VAR_GLOBAL") {
        declareGlobalBlock(block);
        continue;
      }
      for (const decl of block.decls) {
        for (const name of decl.names) withLine(decl.line, () => declareVar(rec, section, q, decl, name));
      }
    }
    if (rec.kind !== "PROGRAM") {
      enableVar(rec, "EN", "VAR_INPUT");
      enableVar(rec, "ENO", "VAR_OUTPUT");
    }

    rec.templateArr = rec.vars.filter(v => !v.alias).map(v => v.template);
    rec.templateId = addTemplate(rec.templateArr);
    rec.positional = rec.vars.filter(v => (v.section === "VAR_INPUT" || v.section === "VAR_IN_OUT") && !EN_ENO[v.name.toUpperCase()]);
    ctx = saved;
    rec.state = "done";
  }

  function declareVar(rec, section, q, decl, name) {
    if (section === "VAR_EXTERNAL") {
      const g = globals.index.get(name.toUpperCase());
      if (!g) throw new Error(`VAR_EXTERNAL ${name} has no matching VAR_GLOBAL`);
      const t = resolveTypeRef(decl.typeRef);
      if (typeName(t) !== typeName(g.type)) {
        throw new Error(`VAR_EXTERNAL ${name} expects ${typeName(g.type)}, got ${typeName(t)}`);
      }
      addVar(rec, { name, type: g.type, section, alias: g, constant: q.constant });
      return;
    }
    const t = resolveTypeRef(decl.typeRef);
    if (decl.location) {
      if (rec.kind !== "PROGRAM") throw new Error(`AT is not allowed in a ${rec.kind}`);
      addVar(rec, { name, type: t, section, alias: addressVar(decl.location, t, decl.line) });
      return;
    }
    if (t.kind === "fb" && t.pou.kind === "PROGRAM") throw new Error("A PROGRAM cannot be instantiated inside a POU");
    if (rec.kind === "FUNCTION" && (t.kind === "fb" || t.kind === "stdfb")) {
      throw new Error("Function block instances are not allowed in a FUNCTION");
    }
    const ref = section === "VAR_IN_OUT" && rec.kind !== "PROGRAM";
    const v = {
      name, type: t, section, ref, constant: q.constant, retain: q.retain, persistent: q.persistent, line: decl.line
    };
    if (ref && decl.init) throw new Error("VAR_IN_OUT cannot have an initial value");
    v.template = ref ? null : decl.init ? initValue(decl.init, t) : defaultTemplate(t);
    if (q.constant && isScalar(t)) v.constValue = v.template;
    addVar(rec, v);
  }

  // EN / ENO of a FUNCTION or FUNCTION_BLOCK: implicit unless declared. Both
  // start TRUE; the body only runs with EN = TRUE, and a call with EN = FALSE
  // skips the body and sets ENO = FALSE at the call site.
  function enableVar(rec, name, section) {
    const v = rec.varIndex.get(name);
    if (!v) {
      addVar(rec, { name, type: elem("BOOL"), section, implicit: true, template: true });
      return;
    }
    if (v.section !== section || elemName(v.type) !== "BOOL" || v.constant) {
      throw located(`${name} must be declared as ${section} ${name} : BOOL`, v.line || rec.node.line);
    }
    v.template = true;
  }

  function pouTemplate(rec) {
    layout(rec);
    return rec.templateArr;
  }

  // ------------------------------------------------------- code: values

  function emitLoad(d) {
    if (d.scope === "G") emit("LOAD_G", d.slot);
    else emit(d.ref ? "LOAD_REF" : "LOAD", d.slot);
  }

  function emitStore(d) {
    const t = typeId(d.type);
    if (d.scope === "G") emit("STORE_G", { s: d.slot, t });
    else emit(d.ref ? "STORE_REF" : "STORE", { s: d.slot, t });
  }

  function variable(name, line) {
    const d = lookup(name);
    if (d) return d;
    if (pouIndex.has(name.toUpperCase()) || functions.isStandardFunction(name)) {
      throw located(`${name} is a POU, not a variable`, line);
    }
    throw located(`Undeclared variable: ${name}`, line);
  }

  function checkWritable(constant, name, line) {
    if (constant) throw located(`Cannot assign to constant ${name}`, line);
  }

  function checkAssignable(t, line) {
    if (t.kind === "fb" || t.kind === "stdfb") throw located("Cannot assign to a function block instance", line);
  }

  function sameDims(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].lo !== b[i].lo || a[i].hi !== b[i].hi) return false;
    }
    return true;
  }

  function canAssignType(target, source) {
    if (target === source) return true;

    if (target.kind === "enum") return source.kind === "enum" && source === target;

    if (target.kind === "elem" || target.kind === "subrange") {
      const to = target.name;
      const from = elemName(source);
      return from !== null && types.canAssignImplicit(to, from);
    }

    if (target.kind === "array") {
      return source.kind === "array" && sameDims(target.dims, source.dims) && canAssignType(target.elem, source.elem);
    }

    if (target.kind === "struct") {
      if (source.kind !== "struct" || target.fields.length !== source.fields.length) return false;
      for (let i = 0; i < target.fields.length; i++) {
        if (target.fields[i].name.toUpperCase() !== source.fields[i].name.toUpperCase()) return false;
        if (!canAssignType(target.fields[i].type, source.fields[i].type)) return false;
      }
      return true;
    }

    return false;
  }

  function checkTypeAssignable(target, source, line, where) {
    if (canAssignType(target, source)) return;
    const prefix = where ? `${where}: ` : "";
    throw located(`${prefix}cannot assign ${typeName(source)} to ${typeName(target)}`, line);
  }

  function checkCallTypeAssignable(target, source, line, where) {
    if (canAssignType(target, source)) return;
    throw located(`${where} expects ${typeName(target)}, got ${typeName(source)}`, line);
  }

  // IEC 61131-3 Ed.2 2.2.1: the integer literals 0 and 1 also represent Boolean
  // data. Where a BOOL is expected (assignment, argument, initial value) an untyped
  // 0 or 1 becomes FALSE or TRUE; anywhere else it stays an integer.
  function boolLiteral(targetType, node) {
    if (elemName(targetType) !== "BOOL" || !node || node.type !== "Literal" || node.typed ||
        node.litType !== "ANY_INT" || (node.value !== 0 && node.value !== 1)) return node;
    return Object.assign({}, node, { value: node.value === 1, litType: "BOOL" });
  }

  function compileValueFor(targetType, valueNode, line, where) {
    valueNode = boolLiteral(targetType, valueNode);
    const sourceType = compileExpr(valueNode);
    checkTypeAssignable(targetType, sourceType, line, where);
    return sourceType;
  }

  function compileValueForCall(targetType, valueNode, line, where) {
    valueNode = boolLiteral(targetType, valueNode);
    const sourceType = compileExpr(valueNode);
    checkCallTypeAssignable(targetType, sourceType, line, where);
    return sourceType;
  }

  function compileExpr(node) {
    switch (node.type) {
      case "Literal": {
        const t = literalType(node);
        emit("PUSH", literalValue(node, t));
        return t;
      }
      case "EnumLiteral": {
        const r = enumLiteral(node);
        emit("PUSH", r.number);
        return r.type;
      }
      case "Identifier": {
        const d = variable(node.name, node.line);
        if (d.enumValue) {
          emit("PUSH", d.enumValue.number);
          return d.enumValue.type;
        }
        if (d.type.kind === "fb" || d.type.kind === "stdfb") {
          throw located(`Function block instance ${node.name} cannot be used as a value`, node.line);
        }
        if (d.constValue !== undefined && isScalar(d.type)) emit("PUSH", d.constValue);
        else emitLoad(d);
        return d.type;
      }
      case "Address": {
        const g = addressVar(node.address, null, node.line);
        emit("LOAD_G", g.slot);
        return g.type;
      }
      case "Member": case "Index": {
        const a = compileAddress(node);
        if (a.type.kind === "fb" || a.type.kind === "stdfb") {
          throw located(`Function block instance ${a.name} cannot be used as a value`, node.line);
        }
        emit("LOADX");
        return a.type;
      }
      case "Call": return compileCall(node, true);
      case "Unary": return compileUnary(node);
      case "Binary": return compileBinary(node);
    }
    throw located(`Cannot compile expression ${node.type}`, node.line);
  }

  function compileUnary(node) {
    const t = compileExpr(node.argument);
    const n = elemName(t);
    if (node.operator === "+") return t;
    if (node.operator === "-") {
      if (!n || !(functions.isNumLike(n) || n === "TIME")) {
        throw located(`Unary - is not defined for ${typeName(t)}`, node.line);
      }
      emit("NEG");
      return t;
    }
    if (n === "BOOL") {
      emit("NOT");
      return t;
    }
    if (n && functions.isIntLike(n)) {
      emit("BNOT", functions.concrete(n));
      return t;
    }
    throw located(`NOT is not defined for ${typeName(t)}`, node.line);
  }

  function compileBinary(node) {
    const op = node.operator;
    const lt = compileExpr(node.left);
    const rt = compileExpr(node.right);
    const ln = elemName(lt);
    const rn = elemName(rt);
    if (COMPARISON[op]) {
      emit(COMPARISON[op]);
      return elem("BOOL");
    }
    if (LOGICAL[op]) {
      if (ln === "BOOL" && rn === "BOOL") {
        emit(op);
        return elem("BOOL");
      }
      if (ln && rn && functions.isIntLike(ln) && functions.isIntLike(rn)) {
        const t = functions.commonType(ln, rn);
        emit("BIT", { op, t: functions.concrete(t) });
        return elem(t);
      }
      throw located(`${op} is not defined for ${typeName(lt)} and ${typeName(rt)}`, node.line);
    }
    const result = arithmeticType(op, lt, rt, node.line);
    let opcode = ARITHMETIC[op];
    if (op === "/" && (functions.isIntLike(result) || result === "TIME")) opcode = "IDIV";
    emit(opcode);
    return elem(result);
  }

  const TIME_LIKE = { TIME: true, TOD: true, DT: true, DATE: true };

  function arithmeticType(op, lt, rt, line) {
    const a = elemName(lt);
    const b = elemName(rt);
    const fail = () => located(`Operator ${op} is not defined for ${typeName(lt)} and ${typeName(rt)}`, line);
    if (!a || !b) throw fail();
    if (TIME_LIKE[a] || TIME_LIKE[b]) {
      if (op === "+") {
        if (a === "TIME" && b === "TIME") return "TIME";
        if ((a === "TOD" || a === "DT") && b === "TIME") return a;
        if (a === "TIME" && (b === "TOD" || b === "DT")) return b;
      } else if (op === "-") {
        if (a === b) return "TIME";
        if (b === "TIME" && (a === "TOD" || a === "DT")) return a;
      } else if (op === "*") {
        if (a === "TIME" && functions.isNumLike(b)) return "TIME";
        if (b === "TIME" && functions.isNumLike(a)) return "TIME";
      } else if (op === "/" && a === "TIME" && functions.isNumLike(b)) {
        return "TIME";
      }
      throw fail();
    }
    if (!functions.isNumLike(a) || !functions.isNumLike(b)) throw fail();
    if (op === "**") return types.isReal(a) ? a : "LREAL";
    if (op === "MOD" && (!functions.isIntLike(a) || !functions.isIntLike(b))) throw fail();
    return functions.commonType(a, b);
  }

  // Pushes (container, key) for a variable reference.
  function compileAddress(node) {
    switch (node.type) {
      case "Identifier": {
        const d = variable(node.name, node.line);
        if (d.enumValue) throw located(`${node.name} is not a variable`, node.line);
        if (d.scope === "G") emit("ADDR_G", d.slot);
        else emit(d.ref ? "ADDR_REF" : "ADDR", d.slot);
        return { type: d.type, constant: d.constant, name: d.name };
      }
      case "Address": {
        const g = addressVar(node.address, null, node.line);
        emit("ADDR_G", g.slot);
        return { type: g.type, constant: false, name: node.address };
      }
      case "Member": {
        const base = compileAddress(node.object);
        const t = base.type;
        const upper = node.property.toUpperCase();
        const name = `${base.name}.${node.property}`;
        if (t.kind === "struct") {
          const i = t.index.get(upper);
          if (i === undefined) throw located(`${typeName(t)} has no field ${node.property}`, node.line);
          emit("FIELD", i);
          return { type: t.fields[i].type, constant: base.constant, name };
        }
        if (t.kind === "fb") {
          layout(t.pou);
          const v = t.pou.varIndex.get(upper);
          if (!v || v.hidden || v.alias) throw located(`${t.name} has no member ${node.property}`, node.line);
          if (v.section !== "VAR_INPUT" && v.section !== "VAR_OUTPUT") {
            throw located(`${t.name}.${v.name} is not accessible from outside`, node.line);
          }
          emit("FIELD", v.slot);
          return { type: v.type, constant: base.constant, name };
        }
        if (t.kind === "stdfb") {
          const ft = stdlib.fieldType(t.name, upper);
          if (!ft) throw located(`${t.name} has no member ${node.property}`, node.line);
          emit("FIELD", upper);
          return { type: elem(ft), constant: base.constant, name };
        }
        throw located(`${base.name} is not a structure or function block`, node.line);
      }
      case "Index": {
        const base = compileAddress(node.object);
        const t = base.type;
        if (t.kind !== "array") throw located(`${base.name} is not an array`, node.line);
        if (node.indices.length !== t.dims.length) {
          throw located(`${base.name} needs ${t.dims.length} index value(s)`, node.line);
        }
        for (const index of node.indices) {
          const n = elemName(compileExpr(index));
          if (!n || !functions.isIntLike(n)) throw located("Array index must be an integer", node.line);
        }
        emit("INDEX", t.dims.map(d => [d.lo, d.size]));
        return { type: t.elem, constant: base.constant, name: `${base.name}[]` };
      }
    }
    throw located("Expression is not a variable", node.line);
  }

  // ------------------------------------------------------- code: calls

  function compileCall(call, wantValue) {
    const callee = call.callee;
    if (callee.type === "Identifier") {
      const upper = callee.name.toUpperCase();
      const d = lookup(callee.name);
      const instance = d && !d.enumValue && (d.type.kind === "fb" || d.type.kind === "stdfb");
      if (!instance) {
        const rec = pouIndex.get(upper);
        if (rec && rec.kind === "FUNCTION") return compileUserFunction(rec, call, wantValue);
        if (!rec && functions.isStandardFunction(upper)) {
          const t = compileStdFunction(upper, call);
          if (!wantValue) emit("POP");
          return wantValue ? t : null;
        }
        if (rec || stdlib.isFunctionBlock(upper)) {
          throw located(`${callee.name} is a type; declare an instance and call that`, call.line);
        }
        throw located(d ? `${callee.name} is not callable` : `Unknown function ${callee.name}`, call.line);
      }
    }
    if (wantValue) throw located("A function block call cannot be used as a value", call.line);
    compileFbCall(call);
    return null;
  }

  function parameterList(vars) {
    return vars.map(v => v.name).join(", ");
  }

  function calleeName(node) {
    switch (node.type) {
      case "Identifier": return node.name;
      case "Member": return `${calleeName(node.object)}.${node.property}`;
      case "Index": return `${calleeName(node.object)}[]`;
    }
    return "?";
  }

  // Takes EN (and, for standard functions, ENO) out of the argument list.
  // User POUs and standard FBs keep ENO as an ordinary output.
  function takeEnEno(call, owner, withEno) {
    // Table 19a: EN / ENO need the formal invocation (every argument named).
    if (call.args.some(a => a.name !== null && EN_ENO[a.name.toUpperCase()]) && call.args.some(a => a.name === null)) {
      throw located(`EN / ENO need a formal call to ${owner}: name every argument (name := value)`, call.line);
    }
    let en = null;
    let eno = null;
    const args = [];
    for (const arg of call.args) {
      const upper = arg.name === null ? null : arg.name.toUpperCase();
      if (upper === "EN") {
        if (en) throw located(`Parameter EN is assigned more than once in call to ${owner}`, call.line);
        if (arg.output) throw located(`${owner}.EN is input; use := instead of =>`, call.line);
        en = arg;
      } else if (upper === "ENO" && withEno) {
        if (eno) throw located(`Parameter ENO is assigned more than once in call to ${owner}`, call.line);
        if (!arg.output) throw located(`Output ${owner}.ENO must be connected with =>`, call.line);
        eno = arg;
      } else {
        args.push(arg);
      }
    }
    return { en, eno, call: args.length === call.args.length ? call : Object.assign({}, call, { args }) };
  }

  function enoArgument(call) {
    return call.args.find(a => a.output && a.name.toUpperCase() === "ENO") || null;
  }

  // Evaluates EN; returns the JUMP_IF_FALSE to patch with the EN = FALSE path.
  function compileEnable(en, owner, line) {
    compileValueForCall(elem("BOOL"), en.value, line, `input ${owner}.EN`);
    return emit("JUMP_IF_FALSE", -1);
  }

  function storeEnoFalse(target, owner, line) {
    const a = compileAddress(target);
    checkWritable(a.constant, a.name, line);
    checkCallTypeAssignable(a.type, elem("BOOL"), line, `output ${owner}.ENO`);
    emit("PUSH", false);
    emit("STOREX", typeId(a.type));
  }

  // Leaves the callee's storage on the stack; stores one argument into it.
  function passArgument(v, valueNode, line, ownerName, role) {
    emit("DUP");
    emit("PUSH", v.slot);
    if (v.ref) {
      const a = compileAddress(valueNode);
      checkWritable(a.constant, a.name, line);
      checkCallTypeAssignable(v.type, a.type, line, `VAR_IN_OUT ${ownerName}.${v.name}`);
      emit("MKREF");
      emit("STORE_RAW");
    } else {
      compileValueForCall(v.type, valueNode, line, `${role} ${ownerName}.${v.name}`);
      emit("STOREX", typeId(v.type));
    }
  }

  // EN = FALSE: the body is not run, outputs are not copied, a connected ENO
  // gets FALSE and the result is the default value of the result type.
  function compileUserFunction(rec, call, wantValue) {
    layout(rec);
    if (wantValue && !rec.returnType) throw located(`FUNCTION ${rec.name} returns no value`, call.line);
    const split = takeEnEno(call, rec.name, false);
    if (!split.en) return compileUserFunctionCall(rec, call, wantValue);
    const skip = compileEnable(split.en, rec.name, call.line);
    const result = compileUserFunctionCall(rec, split.call, wantValue);
    const join = emit("JUMP", -1);
    code[skip].arg = code.length;
    const eno = enoArgument(split.call);
    if (eno) storeEnoFalse(eno.target, rec.name, call.line);
    if (wantValue) {
      emit("ALLOC", rec.index);
      emit("PUSH", 0);
      emit("LOADX");
    }
    code[join].arg = code.length;
    return result;
  }

  function compileUserFunctionCall(rec, call, wantValue) {
    const formal = call.args.some(a => a.name !== null);
    if (formal && call.args.some(a => a.name === null)) {
      throw located(`Cannot mix formal and positional arguments in call to ${rec.name}`, call.line);
    }
    emit("ALLOC", rec.index);
    const assigned = new Set();
    const outputs = [];
    call.args.forEach((arg, i) => {
      const v = arg.name === null ? rec.positional[i] : rec.varIndex.get(arg.name.toUpperCase());
      if (!v) {
        if (arg.name === null) {
          throw located(`Too many positional arguments for ${rec.name}; expected at most ${rec.positional.length}`, call.line);
        }
        throw located(`${rec.name} has no parameter ${arg.name}; expected one of: ${parameterList(rec.positional)}`, call.line);
      }
      if (!PARAM_SECTIONS[v.section]) throw located(`${rec.name} has no parameter ${arg.name}`, call.line);
      if (assigned.has(v)) throw located(`Parameter ${v.name} is assigned more than once in call to ${rec.name}`, call.line);
      assigned.add(v);
      if (arg.output) {
        if (v.section !== "VAR_OUTPUT") {
          const role = v.section === "VAR_IN_OUT" ? "VAR_IN_OUT" : "input";
          throw located(`${rec.name}.${v.name} is ${role}; use := instead of =>`, call.line);
        }
        outputs.push({ v, target: arg.target });
      } else if (v.section === "VAR_OUTPUT") {
        throw located(`Output ${rec.name}.${v.name} must be connected with =>`, call.line);
      } else {
        passArgument(v, arg.value, call.line, rec.name, "argument");
      }
    });
    for (const v of rec.vars) {
      if (v.section === "VAR_IN_OUT" && !assigned.has(v)) {
        throw located(`VAR_IN_OUT ${rec.name}.${v.name} must be connected with :=`, call.line);
      }
    }
    emit("CALL_FN", rec.index);
    if (outputs.length) {
      emit("TO_AUX");
      for (const o of outputs) {
        const a = compileAddress(o.target);
        checkWritable(a.constant, a.name, call.line);
        checkCallTypeAssignable(a.type, o.v.type, call.line, `output ${rec.name}.${o.v.name}`);
        emit("AUX");
        emit("PUSH", o.v.slot);
        emit("LOADX");
        emit("STOREX", typeId(a.type));
      }
      emit("FROM_AUX");
    }
    if (!wantValue) {
      emit("POP");
      return null;
    }
    emit("PUSH", 0);
    emit("LOADX");
    return rec.returnType;
  }

  // With ENO connected, a runtime error in the function (BCD of a negative
  // number, invalid BCD digit, ...) gives ENO = FALSE and the default result
  // instead of stopping the PLC. EN = FALSE skips the call the same way.
  function compileStdFunction(upper, original) {
    const split = takeEnEno(original, upper, true);
    const call = split.call;
    if (call.args.some(a => a.output)) throw located(`${upper} has no outputs`, call.line);
    const skip = split.en ? compileEnable(split.en, upper, call.line) : -1;
    let ordered = call.args;
    if (call.args.some(a => a.name !== null)) {
      if (call.args.some(a => a.name === null)) {
        throw located(`Cannot mix formal and positional arguments in call to ${upper}`, call.line);
      }
      const params = functions.formalParams(upper, call.args.length);
      ordered = new Array(call.args.length);
      for (const arg of call.args) {
        const i = params.indexOf(arg.name.toUpperCase());
        if (i === -1) throw located(`${upper} has no parameter ${arg.name}; expected one of: ${params.join(", ")}`, call.line);
        if (ordered[i]) throw located(`Parameter ${arg.name} is assigned more than once in call to ${upper}`, call.line);
        ordered[i] = arg;
      }
    }
    const argTypes = ordered.map((arg, i) => {
      // SEL's G is the only standard function parameter fixed to BOOL (0 / 1 literals, Ed.2 2.2.1).
      const t = compileExpr(upper === "SEL" && i === 0 ? boolLiteral(elem("BOOL"), arg.value) : arg.value);
      const n = elemName(t) || (t.kind === "enum" ? "INT" : null);
      if (!n) {
        const p = arg.name || "IN";
        throw located(`${upper} argument ${p} must be elementary, got ${typeName(t)}`, call.line);
      }
      return n;
    });
    let r;
    try {
      r = functions.resolve(upper, argTypes);
    } catch (error) {
      throw located(error.message, call.line);
    }
    const fallback = split.en || split.eno ? types.defaultValue(functions.concrete(r.result)) : undefined;
    const arg = r.kind === "conv"
      ? { from: r.from, to: r.to, mode: r.mode }
      : { name: r.name, argc: argTypes.length, t: r.typeKey };
    if (split.eno) {
      arg.eno = true;
      arg.d = fallback;
    }
    emit(r.kind === "conv" ? "CONV" : "CALL_STDFN", arg);
    if (split.eno) {
      emit("TO_AUX");
      const a = compileAddress(split.eno.target);
      checkWritable(a.constant, a.name, call.line);
      checkCallTypeAssignable(a.type, elem("BOOL"), call.line, `output ${upper}.ENO`);
      emit("FROM_AUX");
      emit("STOREX", typeId(a.type));
    }
    if (skip >= 0) {
      const join = emit("JUMP", -1);
      code[skip].arg = code.length;
      if (split.eno) storeEnoFalse(split.eno.target, upper, call.line);
      emit("PUSH", fallback);
      code[join].arg = code.length;
    }
    return elem(r.result);
  }

  // EN = FALSE: inputs are not assigned, the body is not run, outputs are not
  // copied, and both instance.ENO and a connected ENO get FALSE.
  function compileFbCall(call) {
    const owner = calleeName(call.callee);
    const split = takeEnEno(call, owner, false);
    if (!split.en) {
      compileFbCallBody(call);
      return;
    }
    const skip = compileEnable(split.en, owner, call.line);
    const t = compileFbCallBody(split.call);
    const join = emit("JUMP", -1);
    code[skip].arg = code.length;
    compileAddress(call.callee);
    emit("FIELD", t.kind === "stdfb" ? "ENO" : t.pou.varIndex.get("ENO").slot);
    emit("PUSH", false);
    emit("STOREX", typeId(elem("BOOL")));
    const eno = enoArgument(split.call);
    if (eno) storeEnoFalse(eno.target, owner, call.line);
    code[join].arg = code.length;
  }

  function compileFbCallBody(call) {
    const base = compileAddress(call.callee);
    const t = base.type;
    if (t.kind !== "fb" && t.kind !== "stdfb") throw located(`${base.name} is not a function block instance`, call.line);
    emit("LOADX");
    const assigned = new Set();
    const outputs = [];
    for (const arg of call.args) {
      if (arg.name === null) throw located("Function block calls need formal arguments (name := value)", call.line);
      const upper = arg.name.toUpperCase();
      if (assigned.has(upper)) throw located(`Parameter ${arg.name} is assigned more than once in call to ${base.name}`, call.line);
      assigned.add(upper);
      if (t.kind === "stdfb") {
        const ft = stdlib.fieldType(t.name, upper, arg.output ? "outputs" : "inputs");
        if (!ft) throw located(`${t.name} has no ${arg.output ? "output" : "input"} ${arg.name}`, call.line);
        if (arg.output) {
          outputs.push({ key: upper, label: arg.name, target: arg.target });
        } else {
          emit("DUP");
          emit("PUSH", upper);
          const inputType = elem(ft);
          compileValueForCall(inputType, arg.value, call.line, `input ${base.name}.${arg.name}`);
          emit("STOREX", typeId(inputType));
        }
        continue;
      }
      const v = t.pou.varIndex.get(upper);
      if (!v || !PARAM_SECTIONS[v.section]) throw located(`${t.name} has no parameter ${arg.name}`, call.line);
      if (arg.output) {
        if (v.section !== "VAR_OUTPUT") {
          const role = v.section === "VAR_IN_OUT" ? "VAR_IN_OUT" : "input";
          throw located(`${base.name}.${v.name} is ${role}; use := instead of =>`, call.line);
        }
        outputs.push({ key: v.slot, label: v.name, target: arg.target });
      } else if (v.section === "VAR_OUTPUT") {
        throw located(`Output ${base.name}.${v.name} must be connected with =>`, call.line);
      } else {
        passArgument(v, arg.value, call.line, base.name, "input");
      }
    }
    if (t.kind === "fb") {
      for (const v of t.pou.vars) {
        if (v.section === "VAR_IN_OUT" && !assigned.has(v.name.toUpperCase())) {
          throw located(`VAR_IN_OUT ${base.name}.${v.name} must be connected with :=`, call.line);
        }
      }
      emit("CALL_FB", t.pou.index);
    } else {
      emit("CALL_STD");
    }
    for (const o of outputs) {
      const a = compileAddress(o.target);
      checkWritable(a.constant, a.name, call.line);
      const sourceType = t.kind === "stdfb" ? elem(stdlib.fieldType(t.name, o.key, "outputs")) : t.pou.vars[o.key].type;
      checkCallTypeAssignable(a.type, sourceType, call.line, `output ${base.name}.${o.label || String(o.key)}`);
      compileAddress(call.callee);
      emit("FIELD", o.key);
      emit("LOADX");
      emit("STOREX", typeId(a.type));
    }
    return t;
  }

  // --------------------------------------------------- code: statements

  function compileBody(statements, line) {
    statements.forEach(compileStatement);
    currentLine = line;
  }

  function compileStatement(node) {
    withLine(node.line, () => {
      if (node.type !== "ForStatement") markStatement(node.line);
      else currentLine = node.line;
      compileStatementNode(node);
    });
  }

  function innermostLoop(keyword, line) {
    if (ctx.loops.length === 0) throw located(`${keyword} outside of a loop`, line);
    return ctx.loops[ctx.loops.length - 1];
  }

  function closeLoop(loop, exitAddress, continueAddress) {
    loop.exits.forEach(a => { code[a].arg = exitAddress; });
    loop.continues.forEach(a => { code[a].arg = continueAddress; });
  }

  function compileStatementNode(node) {
    switch (node.type) {
      case "Assignment": return compileAssignment(node);
      case "CallStatement": compileCall(node.call, false); return;
      case "IfStatement": {
        const exits = [];
        node.branches.forEach((branch, n) => {
          if (n > 0) markStatement(branch.line);
          withLine(branch.line, () => compileExpr(branch.condition));
          const skip = emit("JUMP_IF_FALSE", -1);
          compileBody(branch.body, branch.line);
          exits.push(emit("JUMP", -1));
          code[skip].arg = code.length;
        });
        compileBody(node.elseBody, node.line);
        exits.forEach(a => { code[a].arg = code.length; });
        return;
      }
      case "WhileStatement": {
        const top = code.length;
        compileExpr(node.condition);
        const exit = emit("JUMP_IF_FALSE", -1);
        const loop = { exits: [], continues: [] };
        ctx.loops.push(loop);
        compileBody(node.body, node.line);
        ctx.loops.pop();
        emit("JUMP", top);
        code[exit].arg = code.length;
        closeLoop(loop, code.length, top);
        return;
      }
      case "RepeatStatement": {
        const top = code.length;
        const loop = { exits: [], continues: [] };
        ctx.loops.push(loop);
        node.body.forEach(compileStatement);
        ctx.loops.pop();
        markStatement(node.untilLine);
        const condition = code.length;
        compileExpr(node.condition);
        emit("JUMP_IF_FALSE", top);
        closeLoop(loop, code.length, condition);
        return;
      }
      case "ForStatement": return compileFor(node);
      case "CaseStatement": return compileCase(node);
      case "ExitStatement": innermostLoop("EXIT", node.line).exits.push(emit("JUMP", -1)); return;
      case "ContinueStatement": innermostLoop("CONTINUE", node.line).continues.push(emit("JUMP", -1)); return;
      case "ReturnStatement": ctx.returns.push(emit("JUMP", -1)); return;
    }
    throw located(`Cannot compile statement ${node.type}`, node.line);
  }

  function compileAssignment(node) {
    const target = node.target;
    if (target.type === "Identifier") {
      const d = variable(target.name, node.line);
      if (d.enumValue) throw located(`Cannot assign to enumeration value ${target.name}`, node.line);
      checkWritable(d.constant, d.name, node.line);
      checkAssignable(d.type, node.line);
      compileValueFor(d.type, node.value, node.line, `assignment to ${d.name}`);
      emitStore(d);
      return;
    }
    const a = compileAddress(target);
    checkWritable(a.constant, a.name, node.line);
    checkAssignable(a.type, node.line);
    compileValueFor(a.type, node.value, node.line, `assignment to ${a.name}`);
    emit("STOREX", typeId(a.type));
  }

  function compileFor(node) {
    const d = variable(node.variable, node.line);
    if (d.enumValue || !isScalar(d.type)) throw located("FOR control variable must be a scalar variable", node.line);
    checkWritable(d.constant, d.name, node.line);
    compileValueFor(d.type, node.from, node.line, `FOR start ${d.name}`);
    emitStore(d);

    let step = 1;
    let stepVar = null;
    if (node.by) {
      const c = constEval(node.by);
      if (c) {
        step = c.value;
        if (step === 0) throw located("FOR step must not be zero", node.line);
      } else {
        stepVar = addHidden(ctx.pou, d.type);
        compileValueFor(stepVar.type, node.by, node.line, `FOR step ${d.name}`);
        emitStore(stepVar);
      }
    }

    const top = code.length;
    markStatement(node.line);
    if (stepVar) {
      emitLoad(stepVar);
      emit("PUSH", 0);
      emit("GE");
      const negative = emit("JUMP_IF_FALSE", -1);
      emitLoad(d);
      compileExpr(node.to);
      emit("LE");
      const join = emit("JUMP", -1);
      code[negative].arg = code.length;
      emitLoad(d);
      compileExpr(node.to);
      emit("GE");
      code[join].arg = code.length;
    } else {
      emitLoad(d);
      compileExpr(node.to);
      emit(step > 0 ? "LE" : "GE");
    }
    const exit = emit("JUMP_IF_FALSE", -1);

    const loop = { exits: [], continues: [] };
    ctx.loops.push(loop);
    compileBody(node.body, node.line);
    ctx.loops.pop();

    const increment = code.length;
    emitLoad(d);
    if (stepVar) emitLoad(stepVar);
    else emit("PUSH", step);
    emit("ADD");
    emitStore(d);
    emit("JUMP", top);
    code[exit].arg = code.length;
    closeLoop(loop, code.length, increment);
  }

  function caseLabel(expr, t) {
    const c = constEval(expr);
    if (!c) throw located("CASE label must be a constant", expr.line);
    if (t.kind === "enum" && c.type !== t) throw located(`CASE label is not a value of ${typeName(t)}`, expr.line);
    return c.value;
  }

  function compileCase(node) {
    const t = compileExpr(node.selector);
    const n = elemName(t);
    if (t.kind !== "enum" && !(n && functions.isIntLike(n))) {
      throw located("CASE selector must be an integer or enumeration", node.line);
    }
    const selector = addHidden(ctx.pou, n === "ANY_INT" ? elem("DINT") : t);
    emitStore(selector);
    const exits = [];
    for (const branch of node.cases) {
      branch.labels.forEach((label, i) => {
        emitLoad(selector);
        if (label.kind === "single") {
          emit("PUSH", caseLabel(label.value, t));
          emit("EQ");
        } else {
          emit("PUSH", caseLabel(label.from, t));
          emit("GE");
          emitLoad(selector);
          emit("PUSH", caseLabel(label.to, t));
          emit("LE");
          emit("AND");
        }
        if (i > 0) emit("OR");
      });
      const skip = emit("JUMP_IF_FALSE", -1);
      compileBody(branch.body, node.line);
      exits.push(emit("JUMP", -1));
      code[skip].arg = code.length;
    }
    compileBody(node.elseBody, node.line);
    exits.forEach(a => { code[a].arg = code.length; });
  }

  function generatePou(rec) {
    ctx = { pou: rec, loops: [], returns: [] };
    currentLine = rec.node.line;
    rec.entry = code.length;
    if (rec.kind !== "FUNCTION") {
      for (const v of rec.vars) {
        if (v.section === "VAR_TEMP" && !v.alias) emit("INIT", { s: v.slot, tpl: addTemplate(v.template) });
      }
    }
    let saved = [];
    let eno = null;
    if (rec.kind === "FUNCTION_BLOCK") {
      // A FUNCTION frame is fresh (ENO = TRUE); an FB instance keeps ENO
      // from the previous call, so it is set again on every run of the body.
      eno = localDesc(rec.varIndex.get("ENO"));
      emit("PUSH", true);
      emitStore(eno);
      // IEC 61131-3 2.5.2.1a rule 3: when the body leaves ENO = FALSE, the
      // outputs keep their values from the previous call. Only bodies that
      // mention ENO can do that, so only they save and restore the outputs.
      if (mentionsEno(rec.node.body)) {
        saved = rec.vars
          .filter(v => v.section === "VAR_OUTPUT" && v !== rec.varIndex.get("ENO") && !v.alias &&
            v.type.kind !== "fb" && v.type.kind !== "stdfb")
          .map(v => ({ out: localDesc(v), copy: addHidden(rec, v.type) }));
        saved.forEach(x => { emitLoad(x.out); emitStore(x.copy); });
      }
    }
    rec.node.body.forEach(compileStatement);
    ctx.returns.forEach(a => { code[a].arg = code.length; });
    currentLine = rec.node.endLine;
    if (saved.length) {
      emitLoad(eno);
      const keep = emit("JUMP_IF_FALSE", -1);
      const done = emit("JUMP", -1);
      code[keep].arg = code.length;
      saved.forEach(x => { emitLoad(x.copy); emitStore(x.out); });
      code[done].arg = code.length;
    }
    emit("RET");
    ctx = null;
  }

  // True when any identifier in the statements is ENO (read, write, => or
  // VAR_IN_OUT argument).
  function mentionsEno(node) {
    if (Array.isArray(node)) return node.some(mentionsEno);
    if (node === null || typeof node !== "object") return false;
    if (node.type === "Identifier" && node.name.toUpperCase() === "ENO") return true;
    return Object.keys(node).some(key => mentionsEno(node[key]));
  }

  // ------------------------------------------------- configuration, tasks

  function declareInstance(name, rec, line) {
    if (rec.kind !== "PROGRAM") throw located(`${rec.name} is not a PROGRAM`, line);
    layout(rec);
    const upper = name.toUpperCase();
    if (globals.index.has(upper)) throw located(`Duplicate name ${name}`, line);
    const g = { name, type: rec.fbType, slot: globals.vars.length, section: "INSTANCE", template: rec.templateArr };
    globals.vars.push(g);
    globals.index.set(upper, g);
    const inst = { name, pou: rec, slot: g.slot, args: [], line, task: null };
    instances.push(inst);
    return inst;
  }

  function buildTasks(config) {
    let fallback = null;
    const byName = new Map();
    const defaultTask = priority => {
      if (!fallback) {
        fallback = { name: "DEFAULT", interval: null, priority, single: null, stubs: [] };
        tasks.push(fallback);
      }
      return fallback;
    };
    if (!config) {
      for (const rec of pous) {
        if (rec.kind === "PROGRAM") declareInstance(rec.name, rec, rec.node.line).task = defaultTask(0);
      }
      return;
    }
    for (const t of config.tasks) {
      withLine(t.line, () => {
        const upper = t.name.toUpperCase();
        if (byName.has(upper)) throw new Error(`Duplicate TASK ${t.name}`);
        const task = { name: t.name, interval: null, priority: 0, single: null, stubs: [] };
        for (const key of Object.keys(t.props)) {
          const expr = t.props[key];
          if (key === "INTERVAL") {
            const c = constEval(expr);
            if (!c || elemName(c.type) !== "TIME" || c.value <= 0) throw new Error("INTERVAL must be a positive TIME constant");
            task.interval = c.value;
          } else if (key === "PRIORITY") {
            task.priority = constInt(expr, "PRIORITY");
          } else if (key === "SINGLE") {
            const g = expr.type === "Identifier" ? globals.index.get(expr.name.toUpperCase()) : null;
            if (!g || elemName(g.type) !== "BOOL") throw new Error("SINGLE must name a BOOL global variable");
            task.single = g.slot;
          } else {
            throw new Error(`Unknown TASK property ${key}`);
          }
        }
        tasks.push(task);
        byName.set(upper, task);
      });
    }
    const lowest = tasks.reduce((max, task) => Math.max(max, task.priority), 0) + 1;
    for (const p of config.programs) {
      withLine(p.line, () => {
        const rec = pouIndex.get(p.pou.toUpperCase());
        if (!rec) throw new Error(`Unknown PROGRAM ${p.pou}`);
        const inst = declareInstance(p.instance, rec, p.line);
        inst.args = p.args;
        inst.task = p.task ? byName.get(p.task.toUpperCase()) : defaultTask(lowest);
        if (!inst.task) throw new Error(`Unknown TASK ${p.task}`);
      });
    }
  }

  // Calls one program instance, applying configuration bindings (VAR_IN_OUT
  // of a program is copied in before and out after the call).
  function generateStub(inst) {
    ctx = null;
    currentLine = inst.line;
    const entry = code.length;
    const rec = inst.pou;
    const outputs = [];
    for (const arg of inst.args) {
      withLine(arg.line, () => {
        if (arg.name === null) throw new Error("Program bindings need formal names");
        const v = rec.varIndex.get(arg.name.toUpperCase());
        if (!v || v.alias || !PARAM_SECTIONS[v.section]) throw new Error(`${rec.name} has no parameter ${arg.name}`);
        if (arg.output) {
          if (v.section === "VAR_INPUT") throw new Error(`${v.name} is an input; use :=`);
          outputs.push({ v, target: arg.target, line: arg.line });
          return;
        }
        if (v.section === "VAR_OUTPUT") throw new Error(`Output ${v.name} must be connected with =>`);
        emit("ADDR_G", inst.slot);
        emit("FIELD", v.slot);
        compileValueForCall(v.type, arg.value, arg.line, `PROGRAM binding ${rec.name}.${v.name}`);
        emit("STOREX", typeId(v.type));
        if (v.section === "VAR_IN_OUT") outputs.push({ v, target: arg.value, line: arg.line });
      });
    }
    emit("LOAD_G", inst.slot);
    emit("CALL_FB", rec.index);
    for (const o of outputs) {
      withLine(o.line, () => {
        const a = compileAddress(o.target);
        checkWritable(a.constant, a.name);
        checkCallTypeAssignable(a.type, o.v.type, o.line, `PROGRAM output ${rec.name}.${o.v.name}`);
        emit("ADDR_G", inst.slot);
        emit("FIELD", o.v.slot);
        emit("LOADX");
        emit("STOREX", typeId(a.type));
      });
    }
    emit("END");
    return entry;
  }

  function buildIo(config) {
    const io = { inputs: [], outputs: [] };
    for (const g of globals.vars) {
      if (g.section !== "ADDRESS") continue;
      const entry = { key: g.address, slot: g.slot, field: -1, t: typeId(g.type) };
      if (g.address[1] === "I") io.inputs.push(entry);
      else if (g.address[1] === "Q") io.outputs.push(entry);
    }
    if (config) return io;
    // Without a configuration, program parameters are exchanged by name.
    const single = instances.length === 1;
    for (const inst of instances) {
      for (const v of inst.pou.vars) {
        if (v.alias || v.hidden) continue;
        const entry = { key: single ? v.name : `${inst.name}.${v.name}`, slot: inst.slot, field: v.slot, t: typeId(v.type) };
        const input = v.section === "VAR_INPUT" || v.section === "VAR_IN_OUT";
        const output = v.section === "VAR_OUTPUT" || v.section === "VAR_IN_OUT";
        if (input && isScalar(v.type)) io.inputs.push(entry);
        if (output && (isScalar(v.type) || v.type.kind === "array")) io.outputs.push(entry);
      }
    }
    return io;
  }

  // ------------------------------------------------------------ driver

  for (const decl of unit.types) {
    const upper = decl.name.toUpperCase();
    if (typeDecls.has(upper) || types.isElementaryType(types.canonicalType(upper)) || stdlib.isFunctionBlock(upper)) {
      throw located(`Type ${decl.name} is already defined`, decl.line);
    }
    typeDecls.set(upper, { decl, type: null, resolving: false });
  }
  unit.pous.forEach(registerPou);
  for (const upper of Array.from(typeDecls.keys())) resolveDeclaredType(upper);

  if (unit.configurations.length > 1) throw located("Only one CONFIGURATION is supported", unit.configurations[1].line);
  const config = unit.configurations[0] || null;
  unit.globals.forEach(declareGlobalBlock);
  if (config) config.globals.forEach(declareGlobalBlock);

  pous.filter(rec => rec.kind === "PROGRAM").forEach(layout);
  pous.forEach(layout);
  buildTasks(config);
  pous.forEach(generatePou);
  for (const inst of instances) inst.task.stubs.push(generateStub(inst));
  tasks.sort((a, b) => a.priority - b.priority);
  const io = buildIo(config);

  const globalIndex = {};
  globals.index.forEach((g, upper) => { globalIndex[upper] = g.slot; });

  return {
    code,
    types: rtTypes,
    templates,
    pous: pous.map(rec => {
      const vars = rec.vars.filter(v => !v.alias);
      const index = {};
      vars.forEach(v => { if (!v.hidden) index[v.name.toUpperCase()] = v.slot; });
      return {
        name: rec.name, kind: rec.kind, entry: rec.entry, template: rec.templateId, index,
        vars: vars.map(v => ({
          n: v.name, t: typeId(v.type), s: v.section, ref: Boolean(v.ref), hidden: Boolean(v.hidden || v.implicit),
          retain: Boolean(v.retain), persistent: Boolean(v.persistent), constant: Boolean(v.constant)
        }))
      };
    }),
    globals: globals.vars.map(g => ({
      n: g.name, t: typeId(g.type), s: g.section, address: g.address || null, line: g.line,
      retain: Boolean(g.retain), persistent: Boolean(g.persistent), constant: Boolean(g.constant)
    })),
    globalIndex,
    globalTemplate: addTemplate(globals.vars.map(g => g.template)),
    instances: instances.map(i => ({ name: i.name, pou: i.pou.index, slot: i.slot })),
    tasks: tasks.map(t => ({ name: t.name, interval: t.interval, priority: t.priority, single: t.single, stubs: t.stubs })),
    io,
    configured: Boolean(config)
  };
}

module.exports = { compile };

  }, {"./parser":2,"./types":4,"./stdlib":5,"./functions":6,"./limits":8,"./image":9}] /* engine-js/compiler.js */,
  [function (module, exports, require) {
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
    if (token.type === "MOD" && peek(1).type === "(") {
      position += 2;
      return { type: "Call", callee: { type: "Identifier", name: "MOD", line: token.line }, args: parseArguments(), line: token.line };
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

  }, {"./lexer":3}] /* engine-js/parser.js */,
  [function (module, exports, require) {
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

  }, {}] /* engine-js/lexer.js */,
  [function (module, exports, require) {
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

  }, {}] /* engine-js/types.js */,
  [function (module, exports, require) {
// Time is always milliseconds. T#1s -> 1000.

function makeTimer(kind) {
  return {
    kind,
    IN: false, PT: 0, Q: false, ET: 0,
    _running: false, _start: 0, _prevIn: false,

    execute(now) {
      const rising = this.IN && !this._prevIn;
      const falling = !this.IN && this._prevIn;
      this._prevIn = this.IN;

      if (kind === "TON") {
        if (this.IN) {
          if (!this._running) { this._running = true; this._start = now; }
          this.ET = Math.min(now - this._start, this.PT);
          this.Q = this.ET >= this.PT;
        } else {
          this._running = false; this.ET = 0; this.Q = false;
        }
        return;
      }

      if (kind === "TOF") {
        if (this.IN) {
          this._running = false; this.ET = 0; this.Q = true;
        } else {
          if (falling) { this._running = true; this._start = now; }
          if (this._running) {
            this.ET = Math.min(now - this._start, this.PT);
            this.Q = this.ET < this.PT;
          } else {
            this.Q = false;
          }
        }
        return;
      }

      if (kind === "TP") {          // single pulse of length PT
        if (rising && !this._running) { this._running = true; this._start = now; }
        if (this._running) {
          this.ET = Math.min(now - this._start, this.PT);
          this.Q = this.ET < this.PT;
          if (this.ET >= this.PT) this._running = false;
        } else {
          this.Q = false;
          if (!this.IN) this.ET = 0;
        }
      }
    }
  };
}

function makeTrigger(kind) {
  return {
    kind, CLK: false, Q: false, _prev: false,
    execute() {
      this.Q = kind === "R_TRIG" ? (this.CLK && !this._prev)
                                 : (!this.CLK && this._prev);
      this._prev = this.CLK;
    }
  };
}

const CV_MAX = 32767;      // CV is INT
const CV_MIN = -32768;

function makeCounter(kind) {
  const counter = { kind, PV: 0, CV: 0, _prevUp: false, _prevDown: false };
  if (kind === "CTU" || kind === "CTUD") Object.assign(counter, { CU: false, R: false });
  if (kind === "CTD" || kind === "CTUD") Object.assign(counter, { CD: false, LD: false });
  if (kind === "CTUD") Object.assign(counter, { QU: false, QD: false });
  else counter.Q = false;

  counter.execute = function () {
    const up = Boolean(this.CU) && !this._prevUp;
    const down = Boolean(this.CD) && !this._prevDown;
    this._prevUp = Boolean(this.CU);
    this._prevDown = Boolean(this.CD);

    if (kind === "CTU") {
      if (this.R) this.CV = 0;
      else if (up && this.CV < CV_MAX) this.CV++;
      this.Q = this.CV >= this.PV;
    } else if (kind === "CTD") {
      if (this.LD) this.CV = this.PV;
      else if (down && this.CV > CV_MIN) this.CV--;
      this.Q = this.CV <= 0;
    } else {
      if (this.R) this.CV = 0;
      else if (this.LD) this.CV = this.PV;
      else if (!(up && down)) {
        if (up && this.CV < CV_MAX) this.CV++;
        else if (down && this.CV > CV_MIN) this.CV--;
      }
      this.QU = this.CV >= this.PV;
      this.QD = this.CV <= 0;
    }
  };
  return counter;
}

function makeBistable(kind) {
  if (kind === "SR") {
    return {
      kind, S1: false, R: false, Q1: false,
      execute() { this.Q1 = this.S1 || (!this.R && this.Q1); }     // set dominant
    };
  }
  return {
    kind, S: false, R1: false, Q1: false,
    execute() { this.Q1 = !this.R1 && (this.S || this.Q1); }       // reset dominant
  };
}

function emitRuntimeLog(msg, level) {
  const text = String(msg);
  if (typeof net !== "undefined" && net && typeof net.send === "function") {
    try {
      net.send(JSON.stringify({ evt: "log", level: level || "ok", msg: text }));
      return;
    } catch (_error) {
      // Fall back to print when protocol transport is unavailable.
    }
  }
  if (typeof print === "function") print(text);
}

function makeMockPeriphChipId() {
  return {
    kind: "FB_MOCK_PERIPH_CHIPID",
    ENABLE: false, TRIG: false,
    OK: false, DONE: false, CHIP_ID: "", ERR: 0,
    _prevTrig: false,
    execute() {
      this.DONE = false;
      if (!this.ENABLE) {
        this.OK = false;
        this.ERR = 0;
        this.CHIP_ID = "";
        this._prevTrig = Boolean(this.TRIG);
        return;
      }

      const rising = Boolean(this.TRIG) && !this._prevTrig;
      this._prevTrig = Boolean(this.TRIG);
      if (!rising) return;

      if (typeof hal === "undefined" || !hal || typeof hal.chipId !== "function") {
        this.OK = false;
        this.ERR = 2;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: hal.chipId() is unavailable", "warn");
        return;
      }

      let result;
      try {
        result = hal.chipId();
      } catch (_error) {
        this.OK = false;
        this.ERR = 3;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: hal.chipId() threw an error", "error");
        return;
      }

      if (result && result.ok) {
        this.OK = true;
        this.ERR = 0;
        this.CHIP_ID = String(result.chipId || "");
        this.DONE = true;
        emitRuntimeLog("Mock peripheral chip ID: " + this.CHIP_ID, "ok");
      } else {
        this.OK = false;
        this.ERR = Number(result && result.err !== undefined ? result.err : 3) | 0;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: failed to read chip ID", "error");
      }
    }
  };
}

const TIMER = { inputs: { IN: "BOOL", PT: "TIME" }, outputs: { Q: "BOOL", ET: "TIME" } };
const TRIGGER = { inputs: { CLK: "BOOL" }, outputs: { Q: "BOOL" } };

// Interface of each standard function block (IEC 61131-3 table 43-46).
const FB_DEFS = {
  TON: TIMER, TOF: TIMER, TP: TIMER,
  R_TRIG: TRIGGER, F_TRIG: TRIGGER,
  CTU: { inputs: { CU: "BOOL", R: "BOOL", PV: "INT" }, outputs: { Q: "BOOL", CV: "INT" } },
  CTD: { inputs: { CD: "BOOL", LD: "BOOL", PV: "INT" }, outputs: { Q: "BOOL", CV: "INT" } },
  CTUD: {
    inputs: { CU: "BOOL", CD: "BOOL", R: "BOOL", LD: "BOOL", PV: "INT" },
    outputs: { QU: "BOOL", QD: "BOOL", CV: "INT" }
  },
  SR: { inputs: { S1: "BOOL", R: "BOOL" }, outputs: { Q1: "BOOL" } },
  RS: { inputs: { S: "BOOL", R1: "BOOL" }, outputs: { Q1: "BOOL" } },
  FB_MOCK_PERIPH_CHIPID: {
    inputs: { ENABLE: "BOOL", TRIG: "BOOL" },
    outputs: { OK: "BOOL", DONE: "BOOL", CHIP_ID: "STRING", ERR: "UINT" }
  }
};

const FACTORIES = {
  TON: () => makeTimer("TON"),
  TOF: () => makeTimer("TOF"),
  TP: () => makeTimer("TP"),
  R_TRIG: () => makeTrigger("R_TRIG"),
  F_TRIG: () => makeTrigger("F_TRIG"),
  CTU: () => makeCounter("CTU"),
  CTD: () => makeCounter("CTD"),
  CTUD: () => makeCounter("CTUD"),
  SR: () => makeBistable("SR"),
  RS: () => makeBistable("RS"),
  FB_MOCK_PERIPH_CHIPID: () => makeMockPeriphChipId()
};

function isFunctionBlock(type) {
  return Object.prototype.hasOwnProperty.call(FB_DEFS, type);
}

// Every instance also has the IEC 61131-3 execution control pair EN / ENO.
// The compiler guards the call with EN; CALL_STD sets ENO before execute().
const EN_ENO = { inputs: { EN: "BOOL" }, outputs: { ENO: "BOOL" } };

function instantiate(type) {
  if (!isFunctionBlock(type)) throw new Error(`Unknown function block: ${type}`);
  const instance = FACTORIES[type]();
  instance.EN = true;
  instance.ENO = true;
  return instance;
}

// Type of a field, or null; `direction` limits to "inputs" or "outputs".
// EN / ENO are not listed by fieldNames (they stay out of the watch).
function fieldType(type, field, direction) {
  const def = FB_DEFS[type];
  for (const group of direction ? [direction] : ["inputs", "outputs"]) {
    if (Object.prototype.hasOwnProperty.call(EN_ENO[group], field)) return EN_ENO[group][field];
  }
  for (const group of direction ? [direction] : ["inputs", "outputs"]) {
    if (Object.prototype.hasOwnProperty.call(def[group], field)) return def[group][field];
  }
  return null;
}

function fieldNames(type) {
  return Object.keys(FB_DEFS[type].inputs).concat(Object.keys(FB_DEFS[type].outputs));
}

module.exports = { FB_DEFS, isFunctionBlock, instantiate, fieldType, fieldNames };

  }, {}] /* engine-js/stdlib.js */,
  [function (module, exports, require) {
// IEC 61131-3 standard functions (numeric, arithmetic, bit-shift, selection,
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

function validateDefinitionArgTypes(name, params, argTypes) {
  const isInt = t => isIntLike(t);
  const isNum = t => isNumLike(t);
  const isString = t => types.isStringType(t);
  const isTime = t => t === "TIME";
  const isDate = t => t === "DATE";
  const isTod = t => t === "TOD";
  const isDt = t => t === "DT";
  const isBool = t => t === "BOOL";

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

    case "MAX":
    case "MIN":
    case "GT":
    case "GE":
    case "EQ":
    case "LE":
    case "LT":
    case "NE":
    case "LIMIT":
      assertAll(name, params, argTypes, "a numeric type", isNum);
      return;

    case "MUX":
      assertType(name, params[0], argTypes[0], "an integer type", isInt);
      assertAll(name, params.slice(1), argTypes.slice(1), "a numeric type", isNum);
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
  resolve, call, convert, isStandardFunction, formalParams,
  commonType, concrete, isIntLike, isRealLike, isNumLike
};

  }, {"./types":4,"./values":7}] /* engine-js/functions.js */,
  [function (module, exports, require) {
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

  }, {"./lexer":3,"./types":4}] /* engine-js/values.js */,
  [function (module, exports, require) {
// Implementation-dependent parameters (IEC 61131-3 requires these to be
// documented). Change them here only.

module.exports = {
  STRING_DEFAULT_LENGTH: 254,     // STRING / WSTRING without [n]
  STRING_MAX_LENGTH: 65535,
  ARRAY_MAX_ELEMENTS: 65536,      // per array, all dimensions together
  ARRAY_MAX_DIMENSIONS: 8,
  CALL_DEPTH: 32,                 // nested FUNCTION / FUNCTION_BLOCK calls
  WATCH_ARRAY_ELEMENTS: 100,      // elements per array shown by the debugger
  SOURCE_MAX_LENGTH: 64 * 1024,
  PROCESS_IMAGE_WORDS: 4000,      // default 16-bit words per %I / %Q / %M area
  PROCESS_IMAGE_MAX_WORDS: 65536,
  FILE_CHUNK_LENGTH: 16 * 1024,   // characters per fsRead / fsWrite message (WebSocket frame on device: 128 KB)
  FILE_MAX_LENGTH: 256 * 1024     // characters per PLC file (the service holds one file in RAM while it arrives)
};

  }, {}] /* engine-js/limits.js */,
  [function (module, exports, require) {
// Process image: byte-addressed %I / %Q / %M memory shared by the ST program
// and hosts (I/O drivers, Modbus). Layout is little-endian and word-indexed
// like CODESYS: %MW10 = bytes 20..21 = %MB20 + %MB21, %MX20.0 = its low bit,
// %MD5 = %MW10 (low word) + %MW11 (high word).

const LIMITS = require("./limits");

const AREAS = ["I", "Q", "M"];
const SIZE_BYTES = { X: 1, B: 1, W: 2, D: 4, L: 8 };
const DEFAULT_TYPES = { X: "BOOL", B: "BYTE", W: "WORD", D: "DWORD", L: "LWORD" };
const TWO_32 = 4294967296;

// type -> [DataView accessor, bytes]
const CODECS = {
  BYTE: ["Uint8", 1], USINT: ["Uint8", 1], SINT: ["Int8", 1],
  WORD: ["Uint16", 2], UINT: ["Uint16", 2], INT: ["Int16", 2],
  DWORD: ["Uint32", 4], UDINT: ["Uint32", 4], DINT: ["Int32", 4],
  TIME: ["Int32", 4], TOD: ["Uint32", 4], REAL: ["Float32", 4],
  LWORD: ["U64", 8], ULINT: ["U64", 8], LINT: ["I64", 8],
  DATE: ["I64", 8], DT: ["I64", 8], LREAL: ["Float64", 8]
};

// "%MW10" -> { area, size, byte, bit, bytes }
function parseAddress(text) {
  const m = /^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?$/i.exec(String(text).trim());
  if (!m) throw new Error(`Invalid direct address ${text}`);
  const area = m[1].toUpperCase();
  const size = (m[2] || "X").toUpperCase();
  const n = Number(m[3]);
  if (size === "X") {
    if (m[4] === undefined) return { area, size, byte: Math.floor(n / 8), bit: n % 8, bytes: 1 };
    const bit = Number(m[4]);
    if (bit > 7) throw new Error(`${text}: bit number must be 0..7`);
    return { area, size, byte: n, bit, bytes: 1 };
  }
  if (m[4] !== undefined) throw new Error(`${text}: only X (bit) addresses take a bit number`);
  return { area, size, byte: n * SIZE_BYTES[size], bit: 0, bytes: SIZE_BYTES[size] };
}

// Whether an elementary type can be located at an address of this size.
function fits(size, typeName) {
  if (size === "X") return typeName === "BOOL";
  const codec = CODECS[typeName];
  return Boolean(codec) && codec[1] === SIZE_BYTES[size];
}

function normalizeSize(size) {
  const words = {};
  for (const area of AREAS) {
    let n = LIMITS.PROCESS_IMAGE_WORDS;
    if (typeof size === "number") n = size;
    else if (size && size[area] !== undefined) n = size[area];
    if (!(Number.isInteger(n) && n >= 0 && n <= LIMITS.PROCESS_IMAGE_MAX_WORDS)) {
      throw new Error(`Process image size for ${area} must be 0..${LIMITS.PROCESS_IMAGE_MAX_WORDS} words`);
    }
    words[area] = n;
  }
  return words;
}

class ProcessImage {
  // size: words per area (number) or { I, Q, M }; default LIMITS.PROCESS_IMAGE_WORDS.
  constructor(size) {
    this.words = normalizeSize(size);
    this.bytes = {};
    this.views = {};
    for (const area of AREAS) {
      const buffer = new ArrayBuffer(this.words[area] * 2);
      this.bytes[area] = new Uint8Array(buffer);
      this.views[area] = new DataView(buffer);
    }
  }

  clear(areas) {
    for (const area of areas || AREAS) {
      const bytes = this._area(area);
      for (let i = 0; i < bytes.length; i++) bytes[i] = 0;
    }
  }

  _area(area) {
    const bytes = this.bytes[area];
    if (!bytes) throw new Error(`Unknown process image area ${area}`);
    return bytes;
  }

  check(addr, text) {
    if (addr.byte + addr.bytes > this._area(addr.area).length) {
      throw new Error(`${text || "Address"} is outside the process image (${addr.area}: ${this.words[addr.area]} words)`);
    }
  }

  // addr from parseAddress(); type is an elementary type name.
  read(addr, type) {
    if (addr.size === "X") return ((this.bytes[addr.area][addr.byte] >> addr.bit) & 1) === 1;
    const view = this.views[addr.area];
    const kind = CODECS[type][0];
    if (kind === "U64" || kind === "I64") {
      const lo = view.getUint32(addr.byte, true);
      const hi = kind === "I64" ? view.getInt32(addr.byte + 4, true) : view.getUint32(addr.byte + 4, true);
      return hi * TWO_32 + lo;
    }
    return view["get" + kind](addr.byte, true);
  }

  write(addr, type, value) {
    if (addr.size === "X") {
      const bytes = this.bytes[addr.area];
      if (value) bytes[addr.byte] |= 1 << addr.bit;
      else bytes[addr.byte] &= ~(1 << addr.bit) & 0xFF;
      return;
    }
    const view = this.views[addr.area];
    const kind = CODECS[type][0];
    if (kind === "U64" || kind === "I64") {
      const n = Math.trunc(Number(value));
      const hi = Math.floor(n / TWO_32);
      view.setUint32(addr.byte, n - hi * TWO_32, true);
      view.setUint32(addr.byte + 4, ((hi % TWO_32) + TWO_32) % TWO_32, true);
      return;
    }
    view["set" + kind](addr.byte, Number(value), true);
  }

  // Access by address text with the address' natural type (BOOL/BYTE/WORD/DWORD/LWORD).
  get(text) {
    const addr = parseAddress(text);
    this.check(addr, text);
    return this.read(addr, DEFAULT_TYPES[addr.size]);
  }

  set(text, value) {
    const addr = parseAddress(text);
    this.check(addr, text);
    this.write(addr, DEFAULT_TYPES[addr.size], value);
  }

  // Word access, e.g. Modbus registers: readWords("M", 10, 2) = [%MW10, %MW11].
  readWords(area, start, count) {
    this._range(area, start * 2, count * 2);
    const out = [];
    for (let i = 0; i < count; i++) out.push(this.views[area].getUint16((start + i) * 2, true));
    return out;
  }

  writeWords(area, start, words) {
    this._range(area, start * 2, words.length * 2);
    words.forEach((w, i) => this.views[area].setUint16((start + i) * 2, Number(w) & 0xFFFF, true));
  }

  // Bit access, e.g. Modbus coils: bit n = %QX(n / 8).(n % 8).
  readBits(area, start, count) {
    this._range(area, Math.floor(start / 8), Math.ceil((start + count) / 8) - Math.floor(start / 8));
    const bytes = this.bytes[area];
    const out = [];
    for (let n = start; n < start + count; n++) out.push(((bytes[n >> 3] >> (n & 7)) & 1) === 1);
    return out;
  }

  writeBits(area, start, bits) {
    this._range(area, Math.floor(start / 8), Math.ceil((start + bits.length) / 8) - Math.floor(start / 8));
    bits.forEach((b, i) => this.write({ area, size: "X", byte: (start + i) >> 3, bit: (start + i) & 7 }, "BOOL", b));
  }

  _range(area, byte, length) {
    const bytes = this._area(area);
    if (!(Number.isInteger(byte) && Number.isInteger(length) && byte >= 0 && length >= 0 && byte + length <= bytes.length)) {
      throw new Error(`Range is outside the process image (${area}: ${this.words[area]} words)`);
    }
  }
}

module.exports = { ProcessImage, parseAddress, fits, AREAS };

  }, {"./limits":8}] /* engine-js/image.js */,
  [function (module, exports, require) {
// Stack virtual machine for the bytecode produced by compiler.js.
// One scan cycle runs the task stubs queued by startCycle(); each stub calls
// a program instance. Execution is never recursive in JS, so it can stop
// after any instruction (breakpoints, stepping, instruction budgets).

const { compile } = require("./compiler");
const types = require("./types");
const functions = require("./functions");
const storage = require("./storage");
const LIMITS = require("./limits");
const { ProcessImage, parseAddress } = require("./image");

const MAX_STEPS = 200000;

class VirtualMachine {
  // options: clock, image (shared ProcessImage) or imageSize (words per area)
  constructor(program, options = {}) {
    this.program = typeof program === "string" ? compile(program) : program;
    this.breakpoints = new Set();
    this.clock = options.clock || null;   // injected; no Date.now in engine core
    this.now = 0;
    this.globals = null;
    this.image = options.image || new ProcessImage(options.imageSize);
    this.located = this.program.globals
      .map((g, slot) => ({ g, slot }))
      .filter(x => x.g.address)
      .map(x => {
        const addr = parseAddress(x.g.address);
        try {
          this.image.check(addr, x.g.address);
        } catch (error) {
          if (x.g.line !== undefined) error.line = x.g.line;
          throw error;
        }
        return { slot: x.slot, addr, type: this.program.types[x.g.t].n };
      });
    this.reset();
  }

  // mode "cold" (default) keeps PERSISTENT data, "warm" keeps RETAIN too.
  // %Q and %M are cleared; %I keeps the last values from the host.
  reset(options) {
    const mode = options && options.mode === "warm" ? "warm" : "cold";
    const fresh = storage.clone(this.program.templates[this.program.globalTemplate]);
    if (this.globals) storage.carryOver(this.program, this.globals, fresh, mode);
    this._bindImage(fresh);
    this.image.clear(["Q", "M"]);
    this.globals = fresh;
    this.pauseRequested = false;   // pause at the next statement boundary
    this.pauseDepth = Infinity;    // ...only at call depth <= pauseDepth
    this.lastPc = -1;              // address of the last executed instruction
    this.startCycle();
  }

  allStubs() {
    const stubs = [];
    for (const task of this.program.tasks) stubs.push.apply(stubs, task.stubs);
    return stubs;
  }

  // Located global slots read/write the process image, so every access path
  // (LOAD_G, ADDR_G + LOADX, VAR_IN_OUT refs, debugger) shares one memory.
  _bindImage(globals) {
    const image = this.image;
    for (const x of this.located) {
      Object.defineProperty(globals, x.slot, {
        get: () => image.read(x.addr, x.type),
        set: value => image.write(x.addr, x.type, value),
        enumerable: true,
        configurable: true
      });
    }
  }

  // Begins a scan cycle running the given task stubs (default: all tasks).
  startCycle(stubs) {
    this.queue = (stubs || this.allStubs()).slice();
    this.stack = [];
    this.aux = [];
    this.frames = [];
    this.self = null;
    this.pou = -1;
    this.steps = 0;
    this._resumeAt = -1;           // breakpoint address to skip when resuming
    this.halted = this.queue.length === 0;
    this.pc = this.halted ? 0 : this.queue.shift();
  }

  get depth() {
    return this.frames.length;
  }

  isStatementStart(address) {
    const instruction = this.program.code[address];
    return Boolean(instruction && instruction.stmt);
  }

  lineAt(address) {
    const instruction = this.program.code[address];
    return instruction && instruction.line !== undefined ? instruction.line : null;
  }

  get currentLine() {
    return this.halted ? null : this.lineAt(this.pc);
  }

  get currentPou() {
    return this.pou >= 0 ? this.program.pous[this.pou].name : null;
  }

  // Innermost first: [{ pou, line }]
  callStack() {
    const stack = [];
    if (this.halted || this.pou < 0) return stack;
    stack.push({ pou: this.currentPou, line: this.lineAt(this.pc) });
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const frame = this.frames[i];
      if (frame.pou >= 0) stack.push({ pou: this.program.pous[frame.pou].name, line: this.lineAt(frame.ret - 1) });
    }
    return stack;
  }

  locate(path) {
    return storage.locate(this.program, this.globals, path);
  }

  get(path) {
    const location = this.locate(path);
    return location.c[location.k];
  }

  set(path, value) {
    const location = this.locate(path);
    if (!storage.isScalarDesc(location.desc)) throw new Error(`${path} is not a scalar variable`);
    location.c[location.k] = storage.coerceTo(value, location.desc);
  }

  setBreakpoint(address) { this.breakpoints.add(address); }
  clearBreakpoint(address) { this.breakpoints.delete(address); }

  pop() {
    if (this.stack.length === 0) throw new Error("Stack underflow");
    return this.stack.pop();
  }

  coerce(value, typeId) {
    return storage.coerceTo(value, this.program.types[typeId]);
  }

  ref(slot) {
    const r = this.self[slot];
    if (!storage.isRef(r)) throw new Error("VAR_IN_OUT is not connected");
    return r;
  }

  popArgs(count) {
    if (this.stack.length < count) throw new Error("Stack underflow");
    return this.stack.splice(this.stack.length - count, count);
  }

  step() {
    if (this.halted) return { status: "halted", pc: this.pc };

    const instruction = this.program.code[this.pc];
    if (!instruction) throw new Error(`Invalid program counter: ${this.pc}`);

    this.lastPc = this.pc;
    this._resumeAt = -1;
    this.pc++;
    this.steps++;
    const op = instruction.op;
    const arg = instruction.arg;
    const stack = this.stack;

    switch (op) {
      case "PUSH": stack.push(arg); break;
      case "LOAD": stack.push(this.self[arg]); break;
      case "STORE": this.self[arg.s] = this.coerce(this.pop(), arg.t); break;
      case "LOAD_G": stack.push(this.globals[arg]); break;
      case "STORE_G": this.globals[arg.s] = this.coerce(this.pop(), arg.t); break;
      case "LOAD_REF": {
        const r = this.ref(arg);
        stack.push(r.c[r.k]);
        break;
      }
      case "STORE_REF": {
        const r = this.ref(arg.s);
        r.c[r.k] = this.coerce(this.pop(), arg.t);
        break;
      }

      // (container, key) addressing
      case "ADDR": stack.push(this.self, arg); break;
      case "ADDR_G": stack.push(this.globals, arg); break;
      case "ADDR_REF": {
        const r = this.ref(arg);
        stack.push(r.c, r.k);
        break;
      }
      case "FIELD": {
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k], arg);
        break;
      }
      case "INDEX": {
        const indices = this.popArgs(arg.length);
        let offset = 0;
        for (let i = 0; i < arg.length; i++) {
          const n = Math.trunc(Number(indices[i]));
          const lo = arg[i][0];
          const size = arg[i][1];
          if (!(n >= lo && n < lo + size)) {
            throw new Error(`Array index ${indices[i]} out of bounds [${lo}..${lo + size - 1}]`);
          }
          offset = offset * size + (n - lo);
        }
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k], offset);
        break;
      }
      case "LOADX": {
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k]);
        break;
      }
      case "STOREX": {
        const v = this.pop();
        const k = this.pop();
        const c = this.pop();
        c[k] = this.coerce(v, arg);
        break;
      }
      case "STORE_RAW": {
        const v = this.pop();
        const k = this.pop();
        const c = this.pop();
        c[k] = v;
        break;
      }
      case "MKREF": {
        const k = this.pop();
        const c = this.pop();
        stack.push(storage.makeRef(c, k));
        break;
      }

      case "DUP": stack.push(stack[stack.length - 1]); break;
      case "POP": this.pop(); break;
      case "TO_AUX": this.aux.push(this.pop()); break;
      case "AUX": stack.push(this.aux[this.aux.length - 1]); break;
      case "FROM_AUX": stack.push(this.aux.pop()); break;

      case "NEG": stack.push(-Number(this.pop())); break;
      case "NOT": stack.push(!this.pop()); break;
      case "BNOT": stack.push(types.bitNot(this.pop(), arg)); break;
      case "BIT": {
        const r = this.pop();
        const l = this.pop();
        stack.push(types.bitwise(arg.op, l, r, arg.t));
        break;
      }
      case "ADD": case "SUB": case "MUL": case "DIV": case "IDIV": case "MOD": case "POW":
      case "EQ": case "NE": case "LT": case "LE": case "GT": case "GE":
      case "AND": case "OR": case "XOR": {
        const r = this.pop();
        const l = this.pop();
        stack.push(this.binary(op, l, r));
        break;
      }

      case "JUMP": this.pc = arg; break;
      case "JUMP_IF_FALSE": if (!this.pop()) this.pc = arg; break;

      case "ALLOC":
        stack.push(storage.clone(this.program.templates[this.program.pous[arg].template]));
        break;
      case "CALL_FN": case "CALL_FB": {
        const target = this.pop();
        if (this.frames.length >= LIMITS.CALL_DEPTH) {
          throw new Error(`Call depth limit (${LIMITS.CALL_DEPTH}) exceeded`);
        }
        this.frames.push({ ret: this.pc, self: this.self, pou: this.pou });
        this.self = target;
        this.pou = arg;
        this.pc = this.program.pous[arg].entry;
        break;
      }
      case "RET": {
        const locals = this.self;
        const isFunction = this.program.pous[this.pou].kind === "FUNCTION";
        const frame = this.frames.pop();
        this.pc = frame.ret;
        this.self = frame.self;
        this.pou = frame.pou;
        if (isFunction) stack.push(locals);
        break;
      }
      case "CALL_STD": {
        const fb = this.pop();
        fb.ENO = true;
        fb.execute(this.now);
        break;
      }
      case "CALL_STDFN": {
        const args = this.popArgs(arg.argc);
        if (arg.eno) this._withEno(() => functions.call(arg.name, args, arg.t), arg.d);
        else stack.push(functions.call(arg.name, args, arg.t));
        break;
      }
      case "CONV": {
        const value = this.pop();
        if (arg.eno) this._withEno(() => functions.convert(value, arg.from, arg.to, arg.mode), arg.d);
        else stack.push(functions.convert(value, arg.from, arg.to, arg.mode));
        break;
      }
      case "INIT": this.self[arg.s] = storage.clone(this.program.templates[arg.tpl]); break;
      case "END":
        if (this.queue.length > 0) {
          this.pc = this.queue.shift();
          this.self = null;
          this.pou = -1;
        } else {
          this.halted = true;
        }
        break;

      default: throw new Error(`Unknown opcode: ${op}`);
    }

    return { status: this.halted ? "halted" : "running", pc: this.pc };
  }

  // Standard function call with ENO connected: pushes the result and ENO.
  // A runtime error gives ENO = FALSE and the default result instead.
  _withEno(call, fallback) {
    let result;
    let ok = true;
    try {
      result = call();
    } catch (error) {
      result = fallback;
      ok = false;
    }
    this.stack.push(result, ok);
  }

  binary(op, left, right) {
    switch (op) {
      case "ADD": return Number(left) + Number(right);
      case "SUB": return Number(left) - Number(right);
      case "MUL": return Number(left) * Number(right);
      case "DIV":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Number(left) / Number(right);
      case "IDIV":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Math.trunc(Number(left) / Number(right));
      case "MOD":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Number(left) % Number(right);
      case "POW": return Math.pow(Number(left), Number(right));
      case "EQ": return left === right;
      case "NE": return left !== right;
      case "LT": return left < right;
      case "LE": return left <= right;
      case "GT": return left > right;
      case "GE": return left >= right;
      case "AND": return Boolean(left) && Boolean(right);
      case "OR": return Boolean(left) || Boolean(right);
      case "XOR": return Boolean(left) !== Boolean(right);
    }
    throw new Error(`Unknown operator ${op}`);
  }

  // Executes until the cycle ends, a breakpoint, a requested pause at a
  // statement boundary, or `budget` instructions (status "running").
  // `maxSteps` is the per-cycle watchdog and throws when exceeded.
  run({ maxSteps = MAX_STEPS, budget = Infinity } = {}) {
    let executed = 0;

    while (!this.halted) {
      if (this.pc !== this._resumeAt) {
        if (this.breakpoints.has(this.pc)) return this._pause("breakpoint");
        if (this.pauseRequested && this.isStatementStart(this.pc) && this.frames.length <= this.pauseDepth) {
          return this._pause("step");
        }
      }
      if (executed >= budget) return { status: "running", pc: this.pc };
      if (this.steps >= maxSteps) {
        throw new Error(`Step limit (${maxSteps}) exceeded`);
      }
      this.step();
      executed++;
    }

    return { status: "halted", pc: this.pc };
  }

  _pause(reason) {
    this.pauseRequested = false;
    this.pauseDepth = Infinity;
    this._resumeAt = this.pc;
    return { status: "paused", pc: this.pc, reason, line: this.lineAt(this.pc) };
  }

  readInputs(io) {
    for (const entry of this.program.io.inputs) {
      if (!Object.prototype.hasOwnProperty.call(io, entry.key)) continue;
      const value = this.coerce(io[entry.key], entry.t);
      if (entry.field < 0) this.globals[entry.slot] = value;
      else this.globals[entry.slot][entry.field] = value;
    }
  }

  writeOutputs(io) {
    for (const entry of this.program.io.outputs) {
      const value = entry.field < 0 ? this.globals[entry.slot] : this.globals[entry.slot][entry.field];
      io[entry.key] = Array.isArray(value) ? storage.clone(value) : value;
    }
  }

  scan(io = {}, options = {}) {
    this.now = options.now !== undefined ? options.now
           : (this.clock ? this.clock() : this.now);
    this.readInputs(io);
    this.startCycle();
    const result = this.run(options);
    this.writeOutputs(io);
    return result;
  }
}

module.exports = { VirtualMachine, MAX_STEPS };

  }, {"./compiler":1,"./types":4,"./functions":6,"./storage":11,"./limits":8,"./image":9}] /* engine-js/vm.js */,
  [function (module, exports, require) {
// Runtime storage helpers shared by the VM and the debugger: cloning values,
// assignment coercion by runtime type, references for VAR_IN_OUT, RETAIN
// handling and resolution of variable paths such as "Main.Motor.Speed".

const types = require("./types");
const stdlib = require("./stdlib");
const values = require("./values");

function isRef(v) {
  return v !== null && typeof v === "object" && v.$ref === true;
}

function makeRef(c, k) {
  return { $ref: true, c, k };
}

// Deep copy; turns template markers { $fb } into live standard FB instances.
function clone(v) {
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = clone(v[i]);
    return out;
  }
  if (v !== null && typeof v === "object") {
    if (v.$fb) {
      const instance = stdlib.instantiate(v.$fb);
      if (v.init) Object.assign(instance, v.init);
      return instance;
    }
    if (v.$ref) return v;
    if (typeof v.execute === "function") {
      const copy = stdlib.instantiate(v.kind);
      for (const key of Object.keys(v)) if (typeof v[key] !== "function") copy[key] = v[key];
      return copy;
    }
  }
  return v;
}

function coerceTo(value, desc) {
  switch (desc.k) {
    case "e": return types.coerce(value, desc.n, desc.len);
    case "en": {
      const n = Math.trunc(Number(value));
      if (desc.nums.indexOf(n) === -1) throw new Error(`${value} is not a valid ${desc.d}`);
      return n;
    }
    case "sr": {
      const n = types.coerce(value, desc.n);
      if (n < desc.lo || n > desc.hi) throw new Error(`Value ${n} is outside the subrange ${desc.d}`);
      return n;
    }
    case "a":
      if (!Array.isArray(value)) throw new Error(`Cannot assign this value to ${desc.d}`);
      if (value.length !== desc.size) throw new Error(`Array value does not match ${desc.d}`);
      return clone(value);
    case "st":
      if (!Array.isArray(value)) throw new Error(`Cannot assign this value to ${desc.d}`);
      if (value.length !== desc.f.length) throw new Error(`Structure value does not match ${desc.d}`);
      return clone(value);
  }
  throw new Error(`Cannot assign to function block ${desc.d}`);
}

function isScalarDesc(desc) {
  return desc.k === "e" || desc.k === "en" || desc.k === "sr";
}

function format(value, desc) {
  if (desc.k === "en") {
    const i = desc.nums.indexOf(value);
    return i === -1 ? String(value) : desc.names[i];
  }
  return values.formatElementary(value, desc.n);
}

// Accepts ST literal text (or a JS primitive) for a scalar runtime type.
function parseFor(input, desc) {
  if (!isScalarDesc(desc)) throw new Error(`Cannot force structured value of type ${desc.d}`);
  if (typeof input !== "string") return coerceTo(input, desc);
  if (desc.k === "en") {
    const text = input.trim().replace(/^\w+#/, "").toUpperCase();
    const i = desc.names.map(n => n.toUpperCase()).indexOf(text);
    return coerceTo(i === -1 ? Number(text) : desc.nums[i], desc);
  }
  return coerceTo(values.parseElementary(input, desc.n), desc);
}

// ---------------------------------------------------------- RETAIN data

function kept(flags, mode) {
  return flags.persistent || (mode === "warm" && flags.retain);
}

function carryInside(program, oldValue, newValue, desc, mode) {
  if (desc.k === "fb") {
    program.pous[desc.pou].vars.forEach((v, slot) => {
      if (v.ref) return;
      if (kept(v, mode)) newValue[slot] = clone(oldValue[slot]);
      else carryInside(program, oldValue[slot], newValue[slot], program.types[v.t], mode);
    });
  } else if (desc.k === "a") {
    const element = program.types[desc.e];
    if (element.k !== "fb" && element.k !== "a") return;
    for (let i = 0; i < newValue.length; i++) carryInside(program, oldValue[i], newValue[i], element, mode);
  }
}

// Copies RETAIN (warm restart) and PERSISTENT (warm and cold) values.
function carryOver(program, oldGlobals, newGlobals, mode) {
  program.globals.forEach((g, slot) => {
    if (kept(g, mode)) newGlobals[slot] = clone(oldGlobals[slot]);
    else carryInside(program, oldGlobals[slot], newGlobals[slot], program.types[g.t], mode);
  });
}

// --------------------------------------------------------------- paths

function parsePath(text) {
  const source = String(text).trim();
  let match = /^(%[IQM][XBWDL]\d+(?:\.\d+)*|[A-Za-z_]\w*)/i.exec(source);
  if (!match) throw new Error(`Invalid variable path ${text}`);
  const segments = [{ name: match[1] }];
  let rest = source.slice(match[0].length);
  while (rest.length > 0) {
    if ((match = /^\.([A-Za-z_]\w*)/.exec(rest))) {
      segments.push({ name: match[1] });
    } else if ((match = /^\[\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\]/.exec(rest))) {
      segments.push({ index: match[1].split(",").map(Number) });
    } else {
      throw new Error(`Invalid variable path ${text}`);
    }
    rest = rest.slice(match[0].length);
  }
  return segments;
}

// Returns { c, k, desc } for a path. With a single program instance, its
// variables can be named without the instance prefix.
function locate(program, globals, text) {
  const segments = parsePath(text);
  const first = segments[0].name.toUpperCase();
  let slot = program.globalIndex[first];
  let i = 1;
  if (slot === undefined) {
    if (program.instances.length !== 1) throw new Error(`Unknown variable ${segments[0].name}`);
    slot = program.instances[0].slot;
    i = 0;
  }
  let c = globals;
  let k = slot;
  let desc = program.types[program.globals[slot].t];

  for (; i < segments.length; i++) {
    const seg = segments[i];
    const value = c[k];
    if (seg.name !== undefined) {
      const upper = seg.name.toUpperCase();
      if (desc.k === "st") {
        const f = desc.f.map(x => x.n.toUpperCase()).indexOf(upper);
        if (f === -1) throw new Error(`${desc.d} has no field ${seg.name}`);
        c = value;
        k = f;
        desc = program.types[desc.f[f].t];
      } else if (desc.k === "fb") {
        const pou = program.pous[desc.pou];
        const s = pou.index[upper];
        if (s === undefined) throw new Error(`Unknown variable ${seg.name}`);
        c = value;
        k = s;
        desc = program.types[pou.vars[s].t];
        if (pou.vars[s].ref) {
          const r = c[k];
          if (!isRef(r)) throw new Error(`${seg.name} is not connected`);
          c = r.c;
          k = r.k;
        }
      } else if (desc.k === "sfb") {
        const ft = stdlib.fieldType(desc.n, upper);
        if (!ft) throw new Error(`${desc.n} has no field ${seg.name}`);
        c = value;
        k = upper;
        desc = { k: "e", n: ft, d: ft };
      } else {
        throw new Error(`${text}: ${seg.name} is not a member`);
      }
    } else {
      if (desc.k !== "a" || seg.index.length !== desc.dims.length) throw new Error(`${text}: invalid index`);
      let offset = 0;
      desc.dims.forEach((d, j) => {
        const n = seg.index[j];
        if (n < d[0] || n >= d[0] + d[1]) throw new Error(`Index ${n} out of bounds [${d[0]}..${d[0] + d[1] - 1}]`);
        offset = offset * d[1] + (n - d[0]);
      });
      c = value;
      k = offset;
      desc = program.types[desc.e];
    }
  }
  return { c, k, desc };
}

module.exports = {
  isRef, makeRef, clone, coerceTo, isScalarDesc, format, parseFor, carryOver, parsePath, locate
};

  }, {"./types":4,"./stdlib":5,"./values":7}] /* engine-js/storage.js */,
  [function (module, exports, require) {
// Public entry point of the portable engine; also the bundle entry.

const { tokenize, KEYWORDS } = require("./lexer");
const { parse } = require("./parser");
const { compile } = require("./compiler");
const { VirtualMachine } = require("./vm");
const { ScanScheduler } = require("./scheduler");
const { Debugger } = require("./debugger");
const { Runtime } = require("./runtime");
const { Protocol } = require("./protocol");
const { ProcessImage, parseAddress, fits } = require("./image");
const stdlib = require("./stdlib");
const functions = require("./functions");
const types = require("./types");
const files = require("./files");

module.exports = {
  tokenize, parse, compile,
  VirtualMachine, ScanScheduler, Debugger, Runtime, Protocol, ProcessImage, parseAddress, files,
  // Used by the ladder editor (web-ide/ladder/ld-*.js):
  stdlib, functions, types, KEYWORDS, fits
};

  }, {"./lexer":3,"./parser":2,"./compiler":1,"./vm":10,"./scheduler":13,"./debugger":14,"./runtime":15,"./protocol":17,"./image":9,"./stdlib":5,"./functions":6,"./types":4,"./files":16}] /* engine-js/index.js */,
  [function (module, exports, require) {
// PLC scan cycle: read inputs -> execute due tasks -> write outputs.
// The host calls tick() often (e.g. every 1 ms); execution is sliced into
// `budget` instructions per tick so networking and watchdogs keep running.
// Tasks: INTERVAL tasks run when their period has elapsed, tasks without
// INTERVAL run every `cycleTimeMs`, SINGLE tasks on a rising edge of their
// BOOL global. Due tasks run in priority order within one cycle
// (non-preemptive). Time is injected through `clock`.

const { MAX_STEPS } = require("./vm");

class ScanScheduler {
  constructor(vm, options = {}) {
    if (typeof options.clock !== "function") throw new Error("ScanScheduler needs a clock()");
    this.vm = vm;
    this.clock = options.clock;
    this.binding = options.binding || null;       // { sample(): io, commit(io) }
    this.io = options.io || {};
    this.cycleTimeMs = options.cycleTimeMs !== undefined ? options.cycleTimeMs : 100;
    this.budget = options.budget !== undefined ? options.budget : 2000;
    this.watchdogSteps = options.watchdogSteps !== undefined ? options.watchdogSteps : MAX_STEPS;
    this.statsIntervalMs = options.statsIntervalMs || 0;   // 0 = a cycle event every cycle
    this.beforeCycle = options.beforeCycle || null;       // host hook, runs before inputs are read
    this.onEvent = options.onEvent || null;

    this.state = "stopped";        // stopped | running | paused | error
    this.cycleActive = false;
    this.lastStart = -Infinity;
    this.lastStatsEmit = -Infinity;
    this.period = this.cycleTimeMs;
    this.taskState = vm.program.tasks.map(() => ({ last: -Infinity, level: false }));
    this.stats = { cycles: 0, lastMs: 0, maxMs: 0, lastSteps: 0, overruns: 0 };
  }

  emit(event) {
    if (this.onEvent) this.onEvent(event);
  }

  start() {
    if (this.state === "running") return;
    this.state = "running";
    this.emit({ evt: "running" });
  }

  // From stopped/error this enters paused between cycles, so stepping can begin.
  pause() {
    if (this.state === "paused") return;
    if (this.state === "running" && this.cycleActive) {
      this.vm.pauseRequested = true;
      this.vm.pauseDepth = Infinity;
    } else {
      this._paused("pause");
    }
  }

  stop() {
    this.state = "stopped";
    this.cycleActive = false;
    this.vm.pauseRequested = false;
    this.vm.pauseDepth = Infinity;
    this.emit({ evt: "stopped" });
  }

  tick() {
    if (this.state !== "running") return this.state;

    if (!this.cycleActive) {
      const now = this.clock();
      const stubs = this._dueStubs(now);
      if (!stubs || !this._beginCycle(now, stubs)) return this.state;
    }

    const result = this._run(this.budget);
    if (!result) return this.state;
    if (result.status === "paused") {
      this._paused(result.reason === "breakpoint" ? "breakpoint" : "pause");
    } else if (result.status === "halted" && this._endCycle() && this.vm.pauseRequested) {
      this.vm.pauseRequested = false;
      this._paused("pause");
    }
    return this.state;
  }

  // Debug stepping while paused. mode: "into" | "over" | "out" |
  // "instruction" | "cycle". A step that runs off the end of the cycle
  // continues into the next cycle (all tasks) and stops at its first statement.
  advance(mode) {
    if (this.state !== "paused") throw new Error(`Cannot step while ${this.state}`);
    const fresh = !this.cycleActive;
    if (fresh && !this._beginCycle(this.clock(), this.vm.allStubs())) return;

    if (mode === "instruction") {
      try {
        this.vm.step();
      } catch (error) {
        this._fail(error);
        return;
      }
      if (this.vm.halted && !this._endCycle()) return;
      this._paused("step");
      return;
    }

    const depth = this.vm.depth;
    if (mode === "out" && (fresh || depth <= 1)) mode = "cycle";
    if (fresh && mode === "over") mode = "into";
    this.vm.pauseRequested = mode !== "cycle";
    this.vm.pauseDepth = mode === "over" ? Math.max(depth, 1) : mode === "out" ? depth - 1 : Infinity;
    let crossedCycle = false;
    for (;;) {
      const result = this._run(Infinity);
      if (!result) return;
      if (result.status === "paused") {
        this._paused(result.reason === "breakpoint" ? "breakpoint" : "step");
        return;
      }
      if (!this._endCycle()) return;
      if (mode === "cycle" || crossedCycle) {
        this.vm.pauseRequested = false;
        this.vm.pauseDepth = Infinity;
        this._paused("step");
        return;
      }
      crossedCycle = true;
      this.vm.pauseDepth = Infinity;
      if (!this._beginCycle(this.clock(), this.vm.allStubs())) return;
    }
  }

  // Stubs of the tasks due at `now`, in priority order, or null.
  _dueStubs(now) {
    const stubs = [];
    let period = Infinity;
    this.vm.program.tasks.forEach((task, i) => {
      const state = this.taskState[i];
      let due;
      if (task.single !== null) {
        const level = Boolean(this.vm.globals[task.single]);
        due = level && !state.level;
        state.level = level;
      } else {
        const interval = task.interval || this.cycleTimeMs;
        due = now - state.last >= interval;
        if (due) {
          state.last = now - state.last < 2 * interval ? state.last + interval : now;
          period = Math.min(period, interval);
        }
      }
      if (due) stubs.push.apply(stubs, task.stubs);
    });
    this.period = period === Infinity ? this.cycleTimeMs : period;
    return stubs.length > 0 ? stubs : null;
  }

  _beginCycle(now, stubs) {
    try {
      this.lastStart = now;
      this.vm.now = now;
      if (this.beforeCycle) this.beforeCycle();
      if (this.binding) this.io = this.binding.sample();
      this.vm.readInputs(this.io);
      this.vm.startCycle(stubs);
      this.cycleActive = true;
      this.cycleDebugged = false;
      return true;
    } catch (error) {
      this._fail(error);
      return false;
    }
  }

  _endCycle() {
    try {
      this.vm.writeOutputs(this.io);
      if (this.binding) this.binding.commit(this.io);
    } catch (error) {
      this._fail(error);
      return false;
    }
    this.cycleActive = false;

    const elapsed = this.clock() - this.lastStart;
    // Time spent halted in the debugger is not execution time.
    const timed = !this.cycleDebugged;
    const overrun = timed && elapsed > this.period;
    this.stats.cycles++;
    this.stats.lastSteps = this.vm.steps;
    if (timed) {
      this.stats.lastMs = elapsed;
      if (elapsed > this.stats.maxMs) this.stats.maxMs = elapsed;
    }
    if (overrun) this.stats.overruns++;
    const now = this.lastStart + elapsed;
    if (this.state !== "running" || now - this.lastStatsEmit >= this.statsIntervalMs) {
      this.lastStatsEmit = now;
      this.emit({
        evt: "cycle", n: this.stats.cycles, timeMs: this.stats.lastMs, maxMs: this.stats.maxMs,
        steps: this.vm.steps, overrun, overruns: this.stats.overruns, debugged: !timed
      });
    }
    return true;
  }

  _run(budget) {
    try {
      return this.vm.run({ budget, maxSteps: this.watchdogSteps });
    } catch (error) {
      this._fail(error);
      return null;
    }
  }

  _paused(reason) {
    this.state = "paused";
    if (this.cycleActive) this.cycleDebugged = true;
    this.emit({
      evt: "paused",
      reason,
      line: this.cycleActive ? this.vm.currentLine : null,
      pc: this.cycleActive ? this.vm.pc : null,
      pou: this.cycleActive ? this.vm.currentPou : null,
      stack: this.cycleActive ? this.vm.callStack() : []
    });
  }

  _fail(error) {
    this.state = "error";
    this.cycleActive = false;
    this.vm.pauseRequested = false;
    this.vm.pauseDepth = Infinity;
    this.emit({
      evt: "error",
      msg: error && error.message ? error.message : String(error),
      line: this.vm.lineAt(this.vm.lastPc),
      pou: this.vm.currentPou
    });
  }
}

module.exports = { ScanScheduler };

  }, {"./vm":10}] /* engine-js/scheduler.js */,
  [function (module, exports, require) {
// Source-level debugging on top of the VM: line breakpoints, stepping,
// variable watch and forcing. Stepping is delegated to the scheduler because
// a step may end the scan cycle (outputs written) and start the next.
//
// Variables are addressed by path: "G_Speed", "%IX0.0", "Main.Motor.Q",
// "Main.Hist[3]", "Main.Grid[1,2]". With a single program instance and no
// CONFIGURATION, that program's variables are shown without the prefix.

const storage = require("./storage");
const stdlib = require("./stdlib");
const LIMITS = require("./limits");

function elementLabel(offset, dims) {
  const parts = [];
  let rest = offset;
  for (let i = dims.length - 1; i >= 0; i--) {
    parts.unshift(dims[i][0] + (rest % dims[i][1]));
    rest = Math.floor(rest / dims[i][1]);
  }
  return `[${parts.join(",")}]`;
}

class Debugger {
  constructor(vm, scheduler) {
    this.vm = vm;
    this.scheduler = scheduler;
    this.breakpointLines = [];
    this.lineAddresses = new Map();   // line -> [statement start addresses]

    this.vm.program.code.forEach((instruction, address) => {
      if (!instruction.stmt) return;
      if (!this.lineAddresses.has(instruction.line)) this.lineAddresses.set(instruction.line, []);
      this.lineAddresses.get(instruction.line).push(address);
    });
    this.statementLines = Array.from(this.lineAddresses.keys()).sort((a, b) => a - b);
    this.entries = this.buildWatch();
  }

  // A requested line without code moves to the next line that has a
  // statement, as most IDEs do. Returns the lines actually armed.
  setBreakpoints(lines) {
    this.vm.breakpoints.clear();
    const armed = [];
    for (const requested of lines) {
      const line = this.resolveLine(Number(requested));
      if (line === null || armed.indexOf(line) !== -1) continue;
      armed.push(line);
      this.lineAddresses.get(line).forEach(address => this.vm.breakpoints.add(address));
    }
    this.breakpointLines = armed.sort((a, b) => a - b);
    return this.breakpointLines;
  }

  resolveLine(line) {
    for (const candidate of this.statementLines) {
      if (candidate >= line) return candidate;
    }
    return null;
  }

  get currentLine() {
    return this.scheduler.cycleActive ? this.vm.currentLine : null;
  }

  // Step into enters FUNCTION / FUNCTION_BLOCK calls, step over runs them,
  // step out finishes the current POU (at program level: the scan cycle).
  stepInto() { this.scheduler.advance("into"); }
  stepOver() { this.scheduler.advance("over"); }
  stepOut() { this.scheduler.advance("out"); }
  stepInstruction() { this.scheduler.advance("instruction"); }

  // ---------------------------------------------------------------- watch

  buildWatch() {
    const program = this.vm.program;
    const entries = [];

    const add = (path, desc, kind, depth, keys) => {
      const entry = { path, type: desc.d, kind, depth, leaf: storage.isScalarDesc(desc) };
      entries.push(entry);
      if (entry.leaf) {
        entry.keys = keys;
        entry.desc = desc;
        return;
      }
      if (desc.k === "st") {
        desc.f.forEach((f, i) => add(`${path}.${f.n}`, program.types[f.t], "", depth + 1, keys.concat(i)));
      } else if (desc.k === "fb") {
        addVars(program.pous[desc.pou], path + ".", depth + 1, keys);
      } else if (desc.k === "sfb") {
        for (const field of stdlib.fieldNames(desc.n)) {
          const ft = stdlib.fieldType(desc.n, field);
          add(`${path}.${field}`, { k: "e", n: ft, d: ft }, "", depth + 1, keys.concat(field));
        }
      } else if (desc.k === "a") {
        const count = Math.min(desc.size, LIMITS.WATCH_ARRAY_ELEMENTS);
        for (let i = 0; i < count; i++) {
          add(path + elementLabel(i, desc.dims), program.types[desc.e], "", depth + 1, keys.concat(i));
        }
      }
    };

    const addVars = (pou, prefix, depth, keys) => {
      pou.vars.forEach((v, slot) => {
        if (!v.hidden) add(prefix + v.n, program.types[v.t], v.s, depth, keys.concat(slot));
      });
    };

    const flatten = !program.configured && program.instances.length === 1;
    program.globals.forEach((g, slot) => {
      const desc = program.types[g.t];
      if (g.s === "INSTANCE" && flatten) addVars(program.pous[desc.pou], "", 0, [slot]);
      else add(g.n, desc, g.s === "INSTANCE" ? "PROGRAM" : g.s, 0, [slot]);
    });
    return entries;
  }

  // Watch layout for the IDE: [{ path, type, kind, depth, leaf }]
  watchList() {
    return this.entries.map(e => ({ path: e.path, type: e.type, kind: e.kind, depth: e.depth, leaf: e.leaf }));
  }

  read(keys) {
    let value = this.vm.globals;
    for (const key of keys) {
      if (value === null || value === undefined) return null;
      value = value[key];
      if (storage.isRef(value)) value = value.c[value.k];
    }
    return value === undefined ? null : value;
  }

  // { path: display text } for every scalar in the watch list.
  snapshot() {
    const data = {};
    for (const entry of this.entries) {
      if (!entry.leaf) continue;
      const value = this.read(entry.keys);
      data[entry.path] = value === null ? "-" : storage.format(value, entry.desc);
    }
    return data;
  }

  get(path) {
    return this.vm.get(path);
  }

  // value: ST literal text ("TRUE", "T#2s", "16#FF", "Red") or a JS primitive.
  write(path, value) {
    const location = this.vm.locate(path);
    location.c[location.k] = storage.parseFor(value, location.desc);
  }
}

module.exports = { Debugger };

  }, {"./storage":11,"./stdlib":5,"./limits":8}] /* engine-js/debugger.js */,
  [function (module, exports, require) {
// Top-level facade used by the host (firmware bridge, browser simulator or
// tests): load source, control execution, debug, and inspect state.

const { compile } = require("./compiler");
const { VirtualMachine } = require("./vm");
const { ScanScheduler } = require("./scheduler");
const { Debugger } = require("./debugger");
const { ProcessImage } = require("./image");
const { FileService } = require("./files");

class Runtime {
  // options: clock (required), binding | io, cycleTimeMs, budget, watchdogSteps,
  //          statsIntervalMs, onEvent, image | imageSize (words per area, default 4000),
  //          storage (file adapter of the target, see files.js; without it fs* answer ENODEV)
  constructor(options = {}) {
    this.options = options;
    this.onEvent = options.onEvent || null;
    this.breakpointLines = [];
    this.image = options.image || new ProcessImage(options.imageSize);
    this.pendingImage = [];
    this.vm = null;
    this.scheduler = null;
    this.debugger = null;
    this.files = new FileService(options.storage || null, event => this.emit(event));
  }

  emit(event) {
    if (this.onEvent) this.onEvent(event);
  }

  load(source) {
    let program;
    let vm;
    try {
      program = compile(source);
      vm = new VirtualMachine(program, { image: this.image });
    } catch (error) {
      const result = {
        evt: "compiled",
        ok: false,
        errors: [{
          line: error.line !== undefined ? error.line : null,
          column: error.column !== undefined ? error.column : null,
          msg: error.message
        }]
      };
      this.emit(result);
      return result;
    }

    if (this.scheduler) this.scheduler.stop();
    this.vm = vm;
    this.scheduler = new ScanScheduler(this.vm, {
      clock: this.options.clock,
      binding: this.options.binding,
      io: this.options.io,
      cycleTimeMs: this.options.cycleTimeMs,
      budget: this.options.budget,
      watchdogSteps: this.options.watchdogSteps,
      statsIntervalMs: this.options.statsIntervalMs,
      beforeCycle: () => this._applyImageWrites(),
      onEvent: event => this._forward(event)
    });
    this.debugger = new Debugger(this.vm, this.scheduler);

    const result = {
      evt: "compiled",
      ok: true,
      errors: [],
      lines: this.debugger.statementLines,
      breakpoints: this.debugger.setBreakpoints(this.breakpointLines),
      watch: this.debugger.watchList(),
      pous: program.pous.map(p => ({ name: p.name, kind: p.kind })),
      tasks: program.tasks.map(t => ({ name: t.name, interval: t.interval, priority: t.priority, single: t.single !== null }))
    };
    this.emit(result);
    return result;
  }

  _forward(event) {
    this.emit(event);
    if (event.evt === "paused" || event.evt === "error") this.emitVars();
  }

  _loaded() {
    if (!this.scheduler) throw new Error("No program loaded");
  }

  run() { this._loaded(); this.scheduler.start(); }
  pause() { this._loaded(); this.scheduler.pause(); }
  stop() { this._loaded(); this.scheduler.stop(); }

  // mode "cold": defaults and initial values, PERSISTENT kept;
  // mode "warm": RETAIN and PERSISTENT kept.
  reset(mode) {
    this._loaded();
    this.scheduler.stop();
    this.vm.reset({ mode });
    this.emitVars();
  }

  step() { this._loaded(); this.debugger.stepInto(); }
  stepOver() { this._loaded(); this.debugger.stepOver(); }
  stepOut() { this._loaded(); this.debugger.stepOut(); }
  stepInstruction() { this._loaded(); this.debugger.stepInstruction(); }

  tick() {
    return this.scheduler ? this.scheduler.tick() : "empty";
  }

  setBreakpoints(lines) {
    this.breakpointLines = lines.slice();
    const armed = this.debugger ? this.debugger.setBreakpoints(lines) : [];
    this.emit({ evt: "breakpoints", lines: armed });
    return armed;
  }

  write(name, value) {
    this._loaded();
    this.debugger.write(name, value);
    this.emitVars();
  }

  // Display text of every watched scalar: { path: text }
  vars() {
    this._loaded();
    return this.debugger.snapshot();
  }

  // Raw value at a variable path.
  get(path) {
    this._loaded();
    return this.debugger.get(path);
  }

  emitVars() {
    if (this.debugger) this.emit({ evt: "vars", data: this.debugger.snapshot() });
  }

  // 16-bit words of area "I" | "Q" | "M" starting at word `start`.
  readImage(area, start, count) {
    return this.image.readWords(area, start, count);
  }

  // While a scan cycle is in progress, writes wait for the next cycle start
  // so the program sees a consistent image within one scan.
  writeImage(area, start, words) {
    this.image.readWords(area, start, words.length);
    if (this.scheduler && this.scheduler.cycleActive) this.pendingImage.push({ area, start, words: words.slice() });
    else this.image.writeWords(area, start, words);
  }

  _applyImageWrites() {
    const pending = this.pendingImage;
    this.pendingImage = [];
    for (const w of pending) this.image.writeWords(w.area, w.start, w.words);
  }

  getState() {
    if (!this.scheduler) return { state: "empty" };
    return {
      state: this.scheduler.state,
      line: this.debugger.currentLine,
      pc: this.scheduler.cycleActive ? this.vm.pc : null,
      pou: this.scheduler.cycleActive ? this.vm.currentPou : null,
      stack: this.scheduler.cycleActive ? this.vm.callStack() : [],
      breakpoints: this.debugger.breakpointLines,
      stats: Object.assign({}, this.scheduler.stats)
    };
  }
}

module.exports = { Runtime };

  }, {"./compiler":1,"./vm":10,"./scheduler":13,"./debugger":14,"./image":9,"./files":16}] /* engine-js/runtime.js */,
  [function (module, exports, require) {
// PLC file service: the fsList / fsRead / fsWrite / fsRemove / fsInfo protocol
// commands (web-ide/ladder/planB-Phase 4.md, "Storage layer").
//
// The engine does no I/O. The host passes a storage ADAPTER for its target
// (Runtime option `storage`); the service checks names, cuts files into
// chunks for the protocol, and saves atomically (write "<name>.tmp", then
// rename it over the name). An adapter therefore only moves whole files:
//
//   list(done(err, [{ name, size }]))   read(name, done(err, text))
//   write(name, text, done(err))        rename(from, to, done(err))
//   remove(name, done(err))             info(done(err, { total, used }))
//
// `done` may be called at once (C natives, browser storage) or later (async
// storage). Errors carry `code`: ENOENT, ENOSPC, EINVAL, EIO; without an
// adapter every command answers ENODEV. Sizes are UTF-8 bytes.
//
// createMemoryStorage() is a complete adapter with no I/O: tests use it, and
// the browser simulator uses it as its "simulated flash" with persist hooks.

const LIMITS = require("./limits");

const CHUNK = LIMITS.FILE_CHUNK_LENGTH;
const MAX_LENGTH = LIMITS.FILE_MAX_LENGTH;
const MAX_WRITES = 4;                         // files being received at the same time
const TMP = ".tmp";

// Portable names (LittleFS, FatFS long names, Linux): a base of
// [A-Za-z0-9_-]{1,32} and one or two extensions, e.g. "weigh.ld.json".
const NAME = /^[A-Za-z0-9_-]{1,32}(\.[A-Za-z0-9]{1,8}){1,2}$/;

function validName(name) {
  return typeof name === "string" && NAME.test(name) && name.slice(-TMP.length).toLowerCase() !== TMP;
}

function fsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// UTF-8 size of a string, without TextEncoder (JerryScript).
function byteLength(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
  }
  return n;
}

class FileService {
  // storage: an adapter or null; emit(event) sends protocol events.
  constructor(storage, emit) {
    this.storage = storage || null;
    this.emit = emit;
    this.writes = new Map();     // name -> { parts: [text], length }
    this.cache = null;           // { name, text } of the file being read in chunks
  }

  // Runs fn(storage) with errors turned into { evt: "error", cmd, code, msg }.
  _do(cmd, fn) {
    const fail = error => this.emit({ evt: "error", cmd, code: error.code || "EIO", msg: error.message });
    if (!this.storage) return fail(fsError("ENODEV", "This PLC has no file storage"));
    try {
      fn(this.storage, fail);
    } catch (error) {
      fail(error);
    }
  }

  _name(message) {
    if (!validName(message.name)) {
      throw fsError("EINVAL", `Invalid file name ${JSON.stringify(message.name)}: use letters, digits, _ or - (at most 32) and an extension`);
    }
    return message.name;
  }

  list() {
    this._do("fsList", (storage, fail) => {
      storage.list((err, files) => {
        if (err) return fail(err);
        storage.info((err2, info) => {
          if (err2) return fail(err2);
          this.emit({ evt: "fsList", files: files.filter(f => validName(f.name)), total: info.total, used: info.used });
        });
      });
    });
  }

  info() {
    this._do("fsInfo", (storage, fail) => {
      storage.info((err, info) => (err ? fail(err) : this.emit({ evt: "fsInfo", total: info.total, used: info.used })));
    });
  }

  // { name, offset } -> { evt: "fsData", name, offset, data, length, last }
  read(message) {
    this._do("fsRead", (storage, fail) => {
      const name = this._name(message);
      const offset = message.offset === undefined ? 0 : message.offset;
      if (!Number.isInteger(offset) || offset < 0) throw fsError("EINVAL", "offset must be an integer >= 0");
      const send = text => {
        if (offset > text.length) return fail(fsError("EINVAL", `offset ${offset} is past the end (${text.length})`));
        const data = text.slice(offset, offset + CHUNK);
        const last = offset + data.length >= text.length;
        this.cache = last ? null : { name, text };
        this.emit({ evt: "fsData", name, offset, data, length: text.length, last });
      };
      if (offset > 0 && this.cache && this.cache.name === name) return send(this.cache.text);
      storage.read(name, (err, text) => (err ? fail(err) : send(text)));
    });
  }

  // { name, offset, data, last } -> { evt: "fsWritten", name, offset, last }.
  // Chunks arrive in order; offset 0 starts the file again. On `last` the
  // whole text is written to "<name>.tmp" and renamed over the name, so the
  // old file stays intact until the new one is complete.
  write(message) {
    this._do("fsWrite", (storage, fail) => {
      const name = this._name(message);
      const offset = message.offset === undefined ? 0 : message.offset;
      if (typeof message.data !== "string") throw fsError("EINVAL", "fsWrite needs a data string");
      if (message.data.length > CHUNK) throw fsError("EINVAL", `A chunk may have at most ${CHUNK} characters`);
      if (offset === 0) {
        this.writes.delete(name);
        if (this.writes.size >= MAX_WRITES) throw fsError("EINVAL", `At most ${MAX_WRITES} files can be received at once`);
        this.writes.set(name, { parts: [], length: 0 });
      }
      const w = this.writes.get(name);
      if (!w || offset !== w.length) {
        throw fsError("EINVAL", `Chunk at offset ${offset} of ${name} is out of order (expected ${w ? w.length : 0})`);
      }
      if (w.length + message.data.length > MAX_LENGTH) {
        this.writes.delete(name);
        throw fsError("EINVAL", `A file may have at most ${MAX_LENGTH} characters`);
      }
      w.parts.push(message.data);
      w.length += message.data.length;
      if (!message.last) return this.emit({ evt: "fsWritten", name, offset, last: false });

      this.writes.delete(name);
      if (this.cache && this.cache.name === name) this.cache = null;
      const text = w.parts.join("");
      const tmp = name + TMP;
      // Errors name the file being saved, not its temporary copy.
      const undo = err => storage.remove(tmp, () => fail(fsError(err.code || "EIO", String(err.message).split(tmp).join(name))));
      storage.write(tmp, text, err => {
        if (err) return undo(err);
        storage.rename(tmp, name, err2 => {
          if (err2) return undo(err2);
          this.emit({ evt: "fsWritten", name, offset, last: true, size: byteLength(text) });
        });
      });
    });
  }

  remove(message) {
    this._do("fsRemove", (storage, fail) => {
      const name = this._name(message);
      if (this.cache && this.cache.name === name) this.cache = null;
      storage.remove(name, err => (err ? fail(err) : this.emit({ evt: "fsRemoved", name })));
    });
  }
}

// An adapter that keeps files in a JS object. options:
//   capacity: bytes (default 1 MB); write / rename beyond it fail with ENOSPC
//   load(): { name: text } to start from (e.g. read from browser storage)
//   save(files): called after every change (e.g. write to browser storage)
function createMemoryStorage(options) {
  const opts = options || {};
  const capacity = opts.capacity || 1024 * 1024;
  const files = Object.create(null);
  const initial = opts.load ? opts.load() : null;
  if (initial) for (const k of Object.keys(initial)) if (typeof initial[k] === "string") files[k] = initial[k];
  const used = () => Object.keys(files).reduce((n, k) => n + byteLength(files[k]), 0);
  const changed = () => { if (opts.save) opts.save(Object.assign({}, files)); };
  const missing = name => fsError("ENOENT", `No file ${name}`);
  return {
    list(done) {
      done(null, Object.keys(files).sort().map(name => ({ name, size: byteLength(files[name]) })));
    },
    read(name, done) {
      if (!(name in files)) return done(missing(name));
      done(null, files[name]);
    },
    write(name, text, done) {
      const before = name in files ? byteLength(files[name]) : 0;
      if (used() - before + byteLength(text) > capacity) return done(fsError("ENOSPC", `Not enough space for ${name}`));
      files[name] = text;
      changed();
      done(null);
    },
    rename(from, to, done) {
      if (!(from in files)) return done(missing(from));
      files[to] = files[from];
      delete files[from];
      changed();
      done(null);
    },
    remove(name, done) {
      if (!(name in files)) return done(missing(name));
      delete files[name];
      changed();
      done(null);
    },
    info(done) {
      done(null, { total: capacity, used: used() });
    }
  };
}

module.exports = { FileService, createMemoryStorage, validName, byteLength, CHUNK, MAX_LENGTH };

  }, {"./limits":8}] /* engine-js/files.js */,
  [function (module, exports, require) {
// JSON message protocol between the Web IDE and the runtime (see spec §4).
// Transport-agnostic: the host passes incoming text to handle() and supplies
// send(text) for outgoing messages (WebSocket on device, direct call in a
// browser simulator).

const LIMITS = require("./limits");

const MAX_SOURCE_LENGTH = LIMITS.SOURCE_MAX_LENGTH;

const COMMANDS = {
  load(runtime, message) {
    if (typeof message.src !== "string") throw new Error("load needs a src string");
    if (message.src.length > MAX_SOURCE_LENGTH) throw new Error("Source too large");
    runtime.load(message.src);
  },
  bp(runtime, message) {
    if (!Array.isArray(message.lines)) throw new Error("bp needs a lines array");
    runtime.setBreakpoints(message.lines.filter(line => Number.isInteger(line) && line > 0));
  },
  run: runtime => runtime.run(),
  pause: runtime => runtime.pause(),
  stop: runtime => runtime.stop(),
  reset(runtime, message) {
    if (message.mode !== undefined && message.mode !== "cold" && message.mode !== "warm") {
      throw new Error("reset mode must be cold or warm");
    }
    runtime.reset(message.mode);
  },
  step: runtime => runtime.step(),
  stepOver: runtime => runtime.stepOver(),
  stepOut: runtime => runtime.stepOut(),
  stepInstruction: runtime => runtime.stepInstruction(),
  write(runtime, message) {
    if (typeof message.var !== "string") throw new Error("write needs a var name");
    runtime.write(message.var, message.value);
  },
  state(runtime) {
    runtime.emit(Object.assign({ evt: "state" }, runtime.getState()));
  },
  vars(runtime) {
    runtime.emit({ evt: "vars", data: runtime.vars() });
  },
  imgRead(runtime, message) {
    checkArea(message);
    if (!Number.isInteger(message.count) || message.count < 1 || message.count > MAX_IMAGE_WORDS) {
      throw new Error(`imgRead count must be 1..${MAX_IMAGE_WORDS}`);
    }
    runtime.emit({ evt: "image", area: message.area, start: message.start,
      words: runtime.readImage(message.area, message.start, message.count) });
  },
  // PLC files (files.js): answered by fsList / fsData / fsWritten / fsRemoved /
  // fsInfo events, or { evt: "error", cmd, code, msg }, possibly later (async storage).
  fsList: runtime => runtime.files.list(),
  fsInfo: runtime => runtime.files.info(),
  fsRead: (runtime, message) => runtime.files.read(message),
  fsWrite: (runtime, message) => runtime.files.write(message),
  fsRemove: (runtime, message) => runtime.files.remove(message),
  imgWrite(runtime, message) {
    checkArea(message);
    const words = message.words;
    if (!Array.isArray(words) || words.length < 1 || words.length > MAX_IMAGE_WORDS ||
        !words.every(w => Number.isInteger(w) && w >= -32768 && w <= 65535)) {
      throw new Error(`imgWrite needs 1..${MAX_IMAGE_WORDS} integer words`);
    }
    runtime.writeImage(message.area, message.start, words);
  }
};

const MAX_IMAGE_WORDS = 125;   // same as one Modbus read

function checkArea(message) {
  if (message.area !== "I" && message.area !== "Q" && message.area !== "M") throw new Error("area must be I, Q or M");
  if (!Number.isInteger(message.start) || message.start < 0) throw new Error("start must be a word number >= 0");
}

class Protocol {
  constructor(runtime, send) {
    this.runtime = runtime;
    this.send = event => send(JSON.stringify(event));
    runtime.onEvent = this.send;
  }

  handle(text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch (error) {
      this.send({ evt: "error", msg: "Invalid JSON" });
      return;
    }
    if (!message || typeof message !== "object" ||
        !Object.prototype.hasOwnProperty.call(COMMANDS, message.cmd)) {
      this.send({ evt: "error", msg: "Unknown command" });
      return;
    }
    try {
      COMMANDS[message.cmd](this.runtime, message);
    } catch (error) {
      this.send({ evt: "error", cmd: message.cmd, msg: error.message });
    }
  }
}

module.exports = { Protocol, MAX_SOURCE_LENGTH };

  }, {"./limits":8}] /* engine-js/protocol.js */
];
var cache = [];
function load(id) {
  if (cache[id]) return cache[id].exports;
  var module = { exports: {} };
  cache[id] = module;
  defs[id][0].call(module.exports, module, module.exports, function (request) {
    if (!Object.prototype.hasOwnProperty.call(defs[id][1], request)) {
      throw new Error("Module not bundled: " + request);
    }
    return load(defs[id][1][request]);
  });
  return module.exports;
}
var entry = load(0);

})(typeof globalThis !== "undefined" ? globalThis : this);
