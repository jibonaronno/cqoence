(* Generated from ladder program B01_START_STOP (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Motor start / stop: START latches the motor through its *)
(* own contact (seal-in); STOP or an overload trip drops it. The trip lamp *)
(* shows the overload. *)

PROGRAM B01_START_STOP
VAR_INPUT
  START AT %IX0.0 : BOOL;     (* Start push button (normally open) *)
  STOP AT %IX0.1 : BOOL;      (* Stop push button (TRUE while pressed) *)
  OVERLOAD AT %IX0.2 : BOOL;  (* Motor overload relay tripped *)
END_VAR
VAR_OUTPUT
  MOTOR AT %QX0.0 : BOOL;      (* Motor contactor *)
  TRIP_LAMP AT %QX0.1 : BOOL;  (* Overload indication *)
END_VAR

(* Rung r1: Seal-in: START or the motor's own contact keeps it on until STOP or OVERLOAD *)
MOTOR := (START OR MOTOR) AND NOT STOP AND NOT OVERLOAD;

(* Rung r2: Overload lamp *)
TRIP_LAMP := OVERLOAD;

END_PROGRAM
