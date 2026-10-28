(* Generated from ladder program B05_FLASHER (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Flasher from two on-delay timers: T_OFF times the dark *)
(* phase and switches the lamp on, T_ON times the lit phase and restarts *)
(* T_OFF. ENABLE starts and stops it. *)

PROGRAM B05_FLASHER
VAR_INPUT
  ENABLE AT %IX0.0 : BOOL;     (* Flashing on *)
  ON_TIME : TIME := T#500ms;   (* Lamp on *)
  OFF_TIME : TIME := T#500ms;  (* Lamp off *)
END_VAR
VAR_OUTPUT
  LAMP AT %QX0.0 : BOOL;  (* Flashing lamp *)
END_VAR
VAR
  T_OFF : TON;       (* Dark phase *)
  T_ON : TON;        (* Lit phase *)
  CYCLE_END : BOOL;  (* Lit phase over: restart *)
END_VAR

(* Rung r1: Dark phase: after OFF_TIME the lamp goes on (until the lit phase ends) *)
T_OFF(IN := ENABLE AND NOT T_ON.Q, PT := OFF_TIME);
LAMP := T_OFF.Q;

(* Rung r2: Lit phase: after ON_TIME, T_OFF restarts (rung 1 opens for one scan) *)
T_ON(IN := LAMP, PT := ON_TIME);
CYCLE_END := T_ON.Q;

END_PROGRAM
