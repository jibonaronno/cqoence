(* Generated from ladder program F06_06_HYSTERESIS (format v2) *)
(* IEC 61131-3 Annex F F.6.6: Boolean hysteresis HYSTERESIS on XIN1 - XIN2 *)
(* (body in ST). It has no BOOL input, so it sits on the rung through EN; its *)
(* Q drives the coil. *)

FUNCTION_BLOCK HYSTERESIS
  (* Boolean hysteresis on difference *)
  (* of REAL inputs, XIN1 - XIN2      *)
VAR_INPUT XIN1, XIN2, EPS : REAL; END_VAR
VAR_OUTPUT Q : BOOL := 0; END_VAR
IF Q THEN IF XIN1 < (XIN2 - EPS) THEN Q := 0; END_IF;
ELSIF XIN1 > (XIN2 + EPS) THEN Q := 1;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_06_HYSTERESIS
VAR_INPUT
  XIN1 : REAL := 0.0;
  XIN2 : REAL := 50.0;
  EPS : REAL := 5.0;
END_VAR
VAR_OUTPUT
  Q AT %QX0.0 : BOOL;  (* TRUE above XIN2 + EPS until below XIN2 - EPS *)
END_VAR
VAR
  HYST : HYSTERESIS;
END_VAR

(* Rung r1: Hysteresis *)
HYST(EN := TRUE, XIN1 := XIN1, XIN2 := XIN2, EPS := EPS);
Q := HYST.Q;

END_PROGRAM
