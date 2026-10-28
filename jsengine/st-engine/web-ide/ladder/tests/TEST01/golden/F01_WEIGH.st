(* Generated from ladder program F01_WEIGH (format v2) *)
(* IEC 61131-3 Annex F F.1: function WEIGH with its body in LD (BCD_TO_INT -> *)
(* SUB -> INT_TO_BCD chained by EN/ENO), called from a rung with EN = scale *)
(* ready. Same drawing as examples/weigh-ld-body. *)

(* IEC 61131-3 Annex F example function WEIGH, body in LD *)
FUNCTION WEIGH : WORD
VAR_INPUT
  weigh_command : BOOL;
  gross_weight : WORD;  (* BCD encoded *)
  tare_weight : INT;
END_VAR
VAR
  LD_ENO_1 : BOOL;  (* hidden: ENO of BCD_TO_INT in rung f1r1 *)
  LD_R_1 : INT;     (* hidden: result of BCD_TO_INT in rung f1r1 *)
  LD_ENO_2 : BOOL;  (* hidden: ENO of SUB in rung f1r1 *)
  LD_R_2 : INT;     (* hidden: result of SUB in rung f1r1 *)
  LD_ENO_3 : BOOL;  (* hidden: ENO of INT_TO_BCD in rung f1r1 *)
  LD_R_3 : WORD;    (* hidden: result of INT_TO_BCD in rung f1r1 *)
END_VAR

(* Rung f1r1: BCD to binary, minus tare, back to BCD *)
LD_R_1 := BCD_TO_INT(EN := weigh_command, IN := gross_weight, ENO => LD_ENO_1);
LD_R_2 := SUB(EN := LD_ENO_1, IN1 := LD_R_1, IN2 := tare_weight, ENO => LD_ENO_2);
LD_R_3 := INT_TO_BCD(EN := LD_ENO_2, IN := LD_R_2, ENO => LD_ENO_3);
IF LD_ENO_3 THEN WEIGH := LD_R_3; END_IF;
ENO := LD_ENO_3;

END_FUNCTION

PROGRAM F01_WEIGH
VAR_INPUT
  weigh_cmd AT %IX0.0 : BOOL;    (* weigh push button *)
  scale_ready AT %IX0.1 : BOOL;  (* scale in proper condition *)
  gross AT %IW2 : WORD;          (* gross weight from the scale, BCD *)
END_VAR
VAR_OUTPUT
  net_weight : WORD;             (* net weight for the display, BCD *)
  weigh_ok AT %QX0.0 : BOOL;     (* WEIGH.ENO *)
  weigh_fault AT %QX0.1 : BOOL;  (* command given but no good weight *)
END_VAR
VAR
  tare : INT := 20;  (* stored tare weight *)
  LD_ENO_1 : BOOL;   (* hidden: ENO of WEIGH in rung r1 *)
  LD_R_1 : WORD;     (* hidden: result of WEIGH in rung r1 *)
END_VAR

(* Rung r1: Weigh when the scale is ready (EN), result valid when ENO *)
LD_R_1 := WEIGH(EN := scale_ready, weigh_command := weigh_cmd, gross_weight := gross, tare_weight := tare, ENO => LD_ENO_1);
IF LD_ENO_1 THEN net_weight := LD_R_1; END_IF;
weigh_ok := LD_ENO_1;

(* Rung r2: Fault: command given but WEIGH did not succeed *)
weigh_fault := weigh_cmd AND NOT weigh_ok;

END_PROGRAM
