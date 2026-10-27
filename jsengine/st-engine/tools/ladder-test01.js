// Writes web-ide/ladder/tests/TEST01/*.ld.json: every example of IEC 61131-3 Annex F
// (1996 examples, with the Ed.2 text where it corrects them) as a ladder file in format v2.
// See tests/TEST01/README.md for how each figure was drawn. The .ld.json files are the
// reference; run this only to regenerate them after changing a drawing here:
//   node tools/ladder-test01.js
// Each file is written in the saved layout (ld-io.saveText) and its check result printed.
// A file that does not open is still written, as built, so the problem can be seen.
const fs = require("fs");
const path = require("path");
const L = path.join(__dirname, "..", "web-ide", "ladder");
const io = require(path.join(L, "ld-io"));
const model = require(path.join(L, "ld-model"));
const OUT = path.join(L, "tests", "TEST01");

// ------------------------------------------------- helpers (ids in drawing order)

const v = (name, type, section, extra) => Object.assign({ name, type, section: section || "VAR" }, extra || {});
const vin = (name, type, extra) => v(name, type, "VAR_INPUT", extra);
const vout = (name, type, extra) => v(name, type, "VAR_OUTPUT", extra);
const no = (name) => ({ contact: "NO", var: name });
const nc = (name) => ({ contact: "NC", var: name });
const pc = (name) => ({ contact: "P", var: name });
const nEdge = (name) => ({ contact: "N", var: name });
const ser = (...items) => ({ series: items });
const par = (...items) => ({ parallel: items });
const cmp = (op, left, right) => ({ compare: op, left, right });
const expr = (text) => ({ expr: text });
const blk = (block, instance, extra) => Object.assign({ block, instance }, extra || {});
const call = (fn, args, extra) => Object.assign({ call: fn, args }, extra || {});
const coil = (name, kind) => ({ coil: kind || "normal", var: name });
const set = (name) => coil(name, "set");
const reset = (name) => coil(name, "reset");
const move = (src, to) => ({ move: src, to });
const func = (fn, args, out) => ({ func: fn, args, out });
const exec = (text) => ({ execute: text });
const rung = (comment, logic, ...outputs) => ({ comment, logic, outputs });

const KINDS = ["series", "parallel"];
function ids(doc) {
  let r = 0, n = 0, o = 0;
  const node = (x) => {
    if (!x) return x;
    const out = Object.assign({ id: x.id || `n${++n}` }, x);
    for (const k of KINDS) if (out[k]) out[k] = out[k].map(node);
    return out;
  };
  const rungs = (list) => list.map(g => Object.assign({ id: `r${++r}` }, g, {
    logic: node(g.logic), outputs: g.outputs.map(x => Object.assign({ id: `o${++o}` }, x)) }));
  for (const p of doc.pous || []) if (p.rungs) p.rungs = rungs(p.rungs);
  doc.rungs = rungs(doc.rungs);
  return doc;
}

const results = [];
function write(file, doc) {
  doc = ids(Object.assign({ format: "st-ide-ladder", version: 2 }, doc));
  const raw = JSON.stringify(doc);
  let r;
  try { r = io.openText(raw, file); }
  catch (e) { r = { ok: false, stage: "crash", title: `openText threw: ${e.stack.split("\n").slice(0, 3).join(" | ")}`, errors: [] }; }
  let text;
  if (r.ok) text = io.saveText(r.project);
  else text = model.toJSON ? safeToJSON(doc) : JSON.stringify(doc, null, 2) + "\n";
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), text);
  results.push({ file, ok: r.ok, stage: r.stage, title: r.title, errors: r.errors, compileErrors: r.compileErrors || [], notes: r.notes || [] });
  return r;
}
function safeToJSON(doc) {
  try { return model.toJSON(doc); } catch (e) { return JSON.stringify(doc, null, 2) + "\n"; }
}


// ------------------------------------------------- the examples

const T = "IEC 61131-3 Annex F";

// ------------------------------------------------------------------ F.1 WEIGH
{
  const doc = JSON.parse(fs.readFileSync(path.join(L, "examples", "weigh-ld-body.ld.json"), "utf8"));
  doc.program = "F01_WEIGH";
  doc.comment = `${T} F.1: function WEIGH with its body in LD (BCD_TO_INT -> SUB -> INT_TO_BCD chained by EN/ENO), called from a rung with EN = scale ready. Same drawing as examples/weigh-ld-body.`;
  write("F01_WEIGH.ld.json", doc);
}

// ------------------------------------------------------------------ F.2 CMD_MONITOR
const CMD_MONITOR_ST = `FUNCTION_BLOCK CMD_MONITOR
VAR_INPUT
  AUTO_CMD : BOOL;     (* Automated command *)
  AUTO_MODE : BOOL;    (* AUTO_CMD enable *)
  MAN_CMD : BOOL;      (* Manual command *)
  MAN_CMD_CHK : BOOL;  (* Negated MAN_CMD to debounce *)
  T_CMD_MAX : TIME;    (* Max time from CMD to FDBK *)
  FDBK : BOOL;         (* Confirmation of CMD completion by operative unit *)
  ACK : BOOL;          (* Acknowledge/cancel ALRM *)
END_VAR
VAR_OUTPUT
  CMD : BOOL;          (* Command to operative unit *)
  ALRM : BOOL;         (* T_CMD_MAX expired without FDBK *)
END_VAR
VAR
  CMD_TMR : TON;       (* CMD-to-FDBK timer *)
  ALRM_FF : SR;        (* Over-riding S input: command must be cancelled before ACK can cancel alarm *)
END_VAR
CMD := AUTO_CMD & AUTO_MODE
       OR MAN_CMD & NOT MAN_CMD_CHK & NOT AUTO_MODE;
CMD_TMR(IN := CMD, PT := T_CMD_MAX);
ALRM_FF(S1 := CMD_TMR.Q & NOT FDBK, R := ACK);
ALRM := ALRM_FF.Q1;
END_FUNCTION_BLOCK`;

write("F02_CMD_MONITOR.ld.json", {
  program: "F02_CMD_MONITOR",
  comment: `${T} F.2: body of function block CMD_MONITOR in the LD language, drawn as a program (the FB interface becomes the program's inputs and outputs). The drawing's MAN_CMD_CHECK is the declared MAN_CMD_CHK.`,
  variables: [
    vin("AUTO_CMD", "BOOL", { address: "%IX0.0", comment: "Automated command" }),
    vin("AUTO_MODE", "BOOL", { address: "%IX0.1", comment: "AUTO_CMD enable" }),
    vin("MAN_CMD", "BOOL", { address: "%IX0.2", comment: "Manual command" }),
    vin("MAN_CMD_CHK", "BOOL", { address: "%IX0.3", comment: "Negated MAN_CMD to debounce" }),
    vin("FDBK", "BOOL", { address: "%IX0.4", comment: "Confirmation of CMD completion by operative unit" }),
    vin("ACK", "BOOL", { address: "%IX0.5", comment: "Acknowledge/cancel ALRM" }),
    vin("T_CMD_MAX", "TIME", { init: "T#5s", comment: "Max time from CMD to FDBK" }),
    vout("CMD", "BOOL", { address: "%QX0.0", comment: "Command to operative unit" }),
    vout("ALRM", "BOOL", { address: "%QX0.1", comment: "T_CMD_MAX expired without FDBK" }),
    v("CMD_TMR", "TON", "VAR", { comment: "CMD-to-FDBK timer" })
  ],
  rungs: [
    rung("CMD: automatic command in AUTO mode, or checked manual command in manual mode",
      par(ser(no("AUTO_MODE"), no("AUTO_CMD")), ser(nc("AUTO_MODE"), no("MAN_CMD"), nc("MAN_CMD_CHK"))),
      coil("CMD")),
    rung("ACK resets the alarm", no("ACK"), reset("ALRM")),
    rung("No FDBK within T_CMD_MAX sets the alarm (after the reset rung, so set wins like ALRM_FF : SR)",
      ser(no("CMD"), blk("TON", "CMD_TMR", { pins: { PT: "T_CMD_MAX" } }), nc("FDBK")),
      set("ALRM"))
  ]
});

// ------------------------------------------------------------------ F.3 FWD_REV_MON
const monitor = (inst, auto, man, chk, fdbk, tmax, alarm) => rung(`${inst}: command monitor (inputs wired to the FB pins, ALRM to the alarm coil)`,
  ser(no(auto), blk("CMD_MONITOR", inst, { powerIn: "AUTO_CMD", powerOut: "ALRM",
    pins: { AUTO_MODE: "AUTO", MAN_CMD: man, MAN_CMD_CHK: chk, FDBK: fdbk, ACK: "ACK", T_CMD_MAX: tmax } })),
  coil(alarm));

write("F03_FWD_REV_MON.ld.json", {
  program: "F03_FWD_REV_MON",
  comment: `${T} F.3: body of function block FWD_REV_MON in the LD language, drawn as a program. CMD_MONITOR (F.2) is a FUNCTION_BLOCK in ST. As in the IEC drawing, the rungs use contacts on the FB outputs FWD_MON.CMD and REV_MON.CMD.`,
  pous: [{ id: "p1", name: "CMD_MONITOR", kind: "FUNCTION_BLOCK", comment: `${T} F.2`, source: CMD_MONITOR_ST }],
  variables: [
    vin("AUTO", "BOOL", { address: "%IX0.0", comment: "Enable automated commands" }),
    vin("ACK", "BOOL", { address: "%IX0.1", comment: "Acknowledge/cancel all alarms" }),
    vin("AUTO_FWD", "BOOL", { address: "%IX0.2", comment: "Automated forward command" }),
    vin("MAN_FWD", "BOOL", { address: "%IX0.3", comment: "Manual forward command" }),
    vin("MAN_FWD_CHK", "BOOL", { address: "%IX0.4", comment: "Negated MAN_FWD for debouncing" }),
    vin("FWD_FDBK", "BOOL", { address: "%IX0.5", comment: "Confirmation of FWD_CMD completion" }),
    vin("AUTO_REV", "BOOL", { address: "%IX1.2", comment: "Automated reverse command" }),
    vin("MAN_REV", "BOOL", { address: "%IX1.3", comment: "Manual reverse command" }),
    vin("MAN_REV_CHK", "BOOL", { address: "%IX1.4", comment: "Negated MAN_REV for debouncing" }),
    vin("REV_FDBK", "BOOL", { address: "%IX1.5", comment: "Confirmation of REV_CMD completion" }),
    vin("T_FWD_MAX", "TIME", { init: "T#5s", comment: "Maximum time from FWD_CMD to FWD_FDBK" }),
    vin("T_REV_MAX", "TIME", { init: "T#5s", comment: "Maximum time from REV_CMD to REV_FDBK" }),
    vout("KLAXON", "BOOL", { address: "%QX0.0", comment: "Any alarm active" }),
    vout("FWD_REV_ALRM", "BOOL", { address: "%QX0.1", comment: "Forward/reverse command conflict" }),
    vout("FWD_CMD", "BOOL", { address: "%QX0.2", comment: "Forward command to operative unit" }),
    vout("FWD_ALRM", "BOOL", { address: "%QX0.3", comment: "T_FWD_MAX expired without FWD_FDBK" }),
    vout("REV_CMD", "BOOL", { address: "%QX0.4", comment: "Reverse command to operative unit" }),
    vout("REV_ALRM", "BOOL", { address: "%QX0.5", comment: "T_REV_MAX expired without REV_FDBK" }),
    v("FWD_MON", "CMD_MONITOR", "VAR", { comment: "Forward command monitor" }),
    v("REV_MON", "CMD_MONITOR", "VAR", { comment: "Reverse command monitor" })
  ],
  rungs: [
    monitor("FWD_MON", "AUTO_FWD", "MAN_FWD", "MAN_FWD_CHK", "FWD_FDBK", "T_FWD_MAX", "FWD_ALRM"),
    monitor("REV_MON", "AUTO_REV", "MAN_REV", "MAN_REV_CHK", "REV_FDBK", "T_REV_MAX", "REV_ALRM"),
    rung("ACK resets the contention alarm", no("ACK"), reset("FWD_REV_ALRM")),
    rung("Both commands at once: contention alarm", ser(no("FWD_MON.CMD"), no("REV_MON.CMD")), set("FWD_REV_ALRM")),
    rung("Forward command unless contention", ser(no("FWD_MON.CMD"), nc("FWD_REV_ALRM")), coil("FWD_CMD")),
    rung("Reverse command unless contention", ser(no("REV_MON.CMD"), nc("FWD_REV_ALRM")), coil("REV_CMD")),
    rung("KLAXON: any alarm", par(no("FWD_REV_ALRM"), no("FWD_ALRM"), no("REV_ALRM")), coil("KLAXON"))
  ]
});

// ------------------------------------------------------------------ F.4 STACK_INT
write("F04_STACK_INT.ld.json", {
  program: "F04_STACK_INT",
  comment: `${T} F.4: body of function block STACK_INT in the LD language, drawn as a program. The IEC drawing dispatches with jumps (>>RESET, >>POP_STK, >>PUSH_STK, <RETURN>); the format has no jumps, so rungs 1-3 compute one dispatch flag per label (first match wins, as with the jumps) and each label's rungs start with its flag. PUSH and POP are R_EDGE inputs, so they are P contacts. The SEL box of POP_STK (IN0 = STK[PTR]) is two moves, so STK[-1] is never read. STK is an ARRAY variable, as in the declaration.`,
  variables: [
    vin("PUSH", "BOOL", { address: "%IX0.0", comment: "Push IN (rising edge)" }),
    vin("POP", "BOOL", { address: "%IX0.1", comment: "Pop (rising edge)" }),
    vin("R1", "BOOL", { address: "%IX0.2", comment: "Over-riding reset" }),
    vin("IN", "INT", { init: "7", comment: "Input to be pushed" }),
    vin("N", "INT", { init: "4", comment: "Maximum depth after reset" }),
    vout("EMPTY", "BOOL", { address: "%QX0.0", init: "TRUE", comment: "Stack empty" }),
    vout("OFLO", "BOOL", { address: "%QX0.1", comment: "Stack overflow" }),
    vout("OUT", "INT", { init: "0", comment: "Top of stack data" }),
    v("STK", "ARRAY[0..127] OF INT", "VAR", { comment: "Internal stack" }),
    v("NI", "INT", "VAR", { init: "128", comment: "Storage for N upon reset" }),
    v("PTR", "INT", "VAR", { init: "-1", comment: "Stack pointer" }),
    v("DO_RESET", "BOOL", "VAR", { comment: "Jump to RESET" }),
    v("DO_POP", "BOOL", "VAR", { comment: "Jump to POP_STK" }),
    v("DO_PUSH", "BOOL", "VAR", { comment: "Jump to PUSH_STK" })
  ],
  rungs: [
    rung(">>RESET", no("R1"), coil("DO_RESET")),
    rung(">>POP_STK", ser(nc("R1"), pc("POP"), nc("EMPTY")), coil("DO_POP")),
    rung(">>PUSH_STK (only when no earlier jump was taken)", ser(nc("R1"), nc("DO_POP"), pc("PUSH"), nc("OFLO")), coil("DO_PUSH")),
    rung("RESET: OUT := 0, PTR := -1, NI := LIMIT(1, N, 128), OFLO := 0, EMPTY := 1",
      ser(no("DO_RESET"), call("MOVE", { IN: "0" }, { out: "OUT" }), call("MOVE", { IN: "-1" }, { out: "PTR" }),
        call("LIMIT", { MN: "1", IN: "N", MX: "128" }, { out: "NI" })),
      reset("OFLO"), set("EMPTY")),
    rung("POP_STK: PTR := PTR - 1; EMPTY := PTR < 0",
      ser(no("DO_POP"), call("SUB", { IN1: "PTR", IN2: "1" }, { out: "PTR" }), call("LT", { IN1: "PTR", IN2: "0" }, { out: "EMPTY" })),
      reset("OFLO")),
    rung("POP_STK: OUT := 0 when empty", ser(no("DO_POP"), no("EMPTY")), move("0", "OUT")),
    rung("POP_STK: OUT := STK[PTR] otherwise", ser(no("DO_POP"), nc("EMPTY")), move("STK[PTR]", "OUT")),
    rung("PUSH_STK: PTR := PTR + 1; OFLO := PTR = NI",
      ser(no("DO_PUSH"), call("ADD", { IN1: "PTR", IN2: "1" }, { out: "PTR" }), call("EQ", { IN1: "PTR", IN2: "NI" }, { out: "OFLO" })),
      reset("EMPTY")),
    rung("PUSH_STK: STK[PTR] := IN; OUT := IN", ser(no("DO_PUSH"), nc("OFLO")), move("IN", "STK[PTR]"), move("IN", "OUT")),
    rung("PUSH_STK: OUT := 0 on overflow", ser(no("DO_PUSH"), no("OFLO")), move("0", "OUT"))
  ]
});

// ------------------------------------------------------------------ F.5 MIX_2_BRIX (SFC -> step bits)
// SFC as ladder: (1) transition rungs read the step bits of the previous scan,
// (2) fired transitions reset their source steps and set their target steps,
// (3) action rungs drive the outputs from the step bits.
const step = (name, initial, comment) => v(name, "BOOL", "VAR", Object.assign({ comment: `Step ${name}${comment ? ": " + comment : ""}` }, initial ? { init: "TRUE" } : {}));
const trans = (name, comment) => v(name, "BOOL", "VAR", { comment: `Transition ${comment}` });
const fire = (t, from, to) => rung(`Fire ${t}: ${from.join(", ")} -> ${to.join(", ")}`, no(t), ...from.map(reset), ...to.map(set));

write("F05_MIX_2_BRIX.ld.json", {
  program: "F05_MIX_2_BRIX",
  comment: `${T} F.5: function block MIX_2_BRIX (an SFC with ST transitions) as a ladder program with one BOOL per step. Rungs: transitions (from the step states at the start of the scan), then firing (reset source steps, set target steps), then actions. The MIX step time MIX.T >= t1 is a TON on the MIX step, in the transition rung. The textual SFC's second "STEP DROP_1: MT(R)" is DROP_2, as in the graphical SFC. WC is BCD (e.g. 16#0120 = 120).`,
  variables: [
    vin("ST", "BOOL", { address: "%IX0.0", comment: "Start command" }),
    vin("d", "BOOL", { address: "%IX0.1", comment: "Transit detector" }),
    vin("S0", "BOOL", { address: "%IX0.2", comment: "Mixer up limit switch" }),
    vin("S1", "BOOL", { address: "%IX0.3", comment: "Mixer down limit switch" }),
    vin("WC", "WORD", { address: "%IW2", comment: "Current scale reading in BCD" }),
    vin("z", "INT", { init: "10", comment: "Tare (empty) weight" }),
    vin("WA", "INT", { init: "100", comment: "Desired weight of A" }),
    vin("WB", "INT", { init: "50", comment: "Desired weight of B" }),
    vin("t1", "TIME", { init: "T#5s", comment: "Mixing time" }),
    vout("DONE", "BOOL", { address: "%QX0.0", comment: "Cycle done (START active)" }),
    vout("VA", "BOOL", { address: "%QX0.1", comment: "Valve A" }),
    vout("VB", "BOOL", { address: "%QX0.2", comment: "Valve B" }),
    vout("VC", "BOOL", { address: "%QX0.3", comment: "Valve C" }),
    vout("MT", "BOOL", { address: "%QX0.4", comment: "Feed belt motor" }),
    vout("MR", "BOOL", { address: "%QX0.5", comment: "Mixer rotation motor" }),
    vout("MP0", "BOOL", { address: "%QX0.6", comment: "Tipping motor up" }),
    vout("MP1", "BOOL", { address: "%QX0.7", comment: "Tipping motor down" }),
    v("W", "INT", "VAR", { comment: "BCD_TO_INT(WC)" }),
    v("LIM_A", "INT", "VAR", { comment: "WA + z" }),
    v("LIM_B", "INT", "VAR", { comment: "WA + WB + z" }),
    step("START", true, "initial"), step("WEIGH_A"), step("WEIGH_B"), step("FILL"),
    step("BRICK1"), step("DROP_1"), step("BRICK2"), step("DROP_2"), step("MIX"), step("TIP"), step("RAISE"),
    trans("TR1", "START -> WEIGH_A, BRICK1"), trans("TR2", "WEIGH_A -> WEIGH_B"), trans("TR3", "WEIGH_B -> FILL"),
    trans("TR4", "BRICK1 -> DROP_1"), trans("TR5", "DROP_1 -> BRICK2"), trans("TR6", "BRICK2 -> DROP_2"),
    trans("TR7", "FILL, DROP_2 -> MIX"), trans("TR8", "MIX -> TIP"), trans("TR9", "TIP -> RAISE"), trans("TR10", "RAISE -> START"),
    v("MIX_TMR", "TON", "VAR", { comment: "Step time of MIX (MIX.T >= t1)" })
  ],
  rungs: [
    rung("Scale reading and limits", null, func("BCD_TO_INT", ["WC"], "W"), func("ADD", ["WA", "z"], "LIM_A"), func("ADD", ["WA", "WB", "z"], "LIM_B")),
    rung("TR1: ST & S0 & BCD_TO_INT(WC) <= z", ser(no("START"), no("ST"), no("S0"), cmp("LE", "W", "z")), coil("TR1")),
    rung("TR2: BCD_TO_INT(WC) >= WA + z", ser(no("WEIGH_A"), cmp("GE", "W", "LIM_A")), coil("TR2")),
    rung("TR3: BCD_TO_INT(WC) >= WA + WB + z", ser(no("WEIGH_B"), cmp("GE", "W", "LIM_B")), coil("TR3")),
    rung("TR4: d", ser(no("BRICK1"), no("d")), coil("TR4")),
    rung("TR5: NOT d", ser(no("DROP_1"), nc("d")), coil("TR5")),
    rung("TR6: d", ser(no("BRICK2"), no("d")), coil("TR6")),
    rung("TR7 (convergence): BCD_TO_INT(WC) <= z & NOT d", ser(no("FILL"), no("DROP_2"), cmp("LE", "W", "z"), nc("d")), coil("TR7")),
    rung("TR8: MIX.T >= t1 (TON on the MIX step)", ser(no("MIX"), blk("TON", "MIX_TMR", { pins: { PT: "t1" } })), coil("TR8")),
    rung("TR9: S1", ser(no("TIP"), no("S1")), coil("TR9")),
    rung("TR10: S0", ser(no("RAISE"), no("S0")), coil("TR10")),
    fire("TR1", ["START"], ["WEIGH_A", "BRICK1"]),
    fire("TR2", ["WEIGH_A"], ["WEIGH_B"]),
    fire("TR3", ["WEIGH_B"], ["FILL"]),
    fire("TR4", ["BRICK1"], ["DROP_1"]),
    fire("TR5", ["DROP_1"], ["BRICK2"]),
    fire("TR6", ["BRICK2"], ["DROP_2"]),
    fire("TR7", ["FILL", "DROP_2"], ["MIX"]),
    fire("TR8", ["MIX"], ["TIP"]),
    fire("TR9", ["TIP"], ["RAISE"]),
    fire("TR10", ["RAISE"], ["START"]),
    rung("START: DONE (N)", no("START"), coil("DONE")),
    rung("WEIGH_A: VA (N)", no("WEIGH_A"), coil("VA")),
    rung("WEIGH_B: VB (N)", no("WEIGH_B"), coil("VB")),
    rung("FILL: VC (N)", no("FILL"), coil("VC")),
    rung("BRICK1: MT (S)", no("BRICK1"), set("MT")),
    rung("DROP_2: MT (R)", no("DROP_2"), reset("MT")),
    rung("MIX: MR (S)", no("MIX"), set("MR")),
    rung("TIP: MP1 (N)", no("TIP"), coil("MP1")),
    rung("RAISE: MR (R), MP0 (N)", no("RAISE"), reset("MR"), coil("MP0"))
  ]
});

// ------------------------------------------------------------------ F.6 analog signal processing
const LAG1 = `FUNCTION_BLOCK LAG1
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;     (* Input variable *)
  TAU : TIME;     (* Filter time constant *)
  CYCLE : TIME;   (* Sampling time interval *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Filtered output *)
VAR K : REAL; END_VAR             (* Smoothing constant, 0.0<=K<1.0 *)
IF RUN THEN XOUT := XOUT + K * (XIN - XOUT);
ELSE XOUT := XIN;
     K := TIME_TO_REAL(CYCLE) / TIME_TO_REAL(CYCLE + TAU);
END_IF;
END_FUNCTION_BLOCK`;

const DELAY = `FUNCTION_BLOCK DELAY   (* N-sample delay *)
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;
  N : INT;        (* 0 <= N < 128 or manufacturer-specified maximum value *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Delayed output *)
VAR X : ARRAY [0..127] OF REAL;   (* N-Element queue with FIFO discipline *)
    I, IXIN, IXOUT : INT := 0;
END_VAR
IF RUN THEN IXIN := MOD(IXIN + 1, 128); X[IXIN] := XIN;
            IXOUT := MOD(IXOUT + 1, 128); XOUT := X[IXOUT];
ELSE XOUT := XIN; IXIN := N; IXOUT := 0;
     FOR I := 0 TO N DO X[I] := XIN; END_FOR;
END_IF;
END_FUNCTION_BLOCK`;

// Annex F declares "EN : BOOL" but the body uses RUN (and the graphical declaration shows RUN).
const AVERAGE = `FUNCTION_BLOCK AVERAGE
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;     (* Input variable *)
  N : INT;        (* 0 <= N < 128 or manufacturer-specified maximum value *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Averaged output *)
VAR SUM : REAL := 0.0;            (* Running sum *)
    FIFO : DELAY;                 (* N-Element FIFO *)
END_VAR
SUM := SUM - FIFO.XOUT;
FIFO(RUN := RUN, XIN := XIN, N := N);
SUM := SUM + FIFO.XOUT;
IF RUN THEN XOUT := SUM / N;
ELSE SUM := N * XIN; XOUT := XIN;
END_IF;
END_FUNCTION_BLOCK`;

const INTEGRAL = `FUNCTION_BLOCK INTEGRAL
VAR_INPUT
  RUN : BOOL;     (* 1 = integrate, 0 = hold *)
  R1 : BOOL;      (* Overriding reset *)
  XIN : REAL;     (* Input variable *)
  X0 : REAL;      (* Initial value *)
  CYCLE : TIME;   (* Sampling period *)
END_VAR
VAR_OUTPUT
  Q : BOOL;       (* NOT R1 *)
  XOUT : REAL;    (* Integrated output *)
END_VAR
Q := NOT R1;
IF R1 THEN XOUT := X0;
ELSIF RUN THEN XOUT := XOUT + XIN * TIME_TO_REAL(CYCLE);
END_IF;
END_FUNCTION_BLOCK`;

const DERIVATIVE = `FUNCTION_BLOCK DERIVATIVE
VAR_INPUT
  RUN : BOOL;     (* 0 = reset *)
  XIN : REAL;     (* Input to be differentiated *)
  CYCLE : TIME;   (* Sampling period *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;    (* Differentiated output *)
END_VAR
VAR X1, X2, X3 : REAL; END_VAR
IF RUN THEN
  XOUT := (3.0 * (XIN - X3) + X1 - X2)
          / (10.0 * TIME_TO_REAL(CYCLE));
  X3 := X2; X2 := X1; X1 := XIN;
ELSE XOUT := 0.0; X1 := XIN; X2 := XIN; X3 := XIN;
END_IF;
END_FUNCTION_BLOCK`;

const HYSTERESIS = `FUNCTION_BLOCK HYSTERESIS
  (* Boolean hysteresis on difference *)
  (* of REAL inputs, XIN1 - XIN2      *)
VAR_INPUT XIN1, XIN2, EPS : REAL; END_VAR
VAR_OUTPUT Q : BOOL := 0; END_VAR
IF Q THEN IF XIN1 < (XIN2 - EPS) THEN Q := 0; END_IF;
ELSIF XIN1 > (XIN2 + EPS) THEN Q := 1;
END_IF;
END_FUNCTION_BLOCK`;

// F.6.7 gives LIMITS_ALARM in FBD only; this is the same network in ST, for use inside F.6.9.
const LIMITS_ALARM = `FUNCTION_BLOCK LIMITS_ALARM
VAR_INPUT
  H : REAL;       (* High limit *)
  X : REAL;       (* Variable value *)
  L : REAL;       (* Lower limit *)
  EPS : REAL;     (* Hysteresis *)
END_VAR
VAR_OUTPUT
  QH : BOOL;      (* High flag *)
  Q : BOOL;       (* Alarm output *)
  QL : BOOL;      (* Low flag *)
END_VAR
VAR
  HIGH_ALARM : HYSTERESIS;
  LOW_ALARM : HYSTERESIS;
END_VAR
HIGH_ALARM(XIN1 := X, XIN2 := H - EPS / 2.0, EPS := EPS / 2.0);
LOW_ALARM(XIN1 := L + EPS / 2.0, XIN2 := X, EPS := EPS / 2.0);
QH := HIGH_ALARM.Q;
QL := LOW_ALARM.Q;
Q := QH OR QL;
END_FUNCTION_BLOCK`;

const PID = `FUNCTION_BLOCK PID
VAR_INPUT
  AUTO : BOOL;    (* 0 - manual, 1 - automatic *)
  PV : REAL;      (* Process variable *)
  SP : REAL;      (* Set point *)
  X0 : REAL;      (* Manual output adjustment - typically from transfer station *)
  KP : REAL;      (* Proportionality constant *)
  TR : REAL;      (* Reset time *)
  TD : REAL;      (* Derivative time constant *)
  CYCLE : TIME;   (* Sampling period *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR
VAR ERROR : REAL;          (* PV - SP *)
    ITERM : INTEGRAL;      (* FB for integral term *)
    DTERM : DERIVATIVE;    (* FB for derivative term *)
END_VAR
ERROR := PV - SP;
(*** Adjust ITERM so that XOUT := X0 when AUTO = 0 ***)
ITERM(RUN := AUTO, R1 := NOT AUTO, XIN := ERROR,
      X0 := TR * (X0 - ERROR), CYCLE := CYCLE);
DTERM(RUN := AUTO, XIN := ERROR, CYCLE := CYCLE);
XOUT := KP * (ERROR + ITERM.XOUT / TR + DTERM.XOUT * TD);
END_FUNCTION_BLOCK`;

// Ed.2 text of DIFFEQ (fixed arrays; the 1996 annex had open arrays ARRAY[1..] / ARRAY[0..]).
const DIFFEQ = `FUNCTION_BLOCK DIFFEQ
VAR_INPUT
  RUN : BOOL;                    (* 1 = run, 0 = reset *)
  XIN : REAL;
  A : ARRAY[1..127] OF REAL;     (* Input coefficients *)
  M : INT;                       (* Length of input history *)
  B : ARRAY[0..127] OF REAL;     (* Output coefficients *)
  N : INT;                       (* Length of output history *)
END_VAR
VAR_OUTPUT XOUT : REAL := 0.0; END_VAR
VAR (* NOTE : Manufacturer may specify other array sizes *)
  XI : ARRAY [0..127] OF REAL;   (* Input history *)
  XO : ARRAY [0..127] OF REAL;   (* Output history *)
  I : INT;
END_VAR
XO[0] := XOUT; XI[0] := XIN;
XOUT := B[0] * XIN;
IF RUN THEN
  FOR I := M TO 1 BY -1 DO
    XOUT := XOUT + A[I] * XO[I]; XO[I] := XO[I-1];
  END_FOR;
  FOR I := N TO 1 BY -1 DO
    XOUT := XOUT + B[I] * XI[I]; XI[I] := XI[I-1];
  END_FOR;
ELSE
  FOR I := 1 TO M DO XO[I] := 0.0; END_FOR;
  FOR I := 1 TO N DO XI[I] := 0.0; END_FOR;
END_IF;
END_FUNCTION_BLOCK`;

const RAMP = `FUNCTION_BLOCK RAMP
VAR_INPUT
  RUN : BOOL;     (* 0 - track X0, 1 - ramp to/track X1 *)
  X0, X1 : REAL;
  TR : TIME;      (* Ramp duration *)
  CYCLE : TIME;   (* Sampling period *)
END_VAR
VAR_OUTPUT
  BUSY : BOOL;    (* BUSY = 1 during ramping period *)
  XOUT : REAL := 0.0;
END_VAR
VAR XI : REAL;          (* Initial value *)
    T : TIME := T#0s;   (* Elapsed time of ramp *)
END_VAR
BUSY := RUN;
IF RUN THEN
  IF T >= TR THEN BUSY := 0; XOUT := X1;
  ELSE XOUT := XI + (X1 - XI) * TIME_TO_REAL(T)
                               / TIME_TO_REAL(TR);
       T := T + CYCLE;
  END_IF;
ELSE XOUT := X0; XI := X0; T := t#0s;
END_IF;
END_FUNCTION_BLOCK`;

const TRANSFER = `FUNCTION_BLOCK TRANSFER
VAR_INPUT
  AUTO : BOOL;                    (* 1 - track X0, 0 - ramp or hold *)
  XIN : REAL;                     (* Typically from PID Function Block *)
  FAST_RATE, SLOW_RATE : REAL;    (* Up/down ramp slopes *)
  FAST_UP, SLOW_UP,               (* Typically pushbuttons *)
  FAST_DOWN, SLOW_DOWN : BOOL;
  CYCLE : TIME;                   (* Sampling period *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR
VAR XFER_RAMP : INTEGRAL;
    RAMP_RATE : REAL;
END_VAR
RAMP_RATE := 0.0;
IF NOT AUTO THEN
  IF FAST_UP THEN RAMP_RATE := FAST_RATE; END_IF;
  IF SLOW_UP THEN RAMP_RATE := RAMP_RATE + SLOW_RATE; END_IF;
  IF FAST_DOWN THEN RAMP_RATE := RAMP_RATE - FAST_RATE; END_IF;
  IF SLOW_DOWN THEN RAMP_RATE := RAMP_RATE - SLOW_RATE; END_IF;
END_IF;
XFER_RAMP(RUN := 1, CYCLE := CYCLE, R1 := AUTO,
          XIN := RAMP_RATE, X0 := XIN);
XOUT := XFER_RAMP.XOUT;
END_FUNCTION_BLOCK`;

const fb = (id, name, source, comment) => ({ id, name, kind: "FUNCTION_BLOCK", comment: `${T} ${comment}`, source });
const runSw = vin("RUN", "BOOL", { address: "%IX0.0", comment: "1 = run, 0 = reset" });

write("F06_01_LAG1.ld.json", {
  program: "F06_01_LAG1",
  comment: `${T} F.6.1: first-order lag filter LAG1 (body in ST, as in the standard) placed on a rung: RUN contact -> LAG1 (power into RUN) -> coil RUNNING (ENO). CYCLE should match the PLC scan period.`,
  pous: [fb("p1", "LAG1", LAG1, "F.6.1")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "100.0", comment: "Input variable" }),
    vin("TAU", "TIME", { init: "T#1s", comment: "Filter time constant" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling time interval" }),
    vout("XOUT", "REAL", { comment: "Filtered output" }),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "LAG1.ENO" }),
    v("FILTER", "LAG1")],
  rungs: [rung("Lag filter", ser(no("RUN"), blk("LAG1", "FILTER", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", TAU: "TAU", CYCLE: "CYCLE" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

write("F06_02_DELAY.ld.json", {
  program: "F06_02_DELAY",
  comment: `${T} F.6.2: N-sample delay DELAY (body in ST with an ARRAY, as in the standard) placed on a rung.`,
  pous: [fb("p1", "DELAY", DELAY, "F.6.2")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "1.0", comment: "Input variable" }),
    vin("N", "INT", { init: "5", comment: "Delay in samples, 0 <= N < 128" }),
    vout("XOUT", "REAL", { comment: "Delayed output" }),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "DELAY.ENO" }),
    v("DLY", "DELAY")],
  rungs: [rung("N-sample delay", ser(no("RUN"), blk("DELAY", "DLY", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", N: "N" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

write("F06_03_AVERAGE.ld.json", {
  program: "F06_03_AVERAGE",
  comment: `${T} F.6.3: running average AVERAGE over N samples, using DELAY (F.6.2); bodies in ST as in the standard. Annex F declares the first input as EN but uses RUN in the body and the graphical declaration, so it is declared RUN here.`,
  pous: [fb("p1", "DELAY", DELAY, "F.6.2"), fb("p2", "AVERAGE", AVERAGE, "F.6.3")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "10.0", comment: "Input variable" }),
    vin("N", "INT", { init: "4", comment: "Samples, 0 <= N < 128" }),
    vout("XOUT", "REAL", { comment: "Averaged output" }),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "AVERAGE.ENO" }),
    v("AVG", "AVERAGE")],
  rungs: [rung("Running average", ser(no("RUN"), blk("AVERAGE", "AVG", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", N: "N" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

// The Annex F AVERAGE subtracts the old FIFO output and adds the new one, so XIN never
// enters SUM. Corrected: after the FIFO call FIFO.XOUT is the sample leaving the window.
const AVERAGE_CORRECTED = `FUNCTION_BLOCK AVERAGE
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;     (* Input variable *)
  N : INT;        (* 0 <= N < 128 or manufacturer-specified maximum value *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Averaged output *)
VAR SUM : REAL := 0.0;            (* Sum of the last N samples *)
    FIFO : DELAY;                 (* N-Element FIFO *)
END_VAR
FIFO(RUN := RUN, XIN := XIN, N := N);
IF RUN THEN SUM := SUM + XIN - FIFO.XOUT;   (* newest sample in, sample N scans old out *)
            XOUT := SUM / N;
ELSE SUM := N * XIN; XOUT := XIN;
END_IF;
END_FUNCTION_BLOCK`;

write("F06_03_AVERAGE_CORRECTED.ld.json", {
  program: "F06_03_AVERAGE_CORRECTED",
  comment: `${T} F.6.3 corrected: as printed (1996 and Ed.2), AVERAGE runs SUM := SUM - FIFO.XOUT; FIFO(...); SUM := SUM + FIFO.XOUT, so XIN never enters SUM and a step from 10 to 20 settles at 12.5 (see F06_03_AVERAGE). Here SUM is the sum of the last N samples: after the FIFO call, SUM := SUM + XIN - FIFO.XOUT (the sample leaving the window), so the average reaches the new value after N samples. DELAY (F.6.2) unchanged.`,
  pous: [fb("p1", "DELAY", DELAY, "F.6.2"), fb("p2", "AVERAGE", AVERAGE_CORRECTED, "F.6.3, corrected running sum")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "10.0", comment: "Input variable" }),
    vin("N", "INT", { init: "4", comment: "Samples, 0 <= N < 128" }),
    vout("XOUT", "REAL", { comment: "Averaged output" }),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "AVERAGE.ENO" }),
    v("AVG", "AVERAGE")],
  rungs: [rung("Running average", ser(no("RUN"), blk("AVERAGE", "AVG", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", N: "N" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

write("F06_04_INTEGRAL.ld.json", {
  program: "F06_04_INTEGRAL",
  comment: `${T} F.6.4: integrator INTEGRAL (body in ST) on a rung: RUN contact -> INTEGRAL (power into RUN, out of Q = NOT R1) -> coil NOT_RESET.`,
  pous: [fb("p1", "INTEGRAL", INTEGRAL, "F.6.4")],
  variables: [runSw,
    vin("R1", "BOOL", { address: "%IX0.1", comment: "Overriding reset" }),
    vin("XIN", "REAL", { init: "0.01", comment: "Input variable" }),
    vin("X0", "REAL", { init: "0.0", comment: "Initial value" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling period" }),
    vout("XOUT", "REAL", { comment: "Integrated output" }),
    vout("NOT_RESET", "BOOL", { address: "%QX0.0", comment: "INTEGRAL.Q" }),
    v("INTEG", "INTEGRAL")],
  rungs: [rung("Integrator", ser(no("RUN"), blk("INTEGRAL", "INTEG", { powerIn: "RUN", powerOut: "Q", pins: { R1: "R1", XIN: "XIN", X0: "X0", CYCLE: "CYCLE" }, outs: { XOUT: "XOUT" } })), coil("NOT_RESET"))]
});

write("F06_05_DERIVATIVE.ld.json", {
  program: "F06_05_DERIVATIVE",
  comment: `${T} F.6.5: differentiator DERIVATIVE (body in ST) on a rung.`,
  pous: [fb("p1", "DERIVATIVE", DERIVATIVE, "F.6.5")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "0.0", comment: "Input to be differentiated" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling period" }),
    vout("XOUT", "REAL", { comment: "Differentiated output" }),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "DERIVATIVE.ENO" }),
    v("DERIV", "DERIVATIVE")],
  rungs: [rung("Differentiator", ser(no("RUN"), blk("DERIVATIVE", "DERIV", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", CYCLE: "CYCLE" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

write("F06_06_HYSTERESIS.ld.json", {
  program: "F06_06_HYSTERESIS",
  comment: `${T} F.6.6: Boolean hysteresis HYSTERESIS on XIN1 - XIN2 (body in ST). It has no BOOL input, so it sits on the rung through EN; its Q drives the coil.`,
  pous: [fb("p1", "HYSTERESIS", HYSTERESIS, "F.6.6")],
  variables: [
    vin("XIN1", "REAL", { init: "0.0" }), vin("XIN2", "REAL", { init: "50.0" }), vin("EPS", "REAL", { init: "5.0" }),
    vout("Q", "BOOL", { address: "%QX0.0", comment: "TRUE above XIN2 + EPS until below XIN2 - EPS" }),
    v("HYST", "HYSTERESIS")],
  rungs: [rung("Hysteresis", blk("HYSTERESIS", "HYST", { powerIn: "EN", powerOut: "Q", pins: { XIN1: "XIN1", XIN2: "XIN2", EPS: "EPS" } }), coil("Q"))]
});

write("F06_07_LIMITS_ALARM.ld.json", {
  program: "F06_07_LIMITS_ALARM",
  comment: `${T} F.6.7: high/low limit alarm LIMITS_ALARM, its FBD body drawn in ladder as a program: function boxes for EPS/2.0, H - EPS/2 and L + EPS/2, two HYSTERESIS blocks (F.6.6, ST) through EN, and the >=1 as a parallel.`,
  pous: [fb("p1", "HYSTERESIS", HYSTERESIS, "F.6.6")],
  variables: [
    vin("H", "REAL", { init: "80.0", comment: "High limit" }),
    vin("X", "REAL", { init: "50.0", comment: "Variable value" }),
    vin("L", "REAL", { init: "20.0", comment: "Lower limit" }),
    vin("EPS", "REAL", { init: "4.0", comment: "Hysteresis" }),
    vout("QH", "BOOL", { address: "%QX0.0", comment: "High flag" }),
    vout("Q", "BOOL", { address: "%QX0.1", comment: "Alarm output" }),
    vout("QL", "BOOL", { address: "%QX0.2", comment: "Low flag" }),
    v("HALF_EPS", "REAL", "VAR", { comment: "EPS / 2.0" }),
    v("H_LIM", "REAL", "VAR", { comment: "H - EPS/2" }),
    v("L_LIM", "REAL", "VAR", { comment: "L + EPS/2" }),
    v("LIMITS_OK", "BOOL", "VAR", { comment: "ENO of the limit boxes" }),
    v("HIGH_ALARM", "HYSTERESIS"), v("LOW_ALARM", "HYSTERESIS")],
  rungs: [
    rung("EPS/2.0, H - EPS/2, L + EPS/2", ser(call("DIV", { IN1: "EPS", IN2: "2.0" }, { id: "w1", out: "HALF_EPS" }),
      call("SUB", { IN1: "H", IN2: "@w1" }, { out: "H_LIM" }), call("ADD", { IN1: "L", IN2: "@w1" }, { out: "L_LIM" })), coil("LIMITS_OK")),
    rung("HIGH_ALARM: X above H", blk("HYSTERESIS", "HIGH_ALARM", { powerIn: "EN", powerOut: "Q", pins: { XIN1: "X", XIN2: "H_LIM", EPS: "HALF_EPS" } }), coil("QH")),
    rung("LOW_ALARM: X below L", blk("HYSTERESIS", "LOW_ALARM", { powerIn: "EN", powerOut: "Q", pins: { XIN1: "L_LIM", XIN2: "X", EPS: "HALF_EPS" } }), coil("QL")),
    rung("Q = QH >=1 QL", par(no("QH"), no("QL")), coil("Q"))
  ]
});

{
  const lim = (inst, h, l, q, qh) => rung(`${inst}: ${q}`, blk("LIMITS_ALARM", inst, { powerIn: "EN", powerOut: "Q", pins: { H: h, X: "X", L: l, EPS: "L_EPS" }, outs: { QH: qh } }), coil(q));
  const limits = [["HS", "High end of signal range", "100.0"], ["HM", "High end of measurement range", "95.0"], ["HA", "High alarm threshold", "90.0"],
    ["HW", "High warning threshold", "80.0"], ["NV", "Nominal value", "50.0"], ["EPS", "Hysteresis", "2.0"], ["LW", "Low warning threshold", "20.0"],
    ["LA", "Low alarm threshold", "10.0"], ["LM", "Low end of measurement range", "5.0"], ["LS", "Low end of signal range", "0.0"]];
  write("F06_09_ANALOG_MONITOR.ld.json", {
    program: "F06_09_ANALOG_MONITOR",
    comment: `${T} F.6.8 and F.6.9: analog signal monitor ANALOG_MONITOR, its FBD body drawn in ladder: four LIMITS_ALARM blocks (F.6.7 in ST, using HYSTERESIS F.6.6) through EN, and the >=1 of their QH outputs as a parallel. The format has no TYPE/STRUCT yet, so the structure L : ANALOG_LIMITS (F.6.8) is ten REAL inputs L_HS .. L_LS.`,
    pous: [fb("p1", "HYSTERESIS", HYSTERESIS, "F.6.6"), fb("p2", "LIMITS_ALARM", LIMITS_ALARM, "F.6.7 (FBD in the standard, ST here)")],
    variables: [vin("X", "REAL", { init: "50.0", comment: "Signal" }),
      ...limits.map(([k, c, i]) => vin(`L_${k}`, "REAL", { init: i, comment: `L.${k}: ${c}` })),
      vout("SE", "BOOL", { address: "%QX0.0", comment: "Signal error" }),
      vout("ME", "BOOL", { address: "%QX0.1", comment: "Measurement error" }),
      vout("ALRM", "BOOL", { address: "%QX0.2", comment: "Alarm" }),
      vout("WARN", "BOOL", { address: "%QX0.3", comment: "Warning" }),
      vout("QH", "BOOL", { address: "%QX0.4", comment: "1 = signal high" }),
      v("SIGNAL_QH", "BOOL", "VAR", { comment: "SIGNAL_ALARM.QH" }), v("MEAS_QH", "BOOL", "VAR", { comment: "MEAS_ALARM.QH" }),
      v("ALARM_QH", "BOOL", "VAR", { comment: "ALARM.QH" }), v("WARNING_QH", "BOOL", "VAR", { comment: "WARNING.QH" }),
      v("SIGNAL_ALARM", "LIMITS_ALARM"), v("MEAS_ALARM", "LIMITS_ALARM"), v("ALARM", "LIMITS_ALARM"), v("WARNING", "LIMITS_ALARM")],
    rungs: [
      lim("SIGNAL_ALARM", "L_HS", "L_LS", "SE", "SIGNAL_QH"),
      lim("MEAS_ALARM", "L_HM", "L_LM", "ME", "MEAS_QH"),
      lim("ALARM", "L_HA", "L_LA", "ALRM", "ALARM_QH"),
      lim("WARNING", "L_HW", "L_LW", "WARN", "WARNING_QH"),
      rung("QH = >=1 of the four QH", par(no("SIGNAL_QH"), no("MEAS_QH"), no("ALARM_QH"), no("WARNING_QH")), coil("QH"))
    ]
  });
}

write("F06_10_PID.ld.json", {
  program: "F06_10_PID",
  comment: `${T} F.6.10: PID controller (body in ST, composed of INTEGRAL F.6.4 and DERIVATIVE F.6.5) on a rung: AUTO contact -> PID (power into AUTO) -> coil IN_AUTO (ENO).`,
  pous: [fb("p1", "INTEGRAL", INTEGRAL, "F.6.4"), fb("p2", "DERIVATIVE", DERIVATIVE, "F.6.5"), fb("p3", "PID", PID, "F.6.10")],
  variables: [
    vin("AUTO", "BOOL", { address: "%IX0.0", comment: "0 - manual, 1 - automatic" }),
    vin("PV", "REAL", { init: "40.0", comment: "Process variable" }),
    vin("SP", "REAL", { init: "50.0", comment: "Set point" }),
    vin("X0", "REAL", { init: "0.0", comment: "Manual output adjustment" }),
    vin("KP", "REAL", { init: "1.0", comment: "Proportionality constant" }),
    vin("TR", "REAL", { init: "1000.0", comment: "Reset time" }),
    vin("TD", "REAL", { init: "0.0", comment: "Derivative time constant" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling period" }),
    vout("XOUT", "REAL", { comment: "Controller output" }),
    vout("IN_AUTO", "BOOL", { address: "%QX0.0", comment: "PID.ENO" }),
    v("LOOP1", "PID")],
  rungs: [rung("PID loop", ser(no("AUTO"), blk("PID", "LOOP1", { powerIn: "AUTO", powerOut: "ENO", pins: { PV: "PV", SP: "SP", X0: "X0", KP: "KP", TR: "TR", TD: "TD", CYCLE: "CYCLE" }, outs: { XOUT: "XOUT" } })), coil("IN_AUTO"))]
});

write("F06_11_DIFFEQ.ld.json", {
  program: "F06_11_DIFFEQ",
  comment: `${T} F.6.11: general difference equation DIFFEQ, body in ST as in Ed.2 (fixed arrays A : ARRAY[1..127] OF REAL, B : ARRAY[0..127] OF REAL; the 1996 annex had open arrays). The program's coefficient arrays A_COEF and B_COEF are wired to the block's A and B pins. With A[1] = 0.5, B[0] = 0.5, M = 1, N = 0, as written the body gives XOUT(k) = 0.5 * XIN(k) + 0.5 * XOUT(k-2): A[I] multiplies XO[I] before the history shifts.`,
  pous: [fb("p1", "DIFFEQ", DIFFEQ, "F.6.11 (Ed.2 text)")],
  variables: [runSw,
    vin("XIN", "REAL", { init: "0.0" }),
    vin("M", "INT", { init: "1", comment: "Length of input history" }),
    vin("N", "INT", { init: "0", comment: "Length of output history" }),
    vout("XOUT", "REAL"),
    vout("RUNNING", "BOOL", { address: "%QX0.0", comment: "DIFFEQ.ENO" }),
    v("A_COEF", "ARRAY[1..127] OF REAL", "VAR", { init: "[0.5, 126(0.0)]", comment: "A: input coefficients" }),
    v("B_COEF", "ARRAY[0..127] OF REAL", "VAR", { init: "[0.5, 127(0.0)]", comment: "B: output coefficients" }),
    v("DEQ", "DIFFEQ")],
  rungs: [rung("Difference equation", ser(no("RUN"), blk("DIFFEQ", "DEQ", { powerIn: "RUN", powerOut: "ENO", pins: { XIN: "XIN", A: "A_COEF", M: "M", B: "B_COEF", N: "N" }, outs: { XOUT: "XOUT" } })), coil("RUNNING"))]
});

write("F06_12_RAMP.ld.json", {
  program: "F06_12_RAMP",
  comment: `${T} F.6.12: time-based ramp RAMP (body in ST) on a rung: RUN contact -> RAMP (power into RUN, out of BUSY) -> coil BUSY.`,
  pous: [fb("p1", "RAMP", RAMP, "F.6.12")],
  variables: [vin("RUN", "BOOL", { address: "%IX0.0", comment: "0 - track X0, 1 - ramp to/track X1" }),
    vin("X0", "REAL", { init: "0.0" }), vin("X1", "REAL", { init: "100.0" }),
    vin("TR", "TIME", { init: "T#10s", comment: "Ramp duration" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling period" }),
    vout("BUSY", "BOOL", { address: "%QX0.0", comment: "1 during ramping period" }),
    vout("XOUT", "REAL"),
    v("RMP", "RAMP")],
  rungs: [rung("Ramp", ser(no("RUN"), blk("RAMP", "RMP", { powerIn: "RUN", powerOut: "BUSY", pins: { X0: "X0", X1: "X1", TR: "TR", CYCLE: "CYCLE" }, outs: { XOUT: "XOUT" } })), coil("BUSY"))]
});

write("F06_13_TRANSFER.ld.json", {
  program: "F06_13_TRANSFER",
  comment: `${T} F.6.13: manual transfer station TRANSFER (body in ST, uses INTEGRAL F.6.4) on a rung: AUTO contact -> TRANSFER (power into AUTO) -> coil TRACKING (ENO).`,
  pous: [fb("p1", "INTEGRAL", INTEGRAL, "F.6.4"), fb("p2", "TRANSFER", TRANSFER, "F.6.13")],
  variables: [
    vin("AUTO", "BOOL", { address: "%IX0.0", comment: "1 - track XIN, 0 - ramp or hold" }),
    vin("FAST_UP", "BOOL", { address: "%IX0.1" }), vin("SLOW_UP", "BOOL", { address: "%IX0.2" }),
    vin("FAST_DOWN", "BOOL", { address: "%IX0.3" }), vin("SLOW_DOWN", "BOOL", { address: "%IX0.4" }),
    vin("XIN", "REAL", { init: "50.0", comment: "Typically from PID" }),
    vin("FAST_RATE", "REAL", { init: "0.01", comment: "per ms of CYCLE" }),
    vin("SLOW_RATE", "REAL", { init: "0.001", comment: "per ms of CYCLE" }),
    vin("CYCLE", "TIME", { init: "T#100ms", comment: "Sampling period" }),
    vout("XOUT", "REAL"),
    vout("TRACKING", "BOOL", { address: "%QX0.0", comment: "TRANSFER.ENO" }),
    v("STATION", "TRANSFER")],
  rungs: [rung("Transfer station", ser(no("AUTO"), blk("TRANSFER", "STATION", { powerIn: "AUTO", powerOut: "ENO",
    pins: { XIN: "XIN", FAST_RATE: "FAST_RATE", SLOW_RATE: "SLOW_RATE", FAST_UP: "FAST_UP", SLOW_UP: "SLOW_UP", FAST_DOWN: "FAST_DOWN", SLOW_DOWN: "SLOW_DOWN", CYCLE: "CYCLE" },
    outs: { XOUT: "XOUT" } })), coil("TRACKING"))]
});

// ------------------------------------------------------------------ F.7 GRAVEL
write("F07_GRAVEL.ld.json", {
  program: "F07_GRAVEL",
  comment: `${T} F.7: program GRAVEL. The SFCs (figures F.4, F.5, F.7) become one BOOL per step: transition rungs, then firing rungs, then the actions CONTROL_ACTION and MONITOR_ACTION (figure F.6 FBD) as ladder. Step times RUN_IN.T and RUNOUT.T are TONs on those steps, in their transition rungs; block outputs such as BLINK.Q and LEVEL_CTR.Q are read directly. Addresses from figure F.8 (%I0.0 -> %IX0.0, %IB2, %Q4.0 -> %QX4.0, %B6 -> %QB6). Timer presets are not given in the standard; the values here are examples. LEVEL_CTR is VAR RETAIN in the standard; the format has no RETAIN yet.`,
  variables: [
    vin("OFF_PB", "BOOL", { address: "%IX0.0" }), vin("ON_PB", "BOOL", { address: "%IX0.1" }),
    vin("FILL_PB", "BOOL", { address: "%IX0.2" }), vin("SIREN_ACK", "BOOL", { address: "%IX0.3" }),
    vin("LOAD_PB", "BOOL", { address: "%IX0.4", comment: "Load truck from bin" }), vin("JOG_PB", "BOOL", { address: "%IX0.5" }),
    vin("LAMP_TEST", "BOOL", { address: "%IX0.7" }), vin("TRUCK_ON_RAMP", "BOOL", { address: "%IX1.4", comment: "Optical sensor" }),
    vin("SILO_EMPTY_LS", "BOOL", { address: "%IX1.5" }), vin("BIN_EMPTY_LS", "BOOL", { address: "%IX1.6" }),
    vin("SETPOINT", "BYTE", { address: "%IB2", comment: "2-digit BCD" }),
    vout("CONTROL_LAMP", "BOOL", { address: "%QX4.0" }), vout("TRUCK_LAMP", "BOOL", { address: "%QX4.2" }),
    vout("SILO_EMPTY_LAMP", "BOOL", { address: "%QX4.3" }), vout("CONVEYOR_LAMP", "BOOL", { address: "%QX5.3" }),
    vout("CONVEYOR_MOTOR", "BOOL", { address: "%QX5.4" }), vout("SILO_VALVE", "BOOL", { address: "%QX5.5" }),
    vout("BIN_VALVE", "BOOL", { address: "%QX5.6" }), vout("SIREN", "BOOL", { address: "%QX5.7" }),
    vout("BIN_LEVEL", "BYTE", { address: "%QB6", comment: "2-digit BCD" }),
    v("BLINK_TIME", "TIME", "VAR", { init: "T#500ms", comment: "BLINK ON/OFF time" }),
    v("PULSE_TIME", "TIME", "VAR", { init: "T#1s", comment: "LEVEL_CTR increment interval" }),
    v("RUNOUT_TIME", "TIME", "VAR", { init: "T#5s", comment: "Conveyor running time after loading" }),
    v("RUN_IN_TIME", "TIME", "VAR", { init: "T#3s", comment: "Conveyor running time before loading" }),
    v("SILENT_TIME", "TIME", "VAR", { init: "T#10s", comment: "Siren silent time after SIREN_ACK" }),
    v("OK_TO_RUN", "BOOL", "VAR", { comment: "1 = Conveyor is allowed to run" }),
    v("BLINK", "TON", "VAR", { comment: "Blinker OFF period timer / ON output" }),
    v("BLANK", "TON", "VAR", { comment: "Blinker ON period timer / blanking pulse" }),
    v("PULSE", "TON", "VAR", { comment: "LEVEL_CTR pulse interval timer" }),
    v("SIREN_FF", "RS"), v("SILENCE_TMR", "TP", "VAR", { comment: "Siren silent period timer" }),
    v("LEVEL_CTR", "CTU"),
    v("SP_INT", "INT", "VAR", { comment: "BCD_TO_INT(SETPOINT)" }),
    v("BLANK_PULSE", "BOOL", "VAR", { comment: "BLANK.Q: blanking pulse" }),
    v("BIN_FULL", "BOOL", "VAR", { comment: "LEVEL_CTR.Q" }),
    step("START", true, "initial, major operating states"), step("FILL_BIN"), step("LOAD_WAIT"), step("RUN_IN"), step("DUMP_BIN"), step("RUNOUT"),
    step("CONTROL_OFF", true, "initial, control state sequencing"), step("CONTROL"),
    v("RUN_IN_T", "TON", "VAR", { comment: "Step time RUN_IN.T" }), v("RUNOUT_T", "TON", "VAR", { comment: "Step time RUNOUT.T" }),
    trans("G1", "START -> FILL_BIN"), trans("G2", "FILL_BIN -> START"), trans("G3", "FILL_BIN -> LOAD_WAIT"),
    trans("G4", "LOAD_WAIT -> RUN_IN"), trans("G5", "RUN_IN -> LOAD_WAIT"), trans("G6", "RUN_IN -> DUMP_BIN"),
    trans("G7", "DUMP_BIN -> LOAD_WAIT"), trans("G8", "DUMP_BIN -> RUNOUT"), trans("G9", "RUNOUT -> LOAD_WAIT"),
    trans("G10", "RUNOUT -> START"), trans("C1", "CONTROL_OFF -> CONTROL"), trans("C2", "CONTROL -> CONTROL_OFF")
  ],
  rungs: [
    rung("G1: FILL_PB & CONTROL.X", ser(no("START"), no("FILL_PB"), no("CONTROL")), coil("G1")),
    rung("G2: NOT FILL_PB OR NOT CONTROL.X (left branch, has priority)", ser(no("FILL_BIN"), par(nc("FILL_PB"), nc("CONTROL"))), coil("G2")),
    rung("G3: LEVEL_CTR.Q", ser(no("FILL_BIN"), nc("G2"), no("LEVEL_CTR.Q")), coil("G3")),
    rung("G4: LOAD_PB & OK_TO_RUN", ser(no("LOAD_WAIT"), no("LOAD_PB"), no("OK_TO_RUN")), coil("G4")),
    rung("G5: NOT OK_TO_RUN", ser(no("RUN_IN"), nc("OK_TO_RUN")), coil("G5")),
    rung("G6: RUN_IN.T > RUN_IN_TIME (TON on the RUN_IN step)", ser(no("RUN_IN"), blk("TON", "RUN_IN_T", { pins: { PT: "RUN_IN_TIME" } }), nc("G5")), coil("G6")),
    rung("G7: NOT OK_TO_RUN", ser(no("DUMP_BIN"), nc("OK_TO_RUN")), coil("G7")),
    rung("G8: BIN_EMPTY_LS", ser(no("DUMP_BIN"), nc("G7"), no("BIN_EMPTY_LS")), coil("G8")),
    rung("G9: NOT OK_TO_RUN", ser(no("RUNOUT"), nc("OK_TO_RUN")), coil("G9")),
    rung("G10: RUNOUT.T >= RUNOUT_TIME (TON on the RUNOUT step)", ser(no("RUNOUT"), blk("TON", "RUNOUT_T", { pins: { PT: "RUNOUT_TIME" } }), nc("G9")), coil("G10")),
    rung("C1: ON_PB & NOT OFF_PB", ser(no("CONTROL_OFF"), no("ON_PB"), nc("OFF_PB")), coil("C1")),
    rung("C2: OFF_PB", ser(no("CONTROL"), no("OFF_PB")), coil("C2")),
    fire("G1", ["START"], ["FILL_BIN"]), fire("G2", ["FILL_BIN"], ["START"]), fire("G3", ["FILL_BIN"], ["LOAD_WAIT"]),
    fire("G4", ["LOAD_WAIT"], ["RUN_IN"]), fire("G5", ["RUN_IN"], ["LOAD_WAIT"]), fire("G6", ["RUN_IN"], ["DUMP_BIN"]),
    fire("G7", ["DUMP_BIN"], ["LOAD_WAIT"]), fire("G8", ["DUMP_BIN"], ["RUNOUT"]), fire("G9", ["RUNOUT"], ["LOAD_WAIT"]),
    fire("G10", ["RUNOUT"], ["START"]), fire("C1", ["CONTROL_OFF"], ["CONTROL"]), fire("C2", ["CONTROL"], ["CONTROL_OFF"]),
    rung("FILL_BIN: SILO_VALVE (N)", no("FILL_BIN"), coil("SILO_VALVE")),
    rung("DUMP_BIN: BIN_VALVE (N)", no("DUMP_BIN"), coil("BIN_VALVE")),
    rung("CONTROL_ACTION: blinker. BLINK (OFF period) runs while CONTROL.X & NOT BLANK.Q; BLANK (ON period) runs while BLINK.Q",
      ser(no("CONTROL"), nc("BLANK.Q"), blk("TON", "BLINK", { pins: { PT: "BLINK_TIME" } }), blk("TON", "BLANK", { pins: { PT: "BLINK_TIME" } })),
      coil("BLANK_PULSE")),
    rung("CONTROL_ACTION: OK_TO_RUN := CONTROL.X & TRUCK_ON_RAMP", ser(no("CONTROL"), no("TRUCK_ON_RAMP")), coil("OK_TO_RUN")),
    rung("CONTROL_ACTION: CONVEYOR_MOTOR := OK_TO_RUN & OR(JOG_PB, RUN_IN.X, DUMP_BIN.X, RUNOUT.X)",
      ser(no("OK_TO_RUN"), par(no("JOG_PB"), no("RUN_IN"), no("DUMP_BIN"), no("RUNOUT"))), coil("CONVEYOR_MOTOR")),
    rung("MONITOR_ACTION: CONVEYOR_LAMP := CONVEYOR_MOTOR & BLINK.Q", ser(no("CONVEYOR_MOTOR"), no("BLINK.Q")), coil("CONVEYOR_LAMP")),
    rung("MONITOR_ACTION: CONTROL_LAMP := CONTROL.X OR LAMP_TEST", par(no("CONTROL"), no("LAMP_TEST")), coil("CONTROL_LAMP")),
    rung("MONITOR_ACTION: TRUCK_LAMP := TRUCK_ON_RAMP OR LAMP_TEST", par(no("TRUCK_ON_RAMP"), no("LAMP_TEST")), coil("TRUCK_LAMP")),
    rung("MONITOR_ACTION: SILO_EMPTY_LAMP := BLINK.Q & SILO_EMPTY_LS OR LAMP_TEST", par(ser(no("BLINK.Q"), no("SILO_EMPTY_LS")), no("LAMP_TEST")), coil("SILO_EMPTY_LAMP")),
    rung("MONITOR_ACTION: SIREN_ACK -> SILENCE_TMR (TP) -> SIREN_FF.R1; SIREN_FF.S := SILO_EMPTY_LS",
      ser(no("SIREN_ACK"), blk("TP", "SILENCE_TMR", { pins: { PT: "SILENT_TIME" } }), blk("RS", "SIREN_FF", { powerIn: "R1", powerOut: "Q1", pins: { S: "SILO_EMPTY_LS" } })),
      coil("SIREN")),
    rung("MONITOR_ACTION: PV := BCD_TO_INT(SETPOINT)", null, func("BCD_TO_INT", ["SETPOINT"], "SP_INT")),
    rung("MONITOR_ACTION: PULSE runs while FILL_BIN.X & NOT PULSE.Q; LEVEL_CTR counts PULSE.Q, reset by BIN_EMPTY_LS",
      ser(no("FILL_BIN"), nc("PULSE.Q"), blk("TON", "PULSE", { pins: { PT: "PULSE_TIME" } }), blk("CTU", "LEVEL_CTR", { pins: { R: "BIN_EMPTY_LS", PV: "SP_INT" } })),
      coil("BIN_FULL")),
    rung("MONITOR_ACTION: BIN_LEVEL := INT_TO_BCD(LEVEL_CTR.CV)", null, func("INT_TO_BCD", ["LEVEL_CTR.CV"], "BIN_LEVEL"))
  ]
});

// ------------------------------------------------------------------ F.8 AGV
write("F08_AGV.ld.json", {
  program: "F08_AGV",
  comment: `${T} F.8: program AGV (automatic guided vehicle). The two SFCs of figure F.12 (main sequence and single-cycle sequence) become one BOOL per step: transition rungs, firing rungs, then actions. Divergences take the left branch first. Addresses from figure F.11 (%IX1 -> %IX0.1, %QX1 -> %QX0.1). The vehicle starts on the left, so LEFT_LS should be TRUE at the start.`,
  variables: [
    vin("SINGLE_PB", "BOOL", { address: "%IX0.1", comment: "1 cycle" }),
    vin("DOUBLE_PB", "BOOL", { address: "%IX0.2", comment: "2 cycles" }),
    vin("LEFT_LS", "BOOL", { address: "%IX0.3", comment: "Left limit switch (normal position)" }),
    vin("RIGHT_LS", "BOOL", { address: "%IX0.4", comment: "Right limit switch" }),
    vout("FWD_MOTOR", "BOOL", { address: "%QX0.1" }),
    vout("REV_MOTOR", "BOOL", { address: "%QX0.2" }),
    step("START", true, "initial, main sequence"), step("SINGLE"), step("DOUBLE_1"), step("DOUBLE_WAIT"), step("DOUBLE_2"), step("NON_REPEAT"),
    step("READY", true, "initial, single-cycle sequence"), step("FORWARD"), step("REVERSE"), step("DONE"),
    v("CYCLE", "BOOL", "VAR", { comment: "Perform one cycle (N action of SINGLE, DOUBLE_1, DOUBLE_2)" }),
    trans("A1", "START -> SINGLE"), trans("A2", "START -> DOUBLE_1"), trans("A3", "SINGLE -> NON_REPEAT"),
    trans("A4", "SINGLE -> DOUBLE_WAIT"), trans("A5", "DOUBLE_1 -> DOUBLE_WAIT"), trans("A6", "DOUBLE_WAIT -> DOUBLE_2"),
    trans("A7", "DOUBLE_2 -> NON_REPEAT"), trans("A8", "NON_REPEAT -> START"),
    trans("B1", "READY -> FORWARD"), trans("B2", "FORWARD -> REVERSE"), trans("B3", "REVERSE -> DONE"), trans("B4", "DONE -> READY")
  ],
  rungs: [
    rung("A1: READY.X & SINGLE_PB (left branch)", ser(no("START"), no("READY"), no("SINGLE_PB")), coil("A1")),
    rung("A2: READY.X & DOUBLE_PB", ser(no("START"), nc("A1"), no("READY"), no("DOUBLE_PB")), coil("A2")),
    rung("A3: DONE.X & NOT DOUBLE_PB (left branch)", ser(no("SINGLE"), no("DONE"), nc("DOUBLE_PB")), coil("A3")),
    rung("A4: DONE.X & DOUBLE_PB", ser(no("SINGLE"), nc("A3"), no("DONE"), no("DOUBLE_PB")), coil("A4")),
    rung("A5: DONE.X", ser(no("DOUBLE_1"), no("DONE")), coil("A5")),
    rung("A6: READY.X", ser(no("DOUBLE_WAIT"), no("READY")), coil("A6")),
    rung("A7: DONE.X", ser(no("DOUBLE_2"), no("DONE")), coil("A7")),
    rung("A8: NOT (SINGLE_PB OR DOUBLE_PB)", ser(no("NON_REPEAT"), nc("SINGLE_PB"), nc("DOUBLE_PB")), coil("A8")),
    rung("B1: CYCLE", ser(no("READY"), no("CYCLE")), coil("B1")),
    rung("B2: RIGHT_LS", ser(no("FORWARD"), no("RIGHT_LS")), coil("B2")),
    rung("B3: LEFT_LS", ser(no("REVERSE"), no("LEFT_LS")), coil("B3")),
    rung("B4: NOT CYCLE", ser(no("DONE"), nc("CYCLE")), coil("B4")),
    fire("A1", ["START"], ["SINGLE"]), fire("A2", ["START"], ["DOUBLE_1"]), fire("A3", ["SINGLE"], ["NON_REPEAT"]),
    fire("A4", ["SINGLE"], ["DOUBLE_WAIT"]), fire("A5", ["DOUBLE_1"], ["DOUBLE_WAIT"]), fire("A6", ["DOUBLE_WAIT"], ["DOUBLE_2"]),
    fire("A7", ["DOUBLE_2"], ["NON_REPEAT"]), fire("A8", ["NON_REPEAT"], ["START"]),
    fire("B1", ["READY"], ["FORWARD"]), fire("B2", ["FORWARD"], ["REVERSE"]), fire("B3", ["REVERSE"], ["DONE"]), fire("B4", ["DONE"], ["READY"]),
    rung("CYCLE (N) in SINGLE, DOUBLE_1, DOUBLE_2", par(no("SINGLE"), no("DOUBLE_1"), no("DOUBLE_2")), coil("CYCLE")),
    rung("FORWARD: FWD_MOTOR (N)", no("FORWARD"), coil("FWD_MOTOR")),
    rung("REVERSE: REV_MOTOR (N)", no("REVERSE"), coil("REV_MOTOR"))
  ]
});

for (const r of results) {
  console.log(`${r.ok ? "OK  " : "FAIL"} ${r.file}${r.ok ? "" : `  ${r.title}`}`);
  for (const e of r.errors || []) console.log(`       ${e.path}: ${e.message}`);
  for (const e of r.compileErrors) console.log(`       compile: ${JSON.stringify(e)}`);
  for (const n of r.notes) console.log(`       note: ${n}`);
}
