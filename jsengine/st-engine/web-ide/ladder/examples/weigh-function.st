(* Generated from weigh-function.ld.json (ladder format v2) *)
(* IEC 61131-3 Annex F: function WEIGH in ST, called from ladder with EN = *)
(* scale ready *)

FUNCTION WEIGH : WORD          (* BCD encoded *)
  VAR_INPUT                    (* "EN" input is used to indicate "scale ready" *)
    weigh_command : BOOL;
    gross_weight : WORD;       (* BCD encoded *)
    tare_weight : INT;
  END_VAR
  VAR
    gross : INT;
    bcd_ok : BOOL;
  END_VAR
  IF NOT weigh_command THEN
    ENO := FALSE;              (* No weighing, 0 to "ENO" *)
    RETURN;
  END_IF;
  gross := BCD_TO_INT(IN := gross_weight, ENO => bcd_ok);
  IF NOT bcd_ok THEN
    ENO := FALSE;              (* gross_weight is not valid BCD *)
    RETURN;
  END_IF;
  WEIGH := INT_TO_BCD(IN := gross - tare_weight, ENO => ENO);   (* FALSE if net < 0 *)
END_FUNCTION                   (* Implicit "ENO" *)

PROGRAM WeighStation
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
