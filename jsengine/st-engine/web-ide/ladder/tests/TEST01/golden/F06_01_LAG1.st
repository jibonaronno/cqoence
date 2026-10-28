(* Generated from ladder program F06_01_LAG1 (format v2) *)
(* IEC 61131-3 Annex F F.6.1: first-order lag filter LAG1 (body in ST, as in *)
(* the standard) placed on a rung: RUN contact -> LAG1 (power into RUN) -> *)
(* coil RUNNING (ENO). CYCLE should match the PLC scan period. *)

FUNCTION_BLOCK LAG1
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
END_FUNCTION_BLOCK

PROGRAM F06_01_LAG1
VAR_INPUT
  RUN AT %IX0.0 : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL := 100.0;      (* Input variable *)
  TAU : TIME := T#1s;       (* Filter time constant *)
  CYCLE : TIME := T#100ms;  (* Sampling time interval *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;               (* Filtered output *)
  RUNNING AT %QX0.0 : BOOL;  (* LAG1.ENO *)
END_VAR
VAR
  FILTER : LAG1;
END_VAR

(* Rung r1: Lag filter *)
FILTER(RUN := RUN, XIN := XIN, TAU := TAU, CYCLE := CYCLE);
XOUT := FILTER.XOUT;
RUNNING := FILTER.ENO;

END_PROGRAM
