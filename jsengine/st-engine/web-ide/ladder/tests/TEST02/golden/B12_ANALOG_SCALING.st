(* Generated from ladder program B12_ANALOG_SCALING (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Analog scaling: a raw input of 0..4095 (the 12-bit ADC *)
(* of the board) becomes 0.0..100.0 % with a chain of function boxes *)
(* (INT_TO_REAL, MUL, DIV, LIMIT) wired by @ wires; compare boxes give low *)
(* and high alarms. *)

PROGRAM B12_ANALOG_SCALING
VAR_INPUT
  RAW AT %IW2 : INT;       (* Analog input, 0..4095 *)
  LOW_SP : REAL := 10.0;   (* Low alarm below, % *)
  HIGH_SP : REAL := 90.0;  (* High alarm above, % *)
END_VAR
VAR_OUTPUT
  PERCENT : REAL;    (* Scaled value, % *)
  LOW_ALARM AT %QX0.0 : BOOL;
  HIGH_ALARM AT %QX0.1 : BOOL;
  SCALED_OK : BOOL;  (* The scaling ran (ENO of the chain) *)
END_VAR
VAR
  LD_ENO_1 : BOOL;  (* hidden: ENO of INT_TO_REAL in rung r1 *)
  LD_R_1 : REAL;    (* hidden: result of INT_TO_REAL in rung r1 *)
  LD_ENO_2 : BOOL;  (* hidden: ENO of MUL in rung r1 *)
  LD_R_2 : REAL;    (* hidden: result of MUL in rung r1 *)
  LD_ENO_3 : BOOL;  (* hidden: ENO of DIV in rung r1 *)
  LD_R_3 : REAL;    (* hidden: result of DIV in rung r1 *)
  LD_ENO_4 : BOOL;  (* hidden: ENO of LIMIT in rung r1 *)
  LD_R_4 : REAL;    (* hidden: result of LIMIT in rung r1 *)
END_VAR

(* Rung r1: PERCENT := LIMIT(0, REAL(RAW) * 100 / 4095, 100) *)
LD_R_1 := INT_TO_REAL(EN := TRUE, IN := RAW, ENO => LD_ENO_1);
LD_R_2 := MUL(EN := LD_ENO_1, IN1 := LD_R_1, IN2 := 100.0, ENO => LD_ENO_2);
LD_R_3 := DIV(EN := LD_ENO_2, IN1 := LD_R_2, IN2 := 4095.0, ENO => LD_ENO_3);
LD_R_4 := LIMIT(EN := LD_ENO_3, MN := 0.0, IN := LD_R_3, MX := 100.0, ENO => LD_ENO_4);
IF LD_ENO_4 THEN PERCENT := LD_R_4; END_IF;
SCALED_OK := LD_ENO_4;

(* Rung r2: Low alarm *)
LOW_ALARM := (PERCENT < LOW_SP);

(* Rung r3: High alarm *)
HIGH_ALARM := (PERCENT > HIGH_SP);

END_PROGRAM
