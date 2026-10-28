(* Generated from ladder program F06_09_ANALOG_MONITOR (format v2) *)
(* IEC 61131-3 Annex F F.6.8 and F.6.9: analog signal monitor ANALOG_MONITOR, *)
(* its FBD body drawn in ladder: four LIMITS_ALARM blocks (F.6.7 in ST, using *)
(* HYSTERESIS F.6.6) through EN, and the >=1 of their QH outputs as a *)
(* parallel. The format has no TYPE/STRUCT yet, so the structure L : *)
(* ANALOG_LIMITS (F.6.8) is ten REAL inputs L_HS .. L_LS. *)

FUNCTION_BLOCK HYSTERESIS
  (* Boolean hysteresis on difference *)
  (* of REAL inputs, XIN1 - XIN2      *)
VAR_INPUT XIN1, XIN2, EPS : REAL; END_VAR
VAR_OUTPUT Q : BOOL := 0; END_VAR
IF Q THEN IF XIN1 < (XIN2 - EPS) THEN Q := 0; END_IF;
ELSIF XIN1 > (XIN2 + EPS) THEN Q := 1;
END_IF;
END_FUNCTION_BLOCK

FUNCTION_BLOCK LIMITS_ALARM
VAR_INPUT
  H : REAL;       (* High limit *)
  X : REAL;       (* Variable value *)
  L : REAL;       (* Lower limit *)
  EPS : REAL;     (* Hysteresis *)
END_VAR
VAR_OUTPUT
  QH : BOOL;      (* High flag *)
  Q : BOOL;       (* Alarm output *)
  QL : BOOL;      (* Low flag *)
END_VAR
VAR
  HIGH_ALARM : HYSTERESIS;
  LOW_ALARM : HYSTERESIS;
END_VAR
HIGH_ALARM(XIN1 := X, XIN2 := H - EPS / 2.0, EPS := EPS / 2.0);
LOW_ALARM(XIN1 := L + EPS / 2.0, XIN2 := X, EPS := EPS / 2.0);
QH := HIGH_ALARM.Q;
QL := LOW_ALARM.Q;
Q := QH OR QL;
END_FUNCTION_BLOCK

PROGRAM F06_09_ANALOG_MONITOR
VAR_INPUT
  X : REAL := 50.0;      (* Signal *)
  L_HS : REAL := 100.0;  (* L.HS: High end of signal range *)
  L_HM : REAL := 95.0;   (* L.HM: High end of measurement range *)
  L_HA : REAL := 90.0;   (* L.HA: High alarm threshold *)
  L_HW : REAL := 80.0;   (* L.HW: High warning threshold *)
  L_NV : REAL := 50.0;   (* L.NV: Nominal value *)
  L_EPS : REAL := 2.0;   (* L.EPS: Hysteresis *)
  L_LW : REAL := 20.0;   (* L.LW: Low warning threshold *)
  L_LA : REAL := 10.0;   (* L.LA: Low alarm threshold *)
  L_LM : REAL := 5.0;    (* L.LM: Low end of measurement range *)
  L_LS : REAL := 0.0;    (* L.LS: Low end of signal range *)
END_VAR
VAR_OUTPUT
  SE AT %QX0.0 : BOOL;    (* Signal error *)
  ME AT %QX0.1 : BOOL;    (* Measurement error *)
  ALRM AT %QX0.2 : BOOL;  (* Alarm *)
  WARN AT %QX0.3 : BOOL;  (* Warning *)
  QH AT %QX0.4 : BOOL;    (* 1 = signal high *)
END_VAR
VAR
  SIGNAL_QH : BOOL;   (* SIGNAL_ALARM.QH *)
  MEAS_QH : BOOL;     (* MEAS_ALARM.QH *)
  ALARM_QH : BOOL;    (* ALARM.QH *)
  WARNING_QH : BOOL;  (* WARNING.QH *)
  SIGNAL_ALARM : LIMITS_ALARM;
  MEAS_ALARM : LIMITS_ALARM;
  ALARM : LIMITS_ALARM;
  WARNING : LIMITS_ALARM;
END_VAR

(* Rung r1: SIGNAL_ALARM: SE *)
SIGNAL_ALARM(EN := TRUE, H := L_HS, X := X, L := L_LS, EPS := L_EPS);
SIGNAL_QH := SIGNAL_ALARM.QH;
SE := SIGNAL_ALARM.Q;

(* Rung r2: MEAS_ALARM: ME *)
MEAS_ALARM(EN := TRUE, H := L_HM, X := X, L := L_LM, EPS := L_EPS);
MEAS_QH := MEAS_ALARM.QH;
ME := MEAS_ALARM.Q;

(* Rung r3: ALARM: ALRM *)
ALARM(EN := TRUE, H := L_HA, X := X, L := L_LA, EPS := L_EPS);
ALARM_QH := ALARM.QH;
ALRM := ALARM.Q;

(* Rung r4: WARNING: WARN *)
WARNING(EN := TRUE, H := L_HW, X := X, L := L_LW, EPS := L_EPS);
WARNING_QH := WARNING.QH;
WARN := WARNING.Q;

(* Rung r5: QH = >=1 of the four QH *)
QH := SIGNAL_QH OR MEAS_QH OR ALARM_QH OR WARNING_QH;

END_PROGRAM
