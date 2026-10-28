(* Generated from ladder program B06_STAIRWAY_LIGHT (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Stairway light: either push button switches the light *)
(* on; an off-delay timer (TOF) keeps it on for LIGHT_TIME after the button *)
(* is released. Pressing again restarts the time. *)

PROGRAM B06_STAIRWAY_LIGHT
VAR_INPUT
  PB_DOWN AT %IX0.0 : BOOL;    (* Push button downstairs *)
  PB_UP AT %IX0.1 : BOOL;      (* Push button upstairs *)
  LIGHT_TIME : TIME := T#30s;  (* Light stays on after release *)
END_VAR
VAR_OUTPUT
  LIGHT AT %QX0.0 : BOOL;  (* Stairway light *)
END_VAR
VAR
  T_LIGHT : TOF;  (* Off delay *)
END_VAR

(* Rung r1: Either button, then the off delay *)
T_LIGHT(IN := PB_DOWN OR PB_UP, PT := LIGHT_TIME);
LIGHT := T_LIGHT.Q;

END_PROGRAM
