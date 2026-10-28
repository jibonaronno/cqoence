(* Generated from ladder program F06_07_LIMITS_ALARM (format v2) *)
(* IEC 61131-3 Annex F F.6.7: high/low limit alarm LIMITS_ALARM, its FBD body *)
(* drawn in ladder as a program: function boxes for EPS/2.0, H - EPS/2 and L *)
(* + EPS/2, two HYSTERESIS blocks (F.6.6, ST) through EN, and the >=1 as a *)
(* parallel. *)

FUNCTION_BLOCK HYSTERESIS
  (* Boolean hysteresis on difference *)
  (* of REAL inputs, XIN1 - XIN2      *)
VAR_INPUT XIN1, XIN2, EPS : REAL; END_VAR
VAR_OUTPUT Q : BOOL := 0; END_VAR
IF Q THEN IF XIN1 < (XIN2 - EPS) THEN Q := 0; END_IF;
ELSIF XIN1 > (XIN2 + EPS) THEN Q := 1;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_07_LIMITS_ALARM
VAR_INPUT
  H : REAL := 80.0;   (* High limit *)
  X : REAL := 50.0;   (* Variable value *)
  L : REAL := 20.0;   (* Lower limit *)
  EPS : REAL := 4.0;  (* Hysteresis *)
END_VAR
VAR_OUTPUT
  QH AT %QX0.0 : BOOL;  (* High flag *)
  Q AT %QX0.1 : BOOL;   (* Alarm output *)
  QL AT %QX0.2 : BOOL;  (* Low flag *)
END_VAR
VAR
  HALF_EPS : REAL;   (* EPS / 2.0 *)
  H_LIM : REAL;      (* H - EPS/2 *)
  L_LIM : REAL;      (* L + EPS/2 *)
  LIMITS_OK : BOOL;  (* ENO of the limit boxes *)
  HIGH_ALARM : HYSTERESIS;
  LOW_ALARM : HYSTERESIS;
  LD_ENO_1 : BOOL;   (* hidden: ENO of DIV in rung r1 *)
  LD_R_1 : REAL;     (* hidden: result of DIV in rung r1 *)
  LD_ENO_2 : BOOL;   (* hidden: ENO of SUB in rung r1 *)
  LD_R_2 : REAL;     (* hidden: result of SUB in rung r1 *)
  LD_ENO_3 : BOOL;   (* hidden: ENO of ADD in rung r1 *)
  LD_R_3 : REAL;     (* hidden: result of ADD in rung r1 *)
END_VAR

(* Rung r1: EPS/2.0, H - EPS/2, L + EPS/2 *)
LD_R_1 := DIV(EN := TRUE, IN1 := EPS, IN2 := 2.0, ENO => LD_ENO_1);
IF LD_ENO_1 THEN HALF_EPS := LD_R_1; END_IF;
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := H, IN2 := LD_R_1, ENO => LD_ENO_2);
IF LD_ENO_2 THEN H_LIM := LD_R_2; END_IF;
LD_R_3 := ADD(EN := LD_ENO_2, IN1 := L, IN2 := LD_R_1, ENO => LD_ENO_3);
IF LD_ENO_3 THEN L_LIM := LD_R_3; END_IF;
LIMITS_OK := LD_ENO_3;

(* Rung r2: HIGH_ALARM: X above H *)
HIGH_ALARM(EN := TRUE, XIN1 := X, XIN2 := H_LIM, EPS := HALF_EPS);
QH := HIGH_ALARM.Q;

(* Rung r3: LOW_ALARM: X below L *)
LOW_ALARM(EN := TRUE, XIN1 := L_LIM, XIN2 := X, EPS := HALF_EPS);
QL := LOW_ALARM.Q;

(* Rung r4: Q = QH >=1 QL *)
Q := QH OR QL;

END_PROGRAM
