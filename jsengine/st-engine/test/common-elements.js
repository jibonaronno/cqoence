// IEC 61131-3 common elements: user POUs, data types, variable classes,
// literals, standard library and task configuration.
// Portable: runs under Node (`node test/common-elements.js`) and, bundled,
// under JerryScript.

const { check, equal, near, equalList, throws, finish } = require("./harness");
const { compile } = require("../engine-js/compiler");
const { VirtualMachine } = require("../engine-js/vm");
const { Runtime } = require("../engine-js/runtime");

function run(source, io, now) {
  const vm = new VirtualMachine(source);
  vm.scan(io || {}, { now: now || 0 });
  return vm;
}

// ----------------------------------------------------------- user POUs

check("FUNCTION with positional/formal arguments, VAR_IN_OUT, outputs and RETURN", () => {
  const vm = run(`
    FUNCTION Scale : REAL
      VAR_INPUT x : REAL; k : REAL := 2.0; END_VAR
      VAR_IN_OUT calls : INT; END_VAR
      VAR_OUTPUT clipped : BOOL; END_VAR
      calls := calls + 1;
      Scale := x * k;
      IF Scale > 100.0 THEN
        Scale := 100.0;
        clipped := TRUE;
        RETURN;
      END_IF;
      clipped := FALSE;
    END_FUNCTION
    FUNCTION AddTen
      VAR_IN_OUT n : INT; END_VAR
      n := n + 10;
    END_FUNCTION
    VAR a, b : REAL; n : INT; c1, c2 : BOOL; END_VAR
    a := Scale(3.0, 4.0, n);
    b := Scale(calls := n, x := 80.0, clipped => c2);
    AddTen(n);
  `);
  equal(vm.get("a"), 12, "positional");
  equal(vm.get("b"), 100, "clipped result");
  equal(vm.get("c2"), true, "output via =>");
  equal(vm.get("n"), 12, "VAR_IN_OUT by reference");
  throws(() => compile("FUNCTION LOG : INT END_FUNCTION"), /already defined/, "standard names are reserved");
  throws(() => compile(`
    FUNCTION BadFn : INT
      VAR t : TON; END_VAR
      BadFn := 0;
    END_FUNCTION
  `), /Function block instances are not allowed in a FUNCTION/, "standard FB in FUNCTION rejected");
  throws(() => compile(`
    FUNCTION_BLOCK MyFb
      VAR x : INT; END_VAR
    END_FUNCTION_BLOCK
    FUNCTION BadFn : INT
      VAR fb : MyFb; END_VAR
      BadFn := 0;
    END_FUNCTION
  `), /Function block instances are not allowed in a FUNCTION/, "user FB in FUNCTION rejected");
  throws(() => compile(`
    PROGRAM SubProg
      VAR x : INT; END_VAR
    END_PROGRAM
    PROGRAM MainProg
      VAR p : SubProg; END_VAR
    END_PROGRAM
  `), /PROGRAM SubProg cannot be used as a data type|A PROGRAM cannot be instantiated inside a POU/, "PROGRAM instance inside POU rejected");
});

/*************
 * FUNCTION_BLOCK tests : keeps state per instance and re-initialises VAR_TEMP
 * What is keeps state per instance and what is re-initialised each call
 * In that test, keeps state per instance means each FUNCTION_BLOCK object has its own private memory, 
 * separate from other instances of the same block type.
 * In your example:

  d1 and d2 are two different instances of Debounce.
  Each has its own internal variable n.
  Calling d1(in := TRUE, ...) increments only d1.n.
  Calling d2(in := FALSE, ...) does not affect d1.n.
  So the test checks that:

  d1 can become TRUE after enough cycles.
  d2 stays FALSE because its own state is different.
  bank[2] (an array instance) also has separate state from d1 and d2.
  If state were shared incorrectly, all instances would interfere with each other and these assertions would fail.

  At the end of this test there are 2 negative tests that are not related to this test, 
  rather those 2 are random checks for other functionality.
  First one checks if a function call missed the parameters, If expected parameter is not given then error text is `must be connected`.

  The second one checks if a function block is called with incorrect formal arguments, the error text should indicate the issue with the formal arguments.
  VAR t : TON; END_VAR t(TRUE); fails because FUNCTION_BLOCK calls in your engine require formal (named) arguments, not positional arguments.
 */
check("FUNCTION_BLOCK keeps state per instance; VAR_TEMP is re-initialised", () => {
  const vm = new VirtualMachine(`
    FUNCTION_BLOCK Debounce
      VAR_INPUT in : BOOL; ticks : INT := 2; END_VAR
      VAR_OUTPUT q : BOOL; END_VAR
      VAR n : INT; END_VAR
      VAR_TEMP t : INT := 7; END_VAR
      t := t + 1;
      IF in THEN n := n + 1; ELSE n := 0; END_IF;
      q := n >= ticks;
      last := t;
    END_FUNCTION_BLOCK
    VAR_GLOBAL last : INT; END_VAR
    VAR d1, d2 : Debounce; bank : ARRAY [1..2] OF Debounce; out1, out2, out3 : BOOL; END_VAR
    d1(in := TRUE, q => out1);
    d2(in := FALSE, q => out2);
    bank[2](in := TRUE, ticks := 1);
    out3 := bank[2].q;
  `);
  vm.scan({});
  equal(vm.get("out1"), false, "first scan");
  vm.scan({});
  equal(vm.get("out1"), true, "second scan");
  equal(vm.get("out2"), false, "independent instance");
  equal(vm.get("out3"), true, "array of FB");
  equal(vm.get("last"), 8, "VAR_TEMP fresh each call");
  throws(() => compile(`
    FUNCTION_BLOCK F VAR_IN_OUT x : INT; END_VAR x := 1; END_FUNCTION_BLOCK
    VAR f : F; END_VAR f();`), /must be connected/);
  throws(() => compile("VAR t : TON; END_VAR t(TRUE);"), /formal arguments/);
});


/**
 * Main program level calls user FB instance b via b().
   Inside FB Blink, it calls another FB instance t of type TON via t(IN := NOT t.Q, PT := period).
   So it is an FB call inside another FB body, which is exactly a nested FB call pattern.
   why the f.secret is not accessible here
   Because secret is declared in plain VAR inside the function block, and your compiler treats plain 
   internal FB variables as private implementation state.
   VAR_OUTPUT is used for variables that are meant to be accessible from outside the FB.
 */
check("nested FUNCTION_BLOCK calls and FB inputs readable from outside", () => {
  const vm = run(`
    FUNCTION_BLOCK Blink
      VAR_INPUT period : TIME := T#100ms; END_VAR
      VAR_OUTPUT lamp : BOOL; END_VAR
      VAR t : TON; END_VAR
      t(IN := NOT t.Q, PT := period);
      IF t.Q THEN lamp := NOT lamp; END_IF;
    END_FUNCTION_BLOCK
    VAR b : Blink := (period := T#50ms); p : TIME; END_VAR
    b();
    p := b.period;
  `);
  equal(vm.get("p"), 50, "FB instance initializer");
  throws(() => compile(`
    FUNCTION_BLOCK F VAR secret : INT; END_VAR secret := 1; END_FUNCTION_BLOCK
    VAR f : F; x : INT; END_VAR x := f.secret;`), /not accessible/);
});


/**
 * Cannot mix formal and positional arguments in call to Mix.
 * Throws error while trying to use wrong assignment operator while calling the function.
 */
check("call-site diagnostics are explicit for direction and argument style", () => {
  throws(() => compile(`
    FUNCTION Mix : INT
      VAR_INPUT a : INT; END_VAR
      VAR_IN_OUT b : INT; END_VAR
      VAR_OUTPUT o : INT; END_VAR
      o := a + b;
      Mix := o;
    END_FUNCTION
    VAR x : INT; y : INT; END_VAR
    x := Mix(1, b := y, o => x);
  `), /Cannot mix formal and positional arguments in call to Mix/);

  throws(() => compile(`
    FUNCTION Mix : INT
      VAR_INPUT a : INT; END_VAR
      VAR_IN_OUT b : INT; END_VAR
      VAR_OUTPUT o : INT; END_VAR
      o := a + b;
      Mix := o;
    END_FUNCTION
    VAR x : INT; y : INT; END_VAR
    x := Mix(a => x, b := y, o => x);
  `), /is input; use := instead of =>/);

  throws(() => compile(`
    FUNCTION Mix : INT
      VAR_INPUT a : INT; END_VAR
      VAR_IN_OUT b : INT; END_VAR
      VAR_OUTPUT o : INT; END_VAR
      o := a + b;
      Mix := o;
    END_FUNCTION
    VAR x : INT; y : INT; END_VAR
    x := Mix(a := 1, b := y, o := x);
  `), /must be connected with =>/);

  throws(() => compile(`
    FUNCTION Mix : INT
      VAR_INPUT a : INT; END_VAR
      VAR_IN_OUT b : INT; END_VAR
      VAR_OUTPUT o : INT; END_VAR
      o := a + b;
      Mix := o;
    END_FUNCTION
    VAR x : INT; END_VAR
    x := Mix(a := 1, o => x);
  `), /VAR_IN_OUT Mix\.b must be connected with :=/); /** Mix function has 2 input parameters: a and b. Where b is a VAR_IN_OUT parameter and must be assigned a value during function call */

  throws(() => compile(`
    FUNCTION Mix : INT
      VAR_INPUT a : INT; END_VAR
      VAR_IN_OUT b : INT; END_VAR
      VAR_OUTPUT o : INT; END_VAR
      o := a + b;
      Mix := o;
    END_FUNCTION
    VAR x : INT; y : INT; END_VAR
    x := Mix(a := 1, b := y, b := y, o => x);
  `), /assigned more than once/);
});

check("standard function diagnostics include parameter and expected type", () => {
  throws(() => compile("VAR x : REAL; END_VAR x := SQRT(TRUE);"), /SQRT argument IN expects a numeric type, got BOOL/);
  throws(() => compile("VAR x : INT; END_VAR x := SHL(1, TRUE);"), /SHL argument N expects an integer type, got BOOL/);
  throws(() => compile("VAR x : INT; END_VAR x := LEN(123);"), /LEN argument IN expects a string type, got ANY_INT/);
  throws(() => compile("VAR x : TIME; END_VAR x := ADD_TIME(T#1s, 5);"), /ADD_TIME argument IN2 expects TIME, got ANY_INT/);
});

check("user function and FB diagnostics include expected and actual types", () => {
  throws(() => compile(`
    FUNCTION AddOne : INT
      VAR_INPUT n : INT; END_VAR
      AddOne := n + 1;
    END_FUNCTION
    VAR x : INT; END_VAR
    x := AddOne(TRUE);
  `), /argument AddOne\.n expects INT, got BOOL/);

  throws(() => compile(`
    FUNCTION AddInPlace
      VAR_IN_OUT n : INT; END_VAR
      n := n + 1;
    END_FUNCTION
    VAR b : BOOL; END_VAR
    AddInPlace(n := b);
  `), /VAR_IN_OUT AddInPlace\.n expects INT, got BOOL/);

  throws(() => compile(`
    FUNCTION_BLOCK F
      VAR_INPUT n : INT; END_VAR
    END_FUNCTION_BLOCK
    VAR f : F; END_VAR
    f(n := TRUE);
  `), /input f\.n expects INT, got BOOL/);

  throws(() => compile(`
    FUNCTION_BLOCK F
      VAR_OUTPUT o : INT; END_VAR
      o := 1;
    END_FUNCTION_BLOCK
    VAR f : F; b : BOOL; END_VAR
    f(o => b);
  `), /output f\.o expects BOOL, got INT/);
});

// ------------------------------------------------------------ data types

check("STRUCT: nested fields, initializers, copy semantics, arrays of structs", () => {
  const vm = run(`
    TYPE
      Point : STRUCT x : REAL := 1.5; y : REAL; END_STRUCT;
      Line : STRUCT a : Point; b : Point := (x := 9.0); tag : STRING[4] := 'ab'; END_STRUCT;
    END_TYPE
    VAR l1, l2 : Line; pts : ARRAY [0..2] OF Point; s : REAL; END_VAR
    l2 := l1;
    l2.a.y := 5.0;
    pts[1].x := 3.0;
    s := l1.a.x + l1.b.x + l2.a.y + pts[1].x + pts[2].x;
    l1.tag := 'abcdef';
  `);
  equal(vm.get("s"), 1.5 + 9 + 5 + 3 + 1.5, "field values");
  equal(vm.get("l1.a.y"), 0, "assignment copied, not aliased");
  equal(vm.get("l1.tag"), "abcd", "STRING[4] truncates");
  throws(() => compile(`
    TYPE BadStruct : STRUCT t : TON; END_STRUCT; END_TYPE
    VAR s : BadStruct; END_VAR
  `), /Function block instances are not supported in STRUCT/, "standard FB in STRUCT rejected");
  throws(() => compile(`
    FUNCTION_BLOCK MyFb VAR x : INT; END_VAR END_FUNCTION_BLOCK
    TYPE BadStruct : STRUCT fb : MyFb; END_STRUCT; END_TYPE
    VAR s : BadStruct; END_VAR
  `), /Function block instances are not supported in STRUCT/, "user FB in STRUCT rejected");
});

check("enumerations: values, typed literals, CASE, invalid assignment", () => {
  const vm = run(`
    TYPE State : (Idle, Run := 10, Fault) := Run; END_TYPE
    VAR s : State; t : State := State#Fault; code : INT; END_VAR
    CASE s OF
      Idle: code := 1;
      Run: code := 2;
    ELSE
      code := 3;
    END_CASE;
    IF t = Fault THEN code := code + 100; END_IF;
  `);
  equal(vm.get("s"), 10, "declared default");
  equal(vm.get("t"), 11, "implicit next value");
  equal(vm.get("code"), 102, "CASE on enum");
  throws(() => compile("TYPE E : (A, B); END_TYPE VAR e : E; END_VAR CASE e OF 5: e := A; END_CASE;"),
    /not a value of E/);
});

check("subranges, aliases, array types and multi-dimensional arrays", () => {
  const vm = run(`
    TYPE
      Pct : INT (0..100) := 50;
      Speed : REAL := 1.25;
      Grid : ARRAY [1..2, 0..2] OF INT := [1, 2, 3, 4, 2(9)];
    END_TYPE
    VAR p : Pct; v : Speed; g : Grid; x : INT; END_VAR
    x := g[2, 0] * 10 + g[1, 2];
  `);
  equal(vm.get("p"), 50, "subrange init");
  equal(vm.get("v"), 1.25, "alias init");
  equal(vm.get("x"), 43, "row-major 2-D array with repeat initializer");
  equal(vm.get("g[2,2]"), 9, "path access");
  const bad = new VirtualMachine("TYPE Pct : INT (0..100); END_TYPE VAR p : Pct; END_VAR p := 101;");
  throws(() => bad.run(), /outside the subrange/);
  throws(() => compile("VAR a : ARRAY [1..2] OF INT := [1, 2, 3]; END_VAR"), /Too many initial values/);
});

// ------------------------------------------------------ variable classes

check("VAR_GLOBAL / VAR_EXTERNAL, CONSTANT, bounds from constants", () => {
  const vm = run(`
    VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
    VAR_GLOBAL total : DINT; END_VAR
    FUNCTION_BLOCK Acc
      VAR_EXTERNAL total : DINT; END_VAR
      VAR_INPUT v : INT; END_VAR
      total := total + v;
    END_FUNCTION_BLOCK
    VAR a : Acc; buf : ARRAY [1..N] OF INT; i : INT; END_VAR
    FOR i := 1 TO N DO a(v := i); buf[i] := i; END_FOR;
  `);
  equal(vm.get("total"), 6, "VAR_EXTERNAL writes the global");
  equal(vm.get("buf").length, 3, "constant array bound");
  throws(() => compile("VAR CONSTANT k : INT := 1; END_VAR k := 2;"), /constant/);
  throws(() => compile(`
    VAR_GLOBAL g : INT; END_VAR
    FUNCTION_BLOCK F VAR_EXTERNAL g : REAL; END_VAR END_FUNCTION_BLOCK`), /VAR_EXTERNAL g expects INT, got REAL/);
  throws(() => compile(`FUNCTION_BLOCK F VAR_EXTERNAL nope : INT; END_VAR END_FUNCTION_BLOCK`), /no matching VAR_GLOBAL/);
  throws(() => compile(`
    VAR_GLOBAL a AT %QW0 : WORD; b AT %QW0 : BOOL; END_VAR
  `), /%QW0 expects WORD, got BOOL/);
});

check("directly represented variables: AT %I / %Q / %M and direct use", () => {
  const vm = new VirtualMachine(`
    PROGRAM P
      VAR start AT %IX0.0 : BOOL; lamp AT %QX0.1 : BOOL; raw AT %IW2 : WORD; END_VAR
      lamp := start AND %IX0.3;
      %MW10 := raw + 1;
      %QW4 := %MW10;
    END_PROGRAM
  `);
  const io = { "%IX0.0": true, "%IX0.3": true, "%IW2": 41 };
  vm.scan(io);
  equal(io["%QX0.1"], true, "AT output");
  equal(io["%QW4"], 42, "direct address arithmetic via %M");
  equal(vm.get("%MW10"), 42, "memory variable readable by path");
});

check("RETAIN survives warm restart, PERSISTENT survives cold restart", () => {
  const vm = run(`
    VAR RETAIN r : INT; END_VAR
    VAR PERSISTENT p : INT; END_VAR
    VAR n : INT := 5; END_VAR
    r := 1; p := 2; n := 3;
  `);
  vm.reset({ mode: "warm" });
  equal(vm.get("r"), 1, "RETAIN warm");
  equal(vm.get("p"), 2, "PERSISTENT warm");
  equal(vm.get("n"), 5, "plain var re-initialised");
  vm.reset({ mode: "cold" });
  equal(vm.get("r"), 0, "RETAIN cleared on cold restart");
  equal(vm.get("p"), 2, "PERSISTENT kept on cold restart");
});

// --------------------------------------------------------------- literals

check("typed, based, real, date/time and wide-string literals", () => {
  const vm = run(`
    VAR b : BYTE; w : WORD; i : INT; r : LREAL; d : DATE; t : TOD; dt1 : DT; ws : WSTRING; x : BOOL; END_VAR
    b := 16#FF;
    w := 2#1010_1010;
    i := INT#-5 + 8#17;
    r := 1.5E3;
    d := D#2024-02-29;
    t := TOD#12:30:15.5;
    dt1 := DT#2024-02-29-12:30:15.5;
    ws := "A$0042";
    x := BOOL#1;
  `);
  equal(vm.get("b"), 255);
  equal(vm.get("w"), 170);
  equal(vm.get("i"), 10);
  equal(vm.get("r"), 1500);
  equal(vm.get("d"), Date.UTC(2024, 1, 29));
  equal(vm.get("t"), 45015500);
  equal(vm.get("dt1"), Date.UTC(2024, 1, 29) + 45015500);
  equal(vm.get("ws"), "AB");
  equal(vm.get("x"), true);
});

check("operators: precedence, power, bitwise on ANY_BIT, integer division", () => {
  const vm = run(`
    VAR a : INT; p : LREAL; w : WORD; n : WORD; c : BOOL; END_VAR
    a := 2 + 3 * 4 - 10 / 3;
    p := -2 ** 2;
    w := WORD#16#F0F0 AND 16#FF00 OR 16#000F;
    n := NOT WORD#0;
    c := 1 < 2 = TRUE;
  `);
  equal(vm.get("a"), 11, "precedence with integer /");
  equal(vm.get("p"), 4, "unary minus binds tighter than **");
  equal(vm.get("w"), 0xF00F, "bitwise WORD");
  equal(vm.get("n"), 0xFFFF, "NOT on WORD");
  equal(vm.get("c"), true, "comparison precedence");
});

// ------------------------------------------------------- standard library

check("numeric, arithmetic, selection and comparison functions", () => {
  const vm = run(`
    VAR r : ARRAY [1..8] OF LREAL; i : ARRAY [1..8] OF DINT; b : ARRAY [1..3] OF BOOL; END_VAR
    r[1] := SQRT(16.0) + ABS(-1.5);
    r[2] := LN(EXP(2.0));
    r[3] := LOG(1000.0);
    r[4] := EXPT(2.0, 10);
    r[5] := SIN(0.0) + COS(0.0) + ATAN(0.0);
    i[1] := ADD(1, 2, 3, 4);
    i[2] := MUL(2, 3, 4);
    i[3] := MUX(K := 2, IN0 := 10, IN1 := 20, IN2 := 30);
    i[4] := LIMIT(MN := 0, IN := 150, MX := 100);
    i[5] := SEL(G := FALSE, IN0 := 7, IN1 := 8);
    i[6] := MAX(3, 9, 4) - MIN(3, 9, 4);
    i[7] := TRUNC(-2.7);
    i[8] := MOVE(5);
    b[1] := GT(5, 4, 3);
    b[2] := GT(5, 4, 4);
    b[3] := NE(1, 2);
  `);
  equal(vm.get("r[1]"), 5.5);
  near(vm.get("r[2]"), 2);
  near(vm.get("r[3]"), 3);
  equal(vm.get("r[4]"), 1024);
  equal(vm.get("r[5]"), 1);
  equalList(vm.get("i"), [10, 24, 30, 100, 7, 6, -2, 5]);
  equalList(vm.get("b"), [true, false, true]);
});

check("bit shift and rotate respect the operand width", () => {
  const vm = run(`
    VAR a, b, c, d : BYTE; w : WORD; END_VAR
    a := SHL(BYTE#16#81, 1);
    b := SHR(BYTE#16#81, 7);
    c := ROL(BYTE#16#81, 1);
    d := ROR(IN := BYTE#16#81, N := 1);
    w := ROL(WORD#16#8001, 4);
  `);
  equal(vm.get("a"), 0x02, "SHL drops the high bit");
  equal(vm.get("b"), 0x01, "SHR");
  equal(vm.get("c"), 0x03, "ROL wraps");
  equal(vm.get("d"), 0xC0, "ROR wraps");
  equal(vm.get("w"), 0x0018, "ROL on WORD");
});

check("character string functions (1-based positions)", () => {
  const vm = run(`
    VAR s : ARRAY [1..7] OF STRING; n : ARRAY [1..2] OF INT; END_VAR
    s[1] := LEFT('ABCDE', 2);
    s[2] := RIGHT('ABCDE', 3);
    s[3] := MID('ABCDE', 2, 3);           (* L = 2, P = 3 *)
    s[4] := INSERT('ABE', 'CD', 2);
    s[5] := DELETE('ABCDE', 2, 2);
    s[6] := REPLACE('ABCDE', 'xy', 3, 2);
    s[7] := CONCAT('A', 'B', 'C');
    n[1] := FIND('ABCDE', 'CD');
    n[2] := LEN(s[7]);
  `);
  equalList(vm.get("s"), ["AB", "CDE", "CD", "ABCDE", "ADE", "AxyE", "ABC"]);
  equalList(vm.get("n"), [3, 3]);
  const bad = new VirtualMachine("VAR s : STRING; END_VAR s := MID('AB', 1, 9);");
  throws(() => bad.run(), /position 9 out of range/);
});

check("type conversions: rounding, truncation, strings, BCD, time and date", () => {
  const vm = run(`
    VAR i : ARRAY [1..9] OF DINT; s : ARRAY [1..4] OF STRING; b : BOOL; t : TIME; d : DATE; tod1 : TOD; w : WORD; END_VAR
    i[1] := REAL_TO_INT(2.5);
    i[2] := REAL_TO_INT(-2.5);
    i[3] := LREAL_TRUNC_DINT(-2.9);
    i[4] := STRING_TO_INT('-42');
    i[5] := BOOL_TO_INT(TRUE);
    i[6] := TIME_TO_DINT(T#1s500ms);
    i[7] := TO_DINT(BYTE#200);
    i[8] := WORD_BCD_TO_UINT(16#1234);
    i[9] := INT_TO_BYTE(300);
    w := UINT_TO_BCD_WORD(1234);
    s[1] := INT_TO_STRING(-7);
    s[2] := REAL_TO_STRING(2.5);
    s[3] := TIME_TO_STRING(T#1m5s);
    s[4] := BOOL_TO_STRING(TRUE);
    b := INT_TO_BOOL(3);
    t := DINT_TO_TIME(2500);
    d := DT_TO_DATE(DT#2024-03-01-23:59:59);
    tod1 := DT_TO_TOD(DT#2024-03-01-23:59:59);
  `);
  equalList(vm.get("i"), [3, -3, -2, -42, 1, 1500, 200, 1234, 44]);
  equalList(vm.get("s"), ["-7", "2.5", "T#1m5s", "TRUE"]);
  equal(vm.get("w"), 0x1234, "to BCD");
  equal(vm.get("b"), true);
  equal(vm.get("t"), 2500);
  equal(vm.get("d"), Date.UTC(2024, 2, 1));
  equal(vm.get("tod1"), 86399000);
  const bad = new VirtualMachine("VAR i : INT; END_VAR i := STRING_TO_INT('x1');");
  throws(() => bad.run(), /not a valid INT|Not a/);
});

check("time and date arithmetic by operator and function", () => {
  const vm = run(`
    VAR t1, t2, t3 : TIME; tod1, tod2 : TOD; dt1 : DT; END_VAR
    t1 := T#1s + T#500ms;
    t2 := T#10s / 4;
    t3 := SUB_DT_DT(DT#2024-01-02-00:00:00, DT#2024-01-01-12:00:00);
    tod1 := TOD#23:00:00 + T#2h;
    tod2 := ADD_TOD_TIME(TOD#01:00:00, T#30m);
    dt1 := CONCAT_DATE_TOD(D#2024-01-01, TOD#06:00:00);
  `);
  equal(vm.get("t1"), 1500);
  equal(vm.get("t2"), 2500);
  equal(vm.get("t3"), 12 * 3600000);
  equal(vm.get("tod1"), 3600000, "TOD wraps at midnight");
  equal(vm.get("tod2"), 5400000);
  equal(vm.get("dt1"), Date.UTC(2024, 0, 1, 6));
  throws(() => compile("VAR d : DATE; END_VAR d := D#2024-01-01 + D#2024-01-02;"), /not defined for DATE/);
});

check("CTUD counter and CONTINUE / dynamic FOR step", () => {
  const vm = new VirtualMachine(`
    VAR c : CTUD; up, down : BOOL; sum, i, step : INT := 2; END_VAR
    c(CU := up, CD := down, PV := 2);
    sum := 0;
    FOR i := 10 TO 1 BY -step DO
      IF i = 6 THEN CONTINUE; END_IF;
      sum := sum + i;
    END_FOR;
  `);
  vm.set("up", true); vm.scan({});
  vm.set("up", false); vm.scan({});
  vm.set("up", true); vm.scan({});
  equal(vm.get("c.CV"), 2, "counted up");
  equal(vm.get("c.QU"), true, "QU at PV");
  vm.set("down", true); vm.scan({});
  equal(vm.get("c.CV"), 1, "counted down");
  equal(vm.get("sum"), 10 + 8 + 4 + 2, "negative runtime step with CONTINUE");
});

// --------------------------------------------------------- configuration

const CONFIG_SOURCE = `
VAR_GLOBAL trigger : BOOL; fastRuns, slowRuns, events : INT; order : STRING; END_VAR
PROGRAM Fast
  VAR_EXTERNAL fastRuns : INT; order : STRING; END_VAR
  VAR_INPUT gain : INT; END_VAR
  VAR_OUTPUT outv : INT; END_VAR
  fastRuns := fastRuns + 1;
  order := CONCAT(order, 'F');
  outv := fastRuns * gain;
END_PROGRAM
PROGRAM Slow
  VAR_EXTERNAL slowRuns : INT; order : STRING; END_VAR
  slowRuns := slowRuns + 1;
  order := CONCAT(order, 'S');
END_PROGRAM
PROGRAM OnEvent
  VAR_EXTERNAL events : INT; END_VAR
  events := events + 1;
END_PROGRAM
CONFIGURATION Plant
  VAR_GLOBAL result AT %QW0 : INT; END_VAR
  RESOURCE Cpu ON ESP32
    TASK T_Slow (INTERVAL := T#100ms, PRIORITY := 2);
    TASK T_Fast (INTERVAL := T#20ms, PRIORITY := 1);
    TASK T_Evt (SINGLE := trigger, PRIORITY := 0);
    PROGRAM P_Slow WITH T_Slow : Slow;
    PROGRAM P_Fast WITH T_Fast : Fast (gain := 3, outv => result);
    PROGRAM P_Evt WITH T_Evt : OnEvent;
  END_RESOURCE
END_CONFIGURATION
`;

check("CONFIGURATION: interval tasks, priorities, bindings and SINGLE tasks", () => {
  let time = 0;
  const io = {};
  const runtime = new Runtime({ clock: () => time, cycleTimeMs: 10, io });
  equal(runtime.load(CONFIG_SOURCE).ok, true, "compiled");
  runtime.run();
  for (time = 0; time < 200; time += 10) runtime.tick();
  equal(runtime.get("fastRuns"), 10, "20 ms task over 200 ms");
  equal(runtime.get("slowRuns"), 2, "100 ms task over 200 ms");
  equal(runtime.get("order").slice(0, 2), "FS", "higher priority runs first");
  equal(runtime.get("P_Fast.outv"), 30, "program parameter binding");
  equal(io["%QW0"], 30, "output binding to a located global");
  equal(runtime.get("events"), 0, "SINGLE task idle");
  runtime.write("trigger", "TRUE");
  runtime.tick();
  runtime.tick();
  equal(runtime.get("events"), 1, "SINGLE task runs once per rising edge");
});

check("configuration errors are reported", () => {
  throws(() => compile(`PROGRAM A END_PROGRAM CONFIGURATION C
    TASK T (INTERVAL := 5, PRIORITY := 1); PROGRAM a WITH T : A; END_CONFIGURATION`), /INTERVAL must be a positive TIME/);
  throws(() => compile(`PROGRAM A END_PROGRAM CONFIGURATION C
    PROGRAM a WITH Nope : A; END_CONFIGURATION`), /Unknown TASK Nope/);
  throws(() => compile(`FUNCTION_BLOCK A END_FUNCTION_BLOCK CONFIGURATION C
    PROGRAM a : A; END_CONFIGURATION`), /not a PROGRAM/);
  throws(() => compile(`
    PROGRAM P
      VAR_INPUT gain : INT; END_VAR
    END_PROGRAM
    VAR_GLOBAL b : BOOL; END_VAR
    CONFIGURATION C
      RESOURCE R ON CPU
        TASK T (INTERVAL := T#100ms, PRIORITY := 1);
        PROGRAM p WITH T : P (gain := b);
      END_RESOURCE
    END_CONFIGURATION
  `), /PROGRAM binding P\.gain expects INT, got BOOL/);
  throws(() => compile(`VAR_GLOBAL n : INT; END_VAR PROGRAM A END_PROGRAM CONFIGURATION C
    TASK T (SINGLE := n); PROGRAM a WITH T : A; END_CONFIGURATION`), /SINGLE must name a BOOL global/);
  throws(() => compile(`PROGRAM A END_PROGRAM CONFIGURATION C
    TASK T (INTERVAL := T#10ms, SPEED := 1); PROGRAM a WITH T : A; END_CONFIGURATION`), /Unknown TASK property SPEED/);
  throws(() => compile(`PROGRAM A END_PROGRAM CONFIGURATION C
    TASK T (INTERVAL := T#10ms); TASK T (INTERVAL := T#20ms); PROGRAM a WITH T : A; END_CONFIGURATION`), /Duplicate TASK T/);
  throws(() => compile(`VAR_GLOBAL p : INT; END_VAR PROGRAM A END_PROGRAM CONFIGURATION C
    TASK T (INTERVAL := T#10ms, PRIORITY := p); PROGRAM a WITH T : A; END_CONFIGURATION`), /PRIORITY must be a constant integer/);
  throws(() => compile(`PROGRAM A END_PROGRAM
    CONFIGURATION C1 PROGRAM a : A; END_CONFIGURATION
    CONFIGURATION C2 PROGRAM b : A; END_CONFIGURATION`), /Only one CONFIGURATION is supported/);
});

check("scheduler counts overruns when a cycle exceeds its period", () => {
  let time = 0;
  let step = 0;
  const cycles = [];
  // Each clock() call advances time by `step`, so a cycle appears to take that long.
  const runtime = new Runtime({
    clock: () => (time += step), cycleTimeMs: 10,
    onEvent: e => { if (e.evt === "cycle") cycles.push(e); }
  });
  runtime.load("VAR n : INT; END_VAR n := n + 1;");
  runtime.run();
  runtime.tick();
  equal(cycles[cycles.length - 1].overrun, false, "fast cycle is no overrun");
  step = 50;
  runtime.tick();
  equal(cycles[cycles.length - 1].overrun, true, "slow cycle flagged");
  equal(cycles[cycles.length - 1].overruns, 1, "overrun counted");
  equal(runtime.get("n"), 2, "overrun does not skip or stop execution");
});

// --------------------------------------------------------------- debugger

check("debugger: step into / over / out across a FUNCTION call with call stack", () => {
  let time = 0;
  const events = [];
  const runtime = new Runtime({ clock: () => time, onEvent: e => events.push(e) });
  runtime.load([
    "FUNCTION Twice : INT",            // 1
    "  VAR_INPUT v : INT; END_VAR",    // 2
    "  Twice := v * 2;",               // 3
    "END_FUNCTION",                    // 4
    "VAR a, b : INT; END_VAR",         // 5
    "a := Twice(3);",                  // 6
    "b := Twice(a);"                   // 7
  ].join("\n"));
  const last = () => events.filter(e => e.evt === "paused").pop();
  runtime.setBreakpoints([6]);
  runtime.run();
  runtime.tick();
  equal(last().line, 6, "breakpoint");
  runtime.step();
  equal(last().line, 3, "step into the function");
  equal(last().pou, "Twice", "current POU");
  equalList(last().stack.map(f => f.pou + ":" + f.line), ["Twice:3", "MAIN:6"], "call stack");
  runtime.stepOut();
  equal(last().line, 7, "step out returns to the caller's next statement");
  runtime.stepOver();
  equal(last().line, 6, "step over the call runs into the next cycle");
  equal(runtime.get("b"), 12, "both calls executed");
});

check("debugger: watch paths for structured data and forcing by text", () => {
  const runtime = new Runtime({ clock: () => 0 });
  const watch = runtime.load(`
    TYPE Mode : (Off, Auto, Manual); Axis : STRUCT pos : REAL; mode : Mode; END_STRUCT; END_TYPE
    VAR ax : ARRAY [1..2] OF Axis; t : TON; END_VAR
    ax[1].pos := ax[1].pos;
  `).watch;
  const paths = watch.map(w => w.path);
  equal(paths.indexOf("ax[2].mode") !== -1, true, "nested path listed");
  equal(paths.indexOf("t.ET") !== -1, true, "standard FB field listed");
  runtime.write("ax[2].mode", "Mode#Manual");
  runtime.write("ax[1].pos", "2.5");
  runtime.write("t.PT", "T#1s200ms");
  const vars = runtime.vars();
  equal(vars["ax[2].mode"], "Manual", "enum displayed by name");
  equal(vars["ax[1].pos"], "2.5", "REAL display");
  equal(vars["t.PT"], "T#1s200ms", "TIME display");
  throws(() => runtime.write("ax[2].mode", "Sideways"), /not a valid/);
});

// ------------------------------------------------------------- EN / ENO

check("EN/ENO: IEC WEIGH example (Annex F) with ENO from INT_TO_BCD", () => {
  const vm = run(`
    FUNCTION WEIGH : WORD
      VAR_INPUT weigh_command : BOOL; gross_weight : WORD; tare_weight : INT; END_VAR
      IF weigh_command THEN
        WEIGH := INT_TO_BCD(IN := BCD_TO_INT(gross_weight) - tare_weight, ENO => ENO);
      END_IF;
    END_FUNCTION
    VAR gross : WORD := 16#0250; net, net2, net3 : WORD := 16#9999; ok : BOOL; ok2, ok3 : BOOL := TRUE; END_VAR
    net := WEIGH(EN := TRUE, weigh_command := TRUE, gross_weight := gross, tare_weight := 20, ENO => ok);
    net2 := WEIGH(EN := FALSE, weigh_command := TRUE, gross_weight := gross, tare_weight := 20, ENO => ok2);
    net3 := WEIGH(weigh_command := TRUE, gross_weight := gross, tare_weight := 300, ENO => ok3);
  `);
  equal(vm.get("net"), 0x230, "250 - 20 = 230 in BCD");
  equal(vm.get("ok"), true, "ENO TRUE after a normal run");
  equal(vm.get("net2"), 0, "EN = FALSE: default result");
  equal(vm.get("ok2"), false, "EN = FALSE: ENO FALSE");
  equal(vm.get("net3"), 0, "negative BCD: default result");
  equal(vm.get("ok3"), false, "negative BCD: ENO FALSE, no runtime error");
});

check("EN/ENO: standard functions skip on EN = FALSE and trap errors with ENO", () => {
  const vm = run(`
    VAR off : BOOL; r : INT := 77; e : BOOL := TRUE; r2 : INT; e2 : BOOL; b : WORD; e3 : BOOL := TRUE; END_VAR
    r := ADD(EN := off, IN1 := 5, IN2 := 1, ENO => e);
    r2 := ADD(EN := TRUE, IN1 := 5, IN2 := 1, ENO => e2);
    b := INT_TO_BCD(IN := -5, ENO => e3);
  `);
  equalList([vm.get("r"), vm.get("e"), vm.get("r2"), vm.get("e2"), vm.get("b"), vm.get("e3")],
    [0, false, 6, true, 0, false], "results and ENO");
  throws(() => run("VAR b : WORD; END_VAR b := INT_TO_BCD(-5);"), /negative/);
});

check("EN/ENO: function blocks (user and standard), instance.ENO and ENO set in the body", () => {
  // Acc refuses to go above 10: the body sets ENO := FALSE, so its outputs
  // keep the values of the previous call (IEC 61131-3 2.5.2.1a rule 3).
  const source = `
    FUNCTION_BLOCK Acc
      VAR_INPUT x : INT; END_VAR
      VAR_OUTPUT sum : INT; over : BOOL; END_VAR
      sum := sum + x;
      over := sum > 10;
      IF over THEN ENO := FALSE; END_IF;
    END_FUNCTION_BLOCK
    VAR a, b : Acc; s : INT; ok : BOOL; okA, okB : BOOL := TRUE; t : TON; q, okT : BOOL := TRUE; END_VAR
    a(x := 6, sum => s, ENO => ok);
    okA := a.ENO;
    b(EN := FALSE, x := 6);
    okB := b.ENO;
    t(EN := FALSE, IN := TRUE, PT := T#0ms, Q => q, ENO => okT);
  `;
  const vm = new VirtualMachine(source);
  vm.scan({}, { now: 0 });
  equalList([vm.get("s"), vm.get("ok"), vm.get("okA")], [6, true, true], "first call");
  equalList([vm.get("b.sum"), vm.get("okB")], [0, false], "EN = FALSE: body skipped");
  equalList([vm.get("q"), vm.get("okT"), vm.get("t.ENO")], [true, false, false], "TON skipped, outputs untouched");
  vm.scan({}, { now: 100 });
  equalList([vm.get("s"), vm.get("ok"), vm.get("okA"), vm.get("a.sum"), vm.get("a.over")],
    [6, false, false, 6, false], "body sets ENO := FALSE: outputs restored");
  vm.scan({}, { now: 200 });
  equalList([vm.get("s"), vm.get("ok")], [6, false], "stays at the last good value");
  const watch = new Runtime({ clock: () => 0 }).load(source).watch.map(w => w.path);
  equal(watch.indexOf("a.ENO"), -1, "implicit EN/ENO stay out of the watch");
});

check("EN/ENO: explicit declarations and compile-time errors", () => {
  const vm = run(`
    FUNCTION F
      VAR_INPUT EN : BOOL; x : INT; END_VAR
      VAR_OUTPUT ENO : BOOL; y : INT; END_VAR
      y := x * 2;
    END_FUNCTION
    VAR r, r2 : INT := -1; ok : BOOL; END_VAR
    F(x := 4, y => r, ENO => ok);
    F(EN := FALSE, x := 4, y => r2);
  `);
  equalList([vm.get("r"), vm.get("ok"), vm.get("r2")], [8, true, -1], "explicit EN/ENO");
  throws(() => compile("FUNCTION F : INT VAR_INPUT EN : INT; END_VAR F := 1; END_FUNCTION"), /EN must be declared as VAR_INPUT EN : BOOL/);
  throws(() => compile("VAR x : INT; END_VAR x := ADD(EN := 2, IN1 := 1, IN2 := 2);"), /ADD\.EN expects BOOL/);
  throws(() => compile("VAR x : INT; e : BOOL; END_VAR x := ADD(IN1 := 1, IN2 := 2, ENO := e);"), /ENO must be connected with =>/);
  throws(() => compile("VAR x : INT; e : BOOL; END_VAR x := ADD(IN1 := 1, IN2 := 2, EN => e);"), /use := instead of =>/);
  throws(() => compile("VAR x, e : INT; END_VAR x := ADD(IN1 := 1, IN2 := 2, ENO => e);"), /ENO expects INT, got BOOL/);
  throws(() => compile("PROGRAM P VAR x : INT; END_VAR ENO := FALSE; END_PROGRAM"), /Undeclared variable: ENO/);
  throws(() => compile("VAR x : INT; END_VAR x := ADD(EN := TRUE, 2, 3);"), /EN \/ ENO need a formal call to ADD/);
  throws(() => compile("VAR x : INT; e : BOOL; END_VAR x := ADD(2, 3, ENO => e);"), /EN \/ ENO need a formal call/);
  throws(() => compile("FUNCTION G : INT VAR_INPUT x : INT; END_VAR G := x; END_FUNCTION VAR r : INT; END_VAR r := G(EN := TRUE, 1);"),
    /EN \/ ENO need a formal call to G/);
});

// Ed.2 2.2.1: "Boolean data shall be represented by integer literals with the value
// zero (0) or one (1), or the keywords FALSE or TRUE". Annex F uses this
// (Q : BOOL := 0; BUSY := 0; XFER_RAMP(RUN := 1, ...)).
check("BOOL literals 0 and 1: initial values, assignments, inputs, SEL", () => {
  const vm = run(`
    FUNCTION_BLOCK FB
      VAR_INPUT RUN : BOOL; END_VAR
      VAR_OUTPUT Q : BOOL := 0; R : BOOL := 1; END_VAR
      Q := RUN;
    END_FUNCTION_BLOCK
    VAR a : BOOL := 1; b : BOOL := TRUE; c : BOOL; f : FB; g : FB := (RUN := 1); t : TON;
        i, j : INT; n : INT := 1; END_VAR
    b := 0; c := 1;
    f(RUN := 1);
    g();
    t(IN := 1, PT := T#0s);
    i := SEL(G := 1, IN0 := 3, IN1 := 4);
    j := SEL(0, 3, 4);
  `);
  equalList([vm.get("a"), vm.get("b"), vm.get("c"), vm.get("f.Q"), vm.get("f.R"), vm.get("g.Q"), vm.get("t.Q")],
    [true, false, true, true, true, true, true], "0 / 1 are FALSE / TRUE where a BOOL is expected");
  equalList([vm.get("i"), vm.get("j"), vm.get("n")], [4, 3, 1], "SEL's G; an INT stays an INT");
  equal(typeof vm.get("c"), "boolean", "stored as a BOOL");
  throws(() => compile("VAR b : BOOL := 2; END_VAR"), /Cannot initialize BOOL with ANY_INT \(use TRUE, FALSE, 0 or 1\)/);
  throws(() => compile("VAR b : BOOL := 5 - 4; END_VAR"), /Cannot initialize BOOL with ANY_INT/);
  throws(() => compile("VAR b : BOOL; END_VAR b := 2;"), /cannot assign ANY_INT to BOOL/);
  throws(() => compile("VAR b : BOOL; END_VAR b := 1 + 0;"), /cannot assign ANY_INT to BOOL/);
  throws(() => compile("VAR b : BOOL; END_VAR b := INT#1;"), /cannot assign INT to BOOL/);
  throws(() => compile("VAR i : INT; END_VAR i := SEL(G := 2, IN0 := 3, IN1 := 4);"), /SEL argument G expects BOOL/);
});

// Table 24 #16a: MOD is a standard function as well as the ST operator.
check("MOD as a function: MOD(a, b) and MOD(IN1 := a, IN2 := b) equal a MOD b", () => {
  const vm = run(`
    VAR a, b, c, d, e : INT := -1; off : BOOL; END_VAR
    a := MOD(17, 5); b := MOD(IN1 := -7, IN2 := 3); c := 17 MOD 5; d := MOD(10 + 3, 4) * 2;
    e := MOD(EN := off, IN1 := 9, IN2 := 4);
  `);
  equalList([vm.get("a"), vm.get("b"), vm.get("c"), vm.get("d"), vm.get("e")], [2, -1, 2, 2, 0]);
  throws(() => compile("VAR x : INT; END_VAR x := MOD(1);"), /Wrong number of arguments for MOD/);
  throws(() => compile("VAR x : INT; END_VAR x := MOD 3;"), /Expected expression, got MOD/);
});

finish();
