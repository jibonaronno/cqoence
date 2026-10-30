// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// What a selected ladder element does: an operation sentence and its inputs and
// outputs with their types and what they are connected to. No DOM; the
// property panel (ld-props.js) shows it. Nothing is stored in the file:
// standard functions and blocks are described here (types as in IEC 61131-3
// Ed.2, Tables 22-35), user FUNCTIONs and FUNCTION_BLOCKs by their declarations
// and their `comment` (the Description field of the POU).
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"), require("./ld-validate"));
  } else {
    root.LD = root.LD || {};
    root.LD.help = factory(root.LD.catalog, root.LD.validate);
  }
})(typeof self !== "undefined" ? self : this, function (catalog, validate) {
  const { has, upper } = catalog;

  // Standard functions: [operation, input types, result type]. "IN*" is an
  // extensible input list (IN1, IN2, …). Types are the IEC generic types.
  const FN = {
    ABS: ["Absolute value: |IN|.", { IN: "ANY_NUM" }, "ANY_NUM"],
    SQRT: ["Square root of IN.", { IN: "ANY_REAL" }, "ANY_REAL"],
    LN: ["Natural logarithm of IN.", { IN: "ANY_REAL" }, "ANY_REAL"],
    LOG: ["Base-10 logarithm of IN.", { IN: "ANY_REAL" }, "ANY_REAL"],
    EXP: ["e to the power IN.", { IN: "ANY_REAL" }, "ANY_REAL"],
    SIN: ["Sine of IN (radians).", { IN: "ANY_REAL" }, "ANY_REAL"],
    COS: ["Cosine of IN (radians).", { IN: "ANY_REAL" }, "ANY_REAL"],
    TAN: ["Tangent of IN (radians).", { IN: "ANY_REAL" }, "ANY_REAL"],
    ASIN: ["Arc sine of IN, in radians.", { IN: "ANY_REAL" }, "ANY_REAL"],
    ACOS: ["Arc cosine of IN, in radians.", { IN: "ANY_REAL" }, "ANY_REAL"],
    ATAN: ["Arc tangent of IN, in radians.", { IN: "ANY_REAL" }, "ANY_REAL"],
    EXPT: ["IN1 to the power IN2.", { IN1: "ANY_REAL", IN2: "ANY_NUM" }, "ANY_REAL"],
    ADD: ["Sum: IN1 + IN2 + … (all inputs of one type).", { "IN*": "ANY_NUM" }, "ANY_NUM"],
    MUL: ["Product: IN1 * IN2 * … (all inputs of one type).", { "IN*": "ANY_NUM" }, "ANY_NUM"],
    SUB: ["Difference: IN1 - IN2.", { IN1: "ANY_NUM", IN2: "ANY_NUM" }, "ANY_NUM"],
    DIV: ["Quotient: IN1 / IN2 (integers: truncated). Division by zero stops the PLC.", { IN1: "ANY_NUM", IN2: "ANY_NUM" }, "ANY_NUM"],
    MOD: ["Remainder of IN1 / IN2. IN2 = 0 stops the PLC.", { IN1: "ANY_INT", IN2: "ANY_INT" }, "ANY_INT"],
    MOVE: ["Copies IN to the result.", { IN: "ANY" }, "ANY"],
    SHL: ["Shifts the bits of IN left by N places, filling with 0.", { IN: "ANY_BIT", N: "ANY_INT" }, "ANY_BIT"],
    SHR: ["Shifts the bits of IN right by N places, filling with 0.", { IN: "ANY_BIT", N: "ANY_INT" }, "ANY_BIT"],
    ROL: ["Rotates the bits of IN left by N places.", { IN: "ANY_BIT", N: "ANY_INT" }, "ANY_BIT"],
    ROR: ["Rotates the bits of IN right by N places.", { IN: "ANY_BIT", N: "ANY_INT" }, "ANY_BIT"],
    AND: ["Bitwise AND of the inputs (BOOL: TRUE when all are TRUE).", { "IN*": "ANY_BIT" }, "ANY_BIT"],
    OR: ["Bitwise OR of the inputs (BOOL: TRUE when any is TRUE).", { "IN*": "ANY_BIT" }, "ANY_BIT"],
    XOR: ["Bitwise exclusive OR of the inputs.", { "IN*": "ANY_BIT" }, "ANY_BIT"],
    NOT: ["Bitwise complement of IN (BOOL: TRUE when IN is FALSE).", { IN: "ANY_BIT" }, "ANY_BIT"],
    SEL: ["Selection: IN0 when G is FALSE, IN1 when G is TRUE.", { G: "BOOL", IN0: "ANY", IN1: "ANY" }, "ANY"],
    MAX: ["Largest of the inputs.", { "IN*": "ANY_ELEMENTARY" }, "ANY_ELEMENTARY"],
    MIN: ["Smallest of the inputs.", { "IN*": "ANY_ELEMENTARY" }, "ANY_ELEMENTARY"],
    LIMIT: ["IN kept between MN and MX: MIN(MAX(IN, MN), MX).", { MN: "ANY_ELEMENTARY", IN: "ANY_ELEMENTARY", MX: "ANY_ELEMENTARY" }, "ANY_ELEMENTARY"],
    MUX: ["Multiplexer: input number K (IN0, IN1, …). K out of range stops the PLC.", { K: "ANY_INT", "IN*": "ANY" }, "ANY"],
    GT: ["TRUE when IN1 > IN2 (> IN3 …).", { "IN*": "ANY_ELEMENTARY" }, "BOOL"],
    GE: ["TRUE when IN1 >= IN2 (>= IN3 …).", { "IN*": "ANY_ELEMENTARY" }, "BOOL"],
    EQ: ["TRUE when all inputs are equal.", { "IN*": "ANY_ELEMENTARY" }, "BOOL"],
    LE: ["TRUE when IN1 <= IN2 (<= IN3 …).", { "IN*": "ANY_ELEMENTARY" }, "BOOL"],
    LT: ["TRUE when IN1 < IN2 (< IN3 …).", { "IN*": "ANY_ELEMENTARY" }, "BOOL"],
    NE: ["TRUE when IN1 and IN2 differ.", { IN1: "ANY_ELEMENTARY", IN2: "ANY_ELEMENTARY" }, "BOOL"],
    LEN: ["Length of the string IN.", { IN: "STRING" }, "INT"],
    LEFT: ["The first L characters of IN.", { IN: "STRING", L: "ANY_INT" }, "STRING"],
    RIGHT: ["The last L characters of IN.", { IN: "STRING", L: "ANY_INT" }, "STRING"],
    MID: ["L characters of IN from position P (1 = first).", { IN: "STRING", L: "ANY_INT", P: "ANY_INT" }, "STRING"],
    CONCAT: ["The strings joined: IN1 IN2 ….", { "IN*": "STRING" }, "STRING"],
    INSERT: ["IN2 inserted into IN1 after position P.", { IN1: "STRING", IN2: "STRING", P: "ANY_INT" }, "STRING"],
    DELETE: ["IN without the L characters from position P.", { IN: "STRING", L: "ANY_INT", P: "ANY_INT" }, "STRING"],
    REPLACE: ["IN1 with L characters from position P replaced by IN2.", { IN1: "STRING", IN2: "STRING", L: "ANY_INT", P: "ANY_INT" }, "STRING"],
    FIND: ["Position of IN2 in IN1 (1 = first), 0 when not found.", { IN1: "STRING", IN2: "STRING" }, "INT"],
    TRUNC: ["IN without its fraction (toward zero).", { IN: "ANY_REAL" }, "ANY_INT"],
    ADD_TIME: ["Sum of two durations.", { IN1: "TIME", IN2: "TIME" }, "TIME"],
    SUB_TIME: ["Difference of two durations.", { IN1: "TIME", IN2: "TIME" }, "TIME"],
    MUL_TIME: ["Duration IN1 multiplied by IN2.", { IN1: "TIME", IN2: "ANY_NUM" }, "TIME"],
    DIV_TIME: ["Duration IN1 divided by IN2.", { IN1: "TIME", IN2: "ANY_NUM" }, "TIME"],
    ADD_TOD_TIME: ["Time of day IN1 plus duration IN2.", { IN1: "TOD", IN2: "TIME" }, "TOD"],
    ADD_DT_TIME: ["Date and time IN1 plus duration IN2.", { IN1: "DT", IN2: "TIME" }, "DT"],
    SUB_TOD_TIME: ["Time of day IN1 minus duration IN2.", { IN1: "TOD", IN2: "TIME" }, "TOD"],
    SUB_DT_TIME: ["Date and time IN1 minus duration IN2.", { IN1: "DT", IN2: "TIME" }, "DT"],
    SUB_DATE_DATE: ["Time between two dates.", { IN1: "DATE", IN2: "DATE" }, "TIME"],
    SUB_TOD_TOD: ["Time between two times of day.", { IN1: "TOD", IN2: "TOD" }, "TIME"],
    SUB_DT_DT: ["Time between two dates and times.", { IN1: "DT", IN2: "DT" }, "TIME"],
    CONCAT_DATE_TOD: ["Date IN1 and time of day IN2 as one date and time.", { IN1: "DATE", IN2: "TOD" }, "DT"],
    BCD_TO_INT: ["Converts a BCD-coded bit string to an integer (16#0123 → 123).", { IN: "ANY_BIT" }, "ANY_INT"],
    INT_TO_BCD: ["Converts an integer to BCD code (123 → 16#0123).", { IN: "ANY_INT" }, "ANY_BIT"]
  };

  // Standard function blocks: [operation, { pin: meaning }].
  const FB = {
    TON: ["On-delay timer. Q goes TRUE when IN has been TRUE for the time PT; ET counts up to PT. IN FALSE resets.",
      { IN: "start", PT: "delay", Q: "TRUE after the delay", ET: "elapsed time" }],
    TOF: ["Off-delay timer. Q is TRUE while IN is TRUE and stays TRUE for PT after IN goes FALSE.",
      { IN: "input", PT: "delay", Q: "output", ET: "elapsed time since IN went FALSE" }],
    TP: ["Pulse timer. A rising edge of IN makes Q TRUE for exactly PT, whatever IN does meanwhile.",
      { IN: "trigger", PT: "pulse length", Q: "pulse", ET: "elapsed time of the pulse" }],
    R_TRIG: ["Rising edge detector. Q is TRUE for one scan when CLK goes from FALSE to TRUE.",
      { CLK: "signal", Q: "one-scan pulse" }],
    F_TRIG: ["Falling edge detector. Q is TRUE for one scan when CLK goes from TRUE to FALSE.",
      { CLK: "signal", Q: "one-scan pulse" }],
    CTU: ["Up counter. Each rising edge of CU adds 1 to CV; R sets CV to 0. Q = (CV >= PV).",
      { CU: "count up", R: "reset", PV: "preset", Q: "CV reached PV", CV: "count" }],
    CTD: ["Down counter. Each rising edge of CD subtracts 1 from CV; LD loads PV into CV. Q = (CV <= 0).",
      { CD: "count down", LD: "load PV", PV: "preset", Q: "CV reached 0", CV: "count" }],
    CTUD: ["Up/down counter. CU counts up, CD counts down, R clears, LD loads PV. QU = (CV >= PV), QD = (CV <= 0).",
      { CU: "count up", CD: "count down", R: "reset", LD: "load PV", PV: "preset", QU: "CV reached PV", QD: "CV reached 0", CV: "count" }],
    SR: ["Set-dominant latch: Q1 := S1 OR (NOT R AND Q1).", { S1: "set (wins)", R: "reset", Q1: "output" }],
    RS: ["Reset-dominant latch: Q1 := NOT R1 AND (S OR Q1).", { S: "set", R1: "reset (wins)", Q1: "output" }],
    FB_MOCK_PERIPH_CHIPID: ["Test block (simulated peripheral) that reads the chip id.", {}],
    FB_ADC_READ: ["Analog input AI<CH> of the last input scan, scaled: VALUE = RAW * SCALE_GAIN + SCALE_OFFSET. EN = FALSE: the block does not run and keeps its outputs.",
      { CH: "analog input number (0 = AI0)", SCALE_GAIN: "factor (default 1.0)", SCALE_OFFSET: "offset (default 0.0)",
        OK: "read succeeded", VALID: "RAW and VALUE are of this scan", RAW: "converter value", VALUE: "scaled value", ERR: "error code (0 = none)" }],
    FB_RGB_LED: ["RGB LED (WS2812 type): shows colour R, G, B while the block runs with EN = TRUE; EN = FALSE, STOP and errors switch it off. EN := blink makes it blink.",
      { LED: "LED line, e.g. 'RGB0' ('' = the first)", R: "red 0..255", G: "green 0..255", B: "blue 0..255",
        OK: "colour set", ERR: "error code: 2 no such LED, 4 used by another block" }],
    FB_UART_PORT: ["Serial port, never waits: a rising edge of TX_TRIG sends TX, received characters arrive in RX. The port is the block's only while it runs with EN = TRUE; EN = FALSE closes it at the end of the scan.",
      { PORT: "port name, e.g. 'UART0'", BAUD: "baud rate (0 = device setting)", TX: "text to send", TX_TRIG: "rising edge: send TX",
        RX_MAX: "most characters per scan (0 = 254)", OK: "port open, no error", BUSY: "sending", TX_DONE: "one scan: TX sent",
        RX_RDY: "one scan: new characters in RX", RX: "received characters", ERR: "error code: 2 not available, 4 used by another block" }]
  };

  const CONTACT = {
    NO: v => `Normally open contact: passes power when ${v} is TRUE.`,
    NC: v => `Normally closed contact: passes power when ${v} is FALSE.`,
    P: v => `Rising edge contact: passes power for one scan when ${v} goes from FALSE to TRUE.`,
    N: v => `Falling edge contact: passes power for one scan when ${v} goes from TRUE to FALSE.`
  };
  const COIL = {
    normal: v => `Coil: ${v} := rung power (TRUE while powered, FALSE otherwise).`,
    negated: v => `Negated coil: ${v} := NOT rung power.`,
    set: v => `Set coil: ${v} := TRUE when powered; it stays TRUE until a reset coil or code clears it.`,
    reset: v => `Reset coil: ${v} := FALSE when powered; it stays FALSE until set again.`
  };

  // Type of an operand in this scope: { type, kind } with kind "variable",
  // "literal", "wire", "member", "element", or type null when unknown.
  function operandType(text, scope) {
    if (typeof text !== "string" || text.trim() === "") return { type: null, kind: "empty" };
    const op = validate.classifyOperand(text);
    const vars = new Map(scope.variables.map(v => [upper(v.name), v.type]));
    switch (op.kind) {
      case "var": return { type: vars.has(upper(op.name)) ? catalog.canonicalType(vars.get(upper(op.name))) : null, kind: "variable" };
      case "literal": return { type: op.type, kind: "literal" };
      case "member": {
        const out = catalog.blockOutput(vars.get(upper(op.instance)), op.pin, catalog.pouTable(scope.file));
        return { type: out ? out.type : null, kind: "member" };
      }
      case "element": {
        const a = catalog.parseArrayType(vars.get(upper(op.array)));
        return { type: a && !a.error ? a.elem : null, kind: "element" };
      }
      case "wire": return { type: null, kind: "wire" };
      default: return { type: null, kind: "bad" };
    }
  }

  const pin = (name, type, connected, note) => ({ name, type: type || "?", connected: connected || "", note: note || "" });
  const typeOfVar = (text, scope) => operandType(text, scope).type;

  // The text a POU author wrote about it: its comment, else the first comment of its ST source.
  function pouDescription(pou) {
    if (pou.comment && pou.comment.trim()) return pou.comment.trim();
    const m = typeof pou.source === "string" ? /\(\*([\s\S]*?)\*\)/.exec(pou.source) : null;
    return m ? m[1].replace(/\s+/g, " ").trim() : "";
  }

  // scope: { variables (of the current scope), file (the whole project) }.
  // Returns { operation, inputs: [pin], outputs: [pin], notes: [text] }.
  function describe(node, scope) {
    const pous = catalog.pouTable(scope.file);
    const r = { operation: "", inputs: [], outputs: [], notes: [] };
    const power = (name, note) => pin(name || "power", "BOOL", "rung", note);

    if (has(node, "series")) {
      r.operation = `Series (AND): power passes only through all ${node.series.length} elements, left to right.`;
    } else if (has(node, "parallel")) {
      r.operation = `Parallel (OR): power passes when any of the ${node.parallel.length} branches passes it.`;
    } else if (has(node, "contact")) {
      r.operation = CONTACT[node.contact](node.var || "the variable");
      r.inputs.push(power("power in"), pin(node.var || "variable", typeOfVar(node.var, scope), node.var, "read"));
      r.outputs.push(power("power out"));
    } else if (has(node, "coil")) {
      r.operation = COIL[node.coil](node.var || "the variable");
      r.inputs.push(power("power in"));
      r.outputs.push(pin(node.var || "variable", typeOfVar(node.var, scope), node.var, "written"));
    } else if (has(node, "compare")) {
      const op = catalog.COMPARE_OPS[node.compare];
      r.operation = `Compare: passes power when ${node.left || "left"} ${op} ${node.right || "right"}.`;
      r.inputs.push(power("power in"), pin("left", typeOfVar(node.left, scope), node.left),
        pin("right", typeOfVar(node.right, scope), node.right));
      r.outputs.push(power("power out"));
      r.notes.push("Both sides must have comparable types (numbers with numbers, TIME with TIME, …).");
    } else if (has(node, "expr")) {
      r.operation = "ST condition: passes power when the ST expression is TRUE.";
      r.inputs.push(power("power in"), pin("expression", "BOOL", node.expr));
      r.outputs.push(power("power out"));
    } else if (has(node, "move")) {
      r.operation = `Move: when the rung is powered, ${node.to || "To"} := ${node.move || "Source"}.`;
      r.inputs.push(power("power in"), pin("Source", typeOfVar(node.move, scope), node.move));
      r.outputs.push(pin("To", typeOfVar(node.to, scope), node.to, "written"));
    } else if (has(node, "func")) {
      r.operation = `Function output: when the rung is powered, ${node.out || "out"} := ${node.func}(${(node.args || []).join(", ")}).`;
      r.inputs.push(power("power in"));
      (node.args || []).forEach((a, i) => r.inputs.push(pin(`argument ${i + 1}`, typeOfVar(a, scope), a)));
      r.outputs.push(pin("result", typeOfVar(node.out, scope), node.out, "written"));
      const fn = FN[upper(node.func)];
      if (fn) r.notes.push(`${upper(node.func)}: ${fn[0]}`);
    } else if (has(node, "execute")) {
      r.operation = "ST statements: run once per scan while the rung is powered.";
      r.inputs.push(power("power in"));
    } else if (has(node, "block")) {
      describeBlock(node, scope, pous, r);
    } else if (has(node, "call")) {
      describeCall(node, scope, pous, r);
    }
    return r;
  }

  function describeBlock(node, scope, pous, r) {
    const def = catalog.blockDef(node.block, pous);
    if (!def) {
      r.operation = `Unknown function block ${node.block}.`;
      return;
    }
    const std = FB[upper(node.block)];
    const entry = pous.get(upper(node.block));
    r.operation = std ? `${def.name}: ${std[0]}` : `${def.name} (function block of this file)${entry && pouDescription(entry.pou) ? `: ${pouDescription(entry.pou)}` : "."}`;
    const meaning = name => (std ? std[1][upper(name)] || "" : "");
    const powerIn = catalog.powerPin(def, node, "in");
    const powerOut = catalog.powerPin(def, node, "out");
    const wired = (map, name) => {
      const key = Object.keys(map || {}).find(k => upper(k) === upper(name));
      return key === undefined ? "" : map[key];
    };
    if (upper(powerIn) === catalog.EN) r.inputs.push(pin("EN", "BOOL", "rung", "enable: the block runs only while EN is TRUE"));
    for (const name of Object.keys(def.inputs)) {
      r.inputs.push(pin(name, def.inputs[name], name === powerIn ? "rung" : wired(node.pins, name), meaning(name)));
    }
    if (upper(powerOut) === catalog.ENO) r.outputs.push(pin("ENO", "BOOL", "rung", "TRUE when the block ran"));
    for (const name of Object.keys(def.outputs)) {
      const to = name === powerOut ? "rung" : wired(node.outs, name);
      r.outputs.push(pin(name, def.outputs[name], to || `${node.instance || "instance"}.${name}`, meaning(name)));
    }
    r.notes.push(`Instance ${node.instance || "?"} keeps its values from scan to scan; other rungs can read its outputs as ${node.instance || "instance"}.<output>.`);
  }

  function describeCall(node, scope, pous, r) {
    const keys = Object.keys(node.args || {});
    const { fn, names } = catalog.callParams(node.call, keys.length, pous);
    if (!fn) {
      r.operation = `Unknown function ${node.call}.`;
      return;
    }
    const arg = name => {
      const key = keys.find(k => upper(k) === upper(name));
      return key === undefined ? "" : node.args[key];
    };
    r.inputs.push(pin("EN", "BOOL", "rung", "enable: the function runs only while EN is TRUE"));
    const argTypes = [];
    if (fn.user) {
      const entry = pous.get(upper(node.call));
      const text = entry ? pouDescription(entry.pou) : "";
      r.operation = `${fn.name} (function of this file)${text ? `: ${text}` : "."}`;
      for (const p of fn.params) {
        r.inputs.push(pin(p.name, p.type, arg(p.name)));
        argTypes.push(operandType(arg(p.name), scope).type);
      }
    } else {
      const std = FN[upper(node.call)];
      const conv = /^([A-Z_]+)_TO_([A-Z_]+)$/.exec(upper(node.call));
      const types = std ? std[1] : conv ? { IN: conv[1] } : {};
      r.operation = `${fn.name}: ${std ? std[0] : conv ? `Converts ${conv[1]} to ${conv[2]}.` : "standard function."}`;
      for (const name of names) {
        const generic = types[name] || (/^IN\d+$/.test(name) ? types["IN*"] : null) || "ANY";
        const a = arg(name);
        const o = operandType(a, scope);
        argTypes.push(o.type);
        const note = o.kind === "literal" ? "literal" : o.type && o.type !== generic ? `here ${o.type}` : "";
        r.inputs.push(pin(name, generic, a, note));
      }
    }
    r.outputs.push(pin("ENO", "BOOL", "rung", "TRUE when the function ran without error"));
    if (!(fn.user && !fn.result)) {
      const std = FN[upper(node.call)];
      const conv = /^[A-Z_]+_TO_([A-Z_]+)$/.exec(upper(node.call));
      const generic = fn.user ? fn.result : std ? std[2] : conv ? conv[1] : "ANY";
      // The actual type when every input has a type and one is concrete (a bare literal such as 1 is not).
      const actual = argTypes.every(t => t) && argTypes.some(t => !/^ANY/.test(t)) ? catalog.callResultType(node.call, argTypes, pous) : null;
      r.outputs.push(pin("result", generic, node.out || `@${node.id}`,
        `${actual && actual !== generic ? `here ${actual}; ` : ""}written only when ENO is TRUE`));
    }
    for (const name of Object.keys(fn.outputs || {})) {
      const key = Object.keys(node.outs || {}).find(k => upper(k) === upper(name));
      r.outputs.push(pin(name, fn.outputs[name], key === undefined ? "" : node.outs[key]));
    }
  }

  return { describe, operandType, pouDescription, FN, FB };
});
