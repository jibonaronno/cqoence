(* Generated from ladder program B02_FWD_REV_INTERLOCK (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Forward / reverse motor with interlocks: each direction *)
(* is blocked by the other's contactor and push button, so both can never be *)
(* on. Pressing the other direction's button switches over directly. *)

PROGRAM B02_FWD_REV_INTERLOCK
VAR_INPUT
  FWD_PB AT %IX0.0 : BOOL;  (* Forward push button *)
  REV_PB AT %IX0.1 : BOOL;  (* Reverse push button *)
  STOP AT %IX0.2 : BOOL;    (* Stop push button (TRUE while pressed) *)
END_VAR
VAR_OUTPUT
  FWD AT %QX0.0 : BOOL;  (* Forward contactor *)
  REV AT %QX0.1 : BOOL;  (* Reverse contactor *)
END_VAR

(* Rung r1: Forward: seal-in, blocked by STOP, the reverse button and the reverse contactor *)
FWD := (FWD_PB OR FWD) AND NOT STOP AND NOT REV_PB AND NOT REV;

(* Rung r2: Reverse: seal-in, blocked by STOP, the forward button and the forward contactor *)
REV := (REV_PB OR REV) AND NOT STOP AND NOT FWD_PB AND NOT FWD;

END_PROGRAM
