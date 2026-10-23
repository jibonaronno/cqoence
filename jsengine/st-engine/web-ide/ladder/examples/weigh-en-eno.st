(* Generated from weigh-en-eno.ld.json (ladder format v2) *)
(* IEC 61131-3 Annex F WEIGH as a function box chain, and a TON frozen by EN *)

PROGRAM Scale
VAR_INPUT
  weigh_command AT %IX0.0 : BOOL;
  scale_ready AT %IX0.1 : BOOL;
  gross_weight : WORD := 16#0250;  (* BCD *)
END_VAR
VAR_OUTPUT
  net_weight : WORD;  (* BCD *)
  weigh_ok AT %QX0.0 : BOOL;
END_VAR
VAR
  tare_weight : INT := 20;
  gross_int : INT;
  net_int : INT;
  settled : BOOL;
  timer_ok : BOOL;
  T1 : TON;
  LD_ENO_1 : BOOL;  (* hidden: ENO of BCD_TO_INT in rung r1 *)
  LD_R_1 : INT;     (* hidden: result of BCD_TO_INT in rung r1 *)
  LD_ENO_2 : BOOL;  (* hidden: ENO of SUB in rung r1 *)
  LD_R_2 : INT;     (* hidden: result of SUB in rung r1 *)
  LD_ENO_3 : BOOL;  (* hidden: ENO of INT_TO_BCD in rung r1 *)
  LD_R_3 : WORD;    (* hidden: result of INT_TO_BCD in rung r1 *)
END_VAR

(* Rung r1: WEIGH: BCD gross minus tare, back to BCD *)
LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);
IF LD_ENO_1 THEN gross_int := LD_R_1; END_IF;
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := gross_int, IN2 := tare_weight, ENO => LD_ENO_2);
IF LD_ENO_2 THEN net_int := LD_R_2; END_IF;
LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := net_int, ENO => LD_ENO_3);
IF LD_ENO_3 THEN net_weight := LD_R_3; END_IF;
weigh_ok := LD_ENO_3;

(* Rung r2: Settling timer, frozen while the scale is not ready *)
T1(EN := scale_ready, IN := weigh_command, PT := T#2s);
settled := T1.Q;
timer_ok := T1.ENO;

END_PROGRAM
