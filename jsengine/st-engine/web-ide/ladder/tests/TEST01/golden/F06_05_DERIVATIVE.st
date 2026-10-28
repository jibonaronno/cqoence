(* Generated from ladder program F06_05_DERIVATIVE (format v2) *)
(* IEC 61131-3 Annex F F.6.5: differentiator DERIVATIVE (body in ST) on a *)
(* rung. *)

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

PROGRAM F06_05_DERIVATIVE
VAR_INPUT
  RUN AT %IX0.0 : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL := 0.0;        (* Input to be differentiated *)
  CYCLE : TIME := T#100ms;  (* Sampling period *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;               (* Differentiated output *)
  RUNNING AT %QX0.0 : BOOL;  (* DERIVATIVE.ENO *)
END_VAR
VAR
  DERIV : DERIVATIVE;
END_VAR

(* Rung r1: Differentiator *)
DERIV(RUN := RUN, XIN := XIN, CYCLE := CYCLE);
XOUT := DERIV.XOUT;
RUNNING := DERIV.ENO;

END_PROGRAM
