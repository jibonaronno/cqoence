(* Generated from ladder program B09_TANK_LEVEL (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Tank level with hysteresis: in AUTO the fill pump starts *)
(* below LOW_SP and stops above HIGH_SP (an SR latch holds it in between); a *)
(* high-high level gives an alarm. LEVEL is the raw analog input, 0..4095 *)
(* (12-bit ADC). *)

PROGRAM B09_TANK_LEVEL
VAR_INPUT
  AUTO AT %IX0.0 : BOOL;   (* Automatic mode *)
  LEVEL AT %IW2 : INT;     (* Tank level, raw 0..4095 *)
  LOW_SP : INT := 1200;    (* Start filling below *)
  HIGH_SP : INT := 2900;   (* Stop filling above *)
  ALARM_SP : INT := 3700;  (* High-high alarm at *)
END_VAR
VAR_OUTPUT
  PUMP AT %QX0.0 : BOOL;        (* Fill pump *)
  HIGH_ALARM AT %QX0.1 : BOOL;  (* High-high level *)
END_VAR
VAR
  START_REQ : BOOL;
  STOP_REQ : BOOL;
  FILL : SR;  (* Pump latch *)
END_VAR

(* Rung r1: Start request: AUTO and level below LOW_SP *)
START_REQ := AUTO AND (LEVEL < LOW_SP);

(* Rung r2: Stop request: not AUTO, or level above HIGH_SP *)
STOP_REQ := NOT AUTO OR (LEVEL > HIGH_SP);

(* Rung r3: Pump latch: set by the start request, reset by the stop request *)
FILL(S1 := START_REQ, R := STOP_REQ);
PUMP := FILL.Q1;

(* Rung r4: High-high alarm *)
HIGH_ALARM := (LEVEL >= ALARM_SP);

END_PROGRAM
