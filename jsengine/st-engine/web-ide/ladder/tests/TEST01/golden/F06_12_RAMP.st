(* Generated from ladder program F06_12_RAMP (format v2) *)
(* IEC 61131-3 Annex F F.6.12: time-based ramp RAMP (body in ST) on a rung: *)
(* RUN contact -> RAMP (power into RUN, out of BUSY) -> coil BUSY. *)

FUNCTION_BLOCK RAMP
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
END_FUNCTION_BLOCK

PROGRAM F06_12_RAMP
VAR_INPUT
  RUN AT %IX0.0 : BOOL;     (* 0 - track X0, 1 - ramp to/track X1 *)
  X0 : REAL := 0.0;
  X1 : REAL := 100.0;
  TR : TIME := T#10s;       (* Ramp duration *)
  CYCLE : TIME := T#100ms;  (* Sampling period *)
END_VAR
VAR_OUTPUT
  BUSY AT %QX0.0 : BOOL;  (* 1 during ramping period *)
  XOUT : REAL;
END_VAR
VAR
  RMP : RAMP;
END_VAR

(* Rung r1: Ramp *)
RMP(RUN := RUN, X0 := X0, X1 := X1, TR := TR, CYCLE := CYCLE);
XOUT := RMP.XOUT;
BUSY := RMP.BUSY;

END_PROGRAM
