(* Generated from ladder program F06_04_INTEGRAL (format v2) *)
(* IEC 61131-3 Annex F F.6.4: integrator INTEGRAL (body in ST) on a rung: RUN *)
(* contact -> INTEGRAL (power into RUN, out of Q = NOT R1) -> coil NOT_RESET. *)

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

PROGRAM F06_04_INTEGRAL
VAR_INPUT
  RUN AT %IX0.0 : BOOL;     (* 1 = run, 0 = reset *)
  R1 AT %IX0.1 : BOOL;      (* Overriding reset *)
  XIN : REAL := 0.01;       (* Input variable *)
  X0 : REAL := 0.0;         (* Initial value *)
  CYCLE : TIME := T#100ms;  (* Sampling period *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;                 (* Integrated output *)
  NOT_RESET AT %QX0.0 : BOOL;  (* INTEGRAL.Q *)
END_VAR
VAR
  INTEG : INTEGRAL;
END_VAR

(* Rung r1: Integrator *)
INTEG(RUN := RUN, R1 := R1, XIN := XIN, X0 := X0, CYCLE := CYCLE);
XOUT := INTEG.XOUT;
NOT_RESET := INTEG.Q;

END_PROGRAM
