(* Generated from ladder program F06_10_PID (format v2) *)
(* IEC 61131-3 Annex F F.6.10: PID controller (body in ST, composed of *)
(* INTEGRAL F.6.4 and DERIVATIVE F.6.5) on a rung: AUTO contact -> PID (power *)
(* into AUTO) -> coil IN_AUTO (ENO). *)

FUNCTION_BLOCK INTEGRAL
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
END_FUNCTION_BLOCK

FUNCTION_BLOCK DERIVATIVE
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
END_FUNCTION_BLOCK

FUNCTION_BLOCK PID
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
END_FUNCTION_BLOCK

PROGRAM F06_10_PID
VAR_INPUT
  AUTO AT %IX0.0 : BOOL;    (* 0 - manual, 1 - automatic *)
  PV : REAL := 40.0;        (* Process variable *)
  SP : REAL := 50.0;        (* Set point *)
  X0 : REAL := 0.0;         (* Manual output adjustment *)
  KP : REAL := 1.0;         (* Proportionality constant *)
  TR : REAL := 1000.0;      (* Reset time *)
  TD : REAL := 0.0;         (* Derivative time constant *)
  CYCLE : TIME := T#100ms;  (* Sampling period *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;               (* Controller output *)
  IN_AUTO AT %QX0.0 : BOOL;  (* PID.ENO *)
END_VAR
VAR
  LOOP1 : PID;
END_VAR

(* Rung r1: PID loop *)
LOOP1(AUTO := AUTO, PV := PV, SP := SP, X0 := X0, KP := KP, TR := TR, TD := TD, CYCLE := CYCLE);
XOUT := LOOP1.XOUT;
IN_AUTO := LOOP1.ENO;

END_PROGRAM
