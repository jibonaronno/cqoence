(* Generated from ladder program B11_ALARM_ACK (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Alarm with acknowledge: a new fault makes the lamp flash *)
(* and the horn sound; ACK silences the horn and makes the lamp steady while *)
(* the fault is still there; the lamp goes out when the fault is gone and *)
(* acknowledged. *)

PROGRAM B11_ALARM_ACK
VAR_INPUT
  FAULT AT %IX0.0 : BOOL;  (* Fault signal *)
  ACK AT %IX0.1 : BOOL;    (* Acknowledge push button *)
END_VAR
VAR_OUTPUT
  ALARM_LAMP AT %QX0.0 : BOOL;
  HORN AT %QX0.1 : BOOL;
END_VAR
VAR
  UNACK : BOOL;      (* Alarm not acknowledged yet *)
  FLASH : BOOL;      (* 1 Hz flash *)
  TICK : BOOL;       (* Every 500 ms, for one scan *)
  T_FLASH : TON;
  LD_RT_1 : R_TRIG;  (* hidden: P contact on FAULT *)
END_VAR

(* Rung r1: 500 ms tick (the timer restarts itself) *)
T_FLASH(IN := NOT TICK, PT := T#500ms);
TICK := T_FLASH.Q;

(* Rung r2: Flash: toggles on each tick *)
FLASH := (TICK AND NOT FLASH) OR (NOT TICK AND FLASH);

(* Rung r3: A new fault is unacknowledged *)
LD_RT_1(CLK := FAULT);
IF LD_RT_1.Q THEN UNACK := TRUE; END_IF;

(* Rung r4: ACK acknowledges *)
IF ACK THEN UNACK := FALSE; END_IF;

(* Rung r5: Lamp: flashing until acknowledged, then steady while the fault lasts *)
ALARM_LAMP := (UNACK AND FLASH) OR (NOT UNACK AND FAULT);

(* Rung r6: Horn until acknowledged *)
HORN := UNACK;

END_PROGRAM
