(* Generated from ladder program B04_TOGGLE (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. One push button toggles a lamp: the rising edge of PB (a *)
(* P contact) gives a one-scan pulse; the lamp changes state on each pulse *)
(* (LAMP := PULSE XOR LAMP, drawn as two branches). *)

PROGRAM B04_TOGGLE
VAR_INPUT
  PB AT %IX0.0 : BOOL;  (* Push button *)
END_VAR
VAR_OUTPUT
  LAMP AT %QX0.0 : BOOL;  (* Lamp *)
END_VAR
VAR
  PULSE : BOOL;      (* TRUE for one scan when PB is pressed *)
  LD_RT_1 : R_TRIG;  (* hidden: P contact on PB *)
END_VAR

(* Rung r1: One-scan pulse on the rising edge of PB *)
LD_RT_1(CLK := PB);
PULSE := LD_RT_1.Q;

(* Rung r2: Toggle: on with a pulse while off, stays on without a pulse *)
LAMP := (PULSE AND NOT LAMP) OR (NOT PULSE AND LAMP);

END_PROGRAM
