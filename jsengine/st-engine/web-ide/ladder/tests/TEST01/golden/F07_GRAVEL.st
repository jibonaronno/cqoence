(* Generated from ladder program F07_GRAVEL (format v2) *)
(* IEC 61131-3 Annex F F.7: program GRAVEL. The SFCs (figures F.4, F.5, F.7) *)
(* become one BOOL per step: transition rungs, then firing rungs, then the *)
(* actions CONTROL_ACTION and MONITOR_ACTION (figure F.6 FBD) as ladder. Step *)
(* times RUN_IN.T and RUNOUT.T are TONs on those steps, in their transition *)
(* rungs; block outputs such as BLINK.Q and LEVEL_CTR.Q are read directly. *)
(* Addresses from figure F.8 (%I0.0 -> %IX0.0, %IB2, %Q4.0 -> %QX4.0, %B6 -> *)
(* %QB6). Timer presets are not given in the standard; the values here are *)
(* examples. LEVEL_CTR is VAR RETAIN in the standard; the format has no *)
(* RETAIN yet. *)

PROGRAM F07_GRAVEL
VAR_INPUT
  OFF_PB AT %IX0.0 : BOOL;
  ON_PB AT %IX0.1 : BOOL;
  FILL_PB AT %IX0.2 : BOOL;
  SIREN_ACK AT %IX0.3 : BOOL;
  LOAD_PB AT %IX0.4 : BOOL;        (* Load truck from bin *)
  JOG_PB AT %IX0.5 : BOOL;
  LAMP_TEST AT %IX0.7 : BOOL;
  TRUCK_ON_RAMP AT %IX1.4 : BOOL;  (* Optical sensor *)
  SILO_EMPTY_LS AT %IX1.5 : BOOL;
  BIN_EMPTY_LS AT %IX1.6 : BOOL;
  SETPOINT AT %IB2 : BYTE;         (* 2-digit BCD *)
END_VAR
VAR_OUTPUT
  CONTROL_LAMP AT %QX4.0 : BOOL;
  TRUCK_LAMP AT %QX4.2 : BOOL;
  SILO_EMPTY_LAMP AT %QX4.3 : BOOL;
  CONVEYOR_LAMP AT %QX5.3 : BOOL;
  CONVEYOR_MOTOR AT %QX5.4 : BOOL;
  SILO_VALVE AT %QX5.5 : BOOL;
  BIN_VALVE AT %QX5.6 : BOOL;
  SIREN AT %QX5.7 : BOOL;
  BIN_LEVEL AT %QB6 : BYTE;  (* 2-digit BCD *)
END_VAR
VAR
  BLINK_TIME : TIME := T#500ms;  (* BLINK ON/OFF time *)
  PULSE_TIME : TIME := T#1s;     (* LEVEL_CTR increment interval *)
  RUNOUT_TIME : TIME := T#5s;    (* Conveyor running time after loading *)
  RUN_IN_TIME : TIME := T#3s;    (* Conveyor running time before loading *)
  SILENT_TIME : TIME := T#10s;   (* Siren silent time after SIREN_ACK *)
  OK_TO_RUN : BOOL;              (* 1 = Conveyor is allowed to run *)
  BLINK : TON;                   (* Blinker OFF period timer / ON output *)
  BLANK : TON;                   (* Blinker ON period timer / blanking pulse *)
  PULSE : TON;                   (* LEVEL_CTR pulse interval timer *)
  SIREN_FF : RS;
  SILENCE_TMR : TP;              (* Siren silent period timer *)
  LEVEL_CTR : CTU;
  SP_INT : INT;                  (* BCD_TO_INT(SETPOINT) *)
  BLANK_PULSE : BOOL;            (* BLANK.Q: blanking pulse *)
  BIN_FULL : BOOL;               (* LEVEL_CTR.Q *)
  START : BOOL := TRUE;          (* Step START: initial, major operating states *)
  FILL_BIN : BOOL;               (* Step FILL_BIN *)
  LOAD_WAIT : BOOL;              (* Step LOAD_WAIT *)
  RUN_IN : BOOL;                 (* Step RUN_IN *)
  DUMP_BIN : BOOL;               (* Step DUMP_BIN *)
  RUNOUT : BOOL;                 (* Step RUNOUT *)
  CONTROL_OFF : BOOL := TRUE;    (* Step CONTROL_OFF: initial, control state sequencing *)
  CONTROL : BOOL;                (* Step CONTROL *)
  RUN_IN_T : TON;                (* Step time RUN_IN.T *)
  RUNOUT_T : TON;                (* Step time RUNOUT.T *)
  G1 : BOOL;                     (* Transition START -> FILL_BIN *)
  G2 : BOOL;                     (* Transition FILL_BIN -> START *)
  G3 : BOOL;                     (* Transition FILL_BIN -> LOAD_WAIT *)
  G4 : BOOL;                     (* Transition LOAD_WAIT -> RUN_IN *)
  G5 : BOOL;                     (* Transition RUN_IN -> LOAD_WAIT *)
  G6 : BOOL;                     (* Transition RUN_IN -> DUMP_BIN *)
  G7 : BOOL;                     (* Transition DUMP_BIN -> LOAD_WAIT *)
  G8 : BOOL;                     (* Transition DUMP_BIN -> RUNOUT *)
  G9 : BOOL;                     (* Transition RUNOUT -> LOAD_WAIT *)
  G10 : BOOL;                    (* Transition RUNOUT -> START *)
  C1 : BOOL;                     (* Transition CONTROL_OFF -> CONTROL *)
  C2 : BOOL;                     (* Transition CONTROL -> CONTROL_OFF *)
  LD_P_1 : BOOL;                 (* hidden: power of rung r13 *)
  LD_P_2 : BOOL;                 (* hidden: power of rung r14 *)
  LD_P_3 : BOOL;                 (* hidden: power of rung r15 *)
  LD_P_4 : BOOL;                 (* hidden: power of rung r16 *)
  LD_P_5 : BOOL;                 (* hidden: power of rung r17 *)
  LD_P_6 : BOOL;                 (* hidden: power of rung r18 *)
  LD_P_7 : BOOL;                 (* hidden: power of rung r19 *)
  LD_P_8 : BOOL;                 (* hidden: power of rung r20 *)
  LD_P_9 : BOOL;                 (* hidden: power of rung r21 *)
  LD_P_10 : BOOL;                (* hidden: power of rung r22 *)
  LD_P_11 : BOOL;                (* hidden: power of rung r23 *)
  LD_P_12 : BOOL;                (* hidden: power of rung r24 *)
END_VAR

(* Rung r1: G1: FILL_PB & CONTROL.X *)
G1 := START AND FILL_PB AND CONTROL;

(* Rung r2: G2: NOT FILL_PB OR NOT CONTROL.X (left branch, has priority) *)
G2 := FILL_BIN AND (NOT FILL_PB OR NOT CONTROL);

(* Rung r3: G3: LEVEL_CTR.Q *)
G3 := FILL_BIN AND NOT G2 AND LEVEL_CTR.Q;

(* Rung r4: G4: LOAD_PB & OK_TO_RUN *)
G4 := LOAD_WAIT AND LOAD_PB AND OK_TO_RUN;

(* Rung r5: G5: NOT OK_TO_RUN *)
G5 := RUN_IN AND NOT OK_TO_RUN;

(* Rung r6: G6: RUN_IN.T > RUN_IN_TIME (TON on the RUN_IN step) *)
RUN_IN_T(IN := RUN_IN, PT := RUN_IN_TIME);
G6 := RUN_IN_T.Q AND NOT G5;

(* Rung r7: G7: NOT OK_TO_RUN *)
G7 := DUMP_BIN AND NOT OK_TO_RUN;

(* Rung r8: G8: BIN_EMPTY_LS *)
G8 := DUMP_BIN AND NOT G7 AND BIN_EMPTY_LS;

(* Rung r9: G9: NOT OK_TO_RUN *)
G9 := RUNOUT AND NOT OK_TO_RUN;

(* Rung r10: G10: RUNOUT.T >= RUNOUT_TIME (TON on the RUNOUT step) *)
RUNOUT_T(IN := RUNOUT, PT := RUNOUT_TIME);
G10 := RUNOUT_T.Q AND NOT G9;

(* Rung r11: C1: ON_PB & NOT OFF_PB *)
C1 := CONTROL_OFF AND ON_PB AND NOT OFF_PB;

(* Rung r12: C2: OFF_PB *)
C2 := CONTROL AND OFF_PB;

(* Rung r13: Fire G1: START -> FILL_BIN *)
LD_P_1 := G1;
IF LD_P_1 THEN START := FALSE; END_IF;
IF LD_P_1 THEN FILL_BIN := TRUE; END_IF;

(* Rung r14: Fire G2: FILL_BIN -> START *)
LD_P_2 := G2;
IF LD_P_2 THEN FILL_BIN := FALSE; END_IF;
IF LD_P_2 THEN START := TRUE; END_IF;

(* Rung r15: Fire G3: FILL_BIN -> LOAD_WAIT *)
LD_P_3 := G3;
IF LD_P_3 THEN FILL_BIN := FALSE; END_IF;
IF LD_P_3 THEN LOAD_WAIT := TRUE; END_IF;

(* Rung r16: Fire G4: LOAD_WAIT -> RUN_IN *)
LD_P_4 := G4;
IF LD_P_4 THEN LOAD_WAIT := FALSE; END_IF;
IF LD_P_4 THEN RUN_IN := TRUE; END_IF;

(* Rung r17: Fire G5: RUN_IN -> LOAD_WAIT *)
LD_P_5 := G5;
IF LD_P_5 THEN RUN_IN := FALSE; END_IF;
IF LD_P_5 THEN LOAD_WAIT := TRUE; END_IF;

(* Rung r18: Fire G6: RUN_IN -> DUMP_BIN *)
LD_P_6 := G6;
IF LD_P_6 THEN RUN_IN := FALSE; END_IF;
IF LD_P_6 THEN DUMP_BIN := TRUE; END_IF;

(* Rung r19: Fire G7: DUMP_BIN -> LOAD_WAIT *)
LD_P_7 := G7;
IF LD_P_7 THEN DUMP_BIN := FALSE; END_IF;
IF LD_P_7 THEN LOAD_WAIT := TRUE; END_IF;

(* Rung r20: Fire G8: DUMP_BIN -> RUNOUT *)
LD_P_8 := G8;
IF LD_P_8 THEN DUMP_BIN := FALSE; END_IF;
IF LD_P_8 THEN RUNOUT := TRUE; END_IF;

(* Rung r21: Fire G9: RUNOUT -> LOAD_WAIT *)
LD_P_9 := G9;
IF LD_P_9 THEN RUNOUT := FALSE; END_IF;
IF LD_P_9 THEN LOAD_WAIT := TRUE; END_IF;

(* Rung r22: Fire G10: RUNOUT -> START *)
LD_P_10 := G10;
IF LD_P_10 THEN RUNOUT := FALSE; END_IF;
IF LD_P_10 THEN START := TRUE; END_IF;

(* Rung r23: Fire C1: CONTROL_OFF -> CONTROL *)
LD_P_11 := C1;
IF LD_P_11 THEN CONTROL_OFF := FALSE; END_IF;
IF LD_P_11 THEN CONTROL := TRUE; END_IF;

(* Rung r24: Fire C2: CONTROL -> CONTROL_OFF *)
LD_P_12 := C2;
IF LD_P_12 THEN CONTROL := FALSE; END_IF;
IF LD_P_12 THEN CONTROL_OFF := TRUE; END_IF;

(* Rung r25: FILL_BIN: SILO_VALVE (N) *)
SILO_VALVE := FILL_BIN;

(* Rung r26: DUMP_BIN: BIN_VALVE (N) *)
BIN_VALVE := DUMP_BIN;

(* Rung r27: CONTROL_ACTION: blinker. BLINK (OFF period) runs while CONTROL.X & NOT BLANK.Q; BLANK (ON period) runs while BLINK.Q *)
BLINK(IN := CONTROL AND NOT BLANK.Q, PT := BLINK_TIME);
BLANK(IN := BLINK.Q, PT := BLINK_TIME);
BLANK_PULSE := BLANK.Q;

(* Rung r28: CONTROL_ACTION: OK_TO_RUN := CONTROL.X & TRUCK_ON_RAMP *)
OK_TO_RUN := CONTROL AND TRUCK_ON_RAMP;

(* Rung r29: CONTROL_ACTION: CONVEYOR_MOTOR := OK_TO_RUN & OR(JOG_PB, RUN_IN.X, DUMP_BIN.X, RUNOUT.X) *)
CONVEYOR_MOTOR := OK_TO_RUN AND (JOG_PB OR RUN_IN OR DUMP_BIN OR RUNOUT);

(* Rung r30: MONITOR_ACTION: CONVEYOR_LAMP := CONVEYOR_MOTOR & BLINK.Q *)
CONVEYOR_LAMP := CONVEYOR_MOTOR AND BLINK.Q;

(* Rung r31: MONITOR_ACTION: CONTROL_LAMP := CONTROL.X OR LAMP_TEST *)
CONTROL_LAMP := CONTROL OR LAMP_TEST;

(* Rung r32: MONITOR_ACTION: TRUCK_LAMP := TRUCK_ON_RAMP OR LAMP_TEST *)
TRUCK_LAMP := TRUCK_ON_RAMP OR LAMP_TEST;

(* Rung r33: MONITOR_ACTION: SILO_EMPTY_LAMP := BLINK.Q & SILO_EMPTY_LS OR LAMP_TEST *)
SILO_EMPTY_LAMP := (BLINK.Q AND SILO_EMPTY_LS) OR LAMP_TEST;

(* Rung r34: MONITOR_ACTION: SIREN_ACK -> SILENCE_TMR (TP) -> SIREN_FF.R1; SIREN_FF.S := SILO_EMPTY_LS *)
SILENCE_TMR(IN := SIREN_ACK, PT := SILENT_TIME);
SIREN_FF(R1 := SILENCE_TMR.Q, S := SILO_EMPTY_LS);
SIREN := SIREN_FF.Q1;

(* Rung r35: MONITOR_ACTION: PV := BCD_TO_INT(SETPOINT) *)
SP_INT := BCD_TO_INT(SETPOINT);

(* Rung r36: MONITOR_ACTION: PULSE runs while FILL_BIN.X & NOT PULSE.Q; LEVEL_CTR counts PULSE.Q, reset by BIN_EMPTY_LS *)
PULSE(IN := FILL_BIN AND NOT PULSE.Q, PT := PULSE_TIME);
LEVEL_CTR(CU := PULSE.Q, R := BIN_EMPTY_LS, PV := SP_INT);
BIN_FULL := LEVEL_CTR.Q;

(* Rung r37: MONITOR_ACTION: BIN_LEVEL := INT_TO_BCD(LEVEL_CTR.CV) *)
BIN_LEVEL := INT_TO_BCD(LEVEL_CTR.CV);

END_PROGRAM
