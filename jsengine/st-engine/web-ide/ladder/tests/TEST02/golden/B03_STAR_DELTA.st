(* Generated from ladder program B03_STAR_DELTA (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Star-delta starter: the main contactor and the star *)
(* contactor start the motor; after T_SWITCH the star contactor drops and the *)
(* delta contactor picks up. Star and delta interlock each other. *)

PROGRAM B03_STAR_DELTA
VAR_INPUT
  START AT %IX0.0 : BOOL;   (* Start push button *)
  STOP AT %IX0.1 : BOOL;    (* Stop push button (TRUE while pressed) *)
  T_SWITCH : TIME := T#5s;  (* Time in star before the change-over *)
END_VAR
VAR_OUTPUT
  MAIN AT %QX0.0 : BOOL;   (* Main contactor *)
  STAR AT %QX0.1 : BOOL;   (* Star contactor *)
  DELTA AT %QX0.2 : BOOL;  (* Delta contactor *)
END_VAR
VAR
  T_STAR : TON;    (* Star time *)
  TIME_UP : BOOL;  (* Star time has run out *)
END_VAR

(* Rung r1: Main contactor with seal-in *)
MAIN := (START OR MAIN) AND NOT STOP;

(* Rung r2: Star time runs while the main contactor is on *)
T_STAR(IN := MAIN, PT := T_SWITCH);
TIME_UP := T_STAR.Q;

(* Rung r3: Star until the time is up, never together with delta *)
STAR := MAIN AND NOT TIME_UP AND NOT DELTA;

(* Rung r4: Delta after the time, never together with star *)
DELTA := MAIN AND TIME_UP AND NOT STAR;

END_PROGRAM
