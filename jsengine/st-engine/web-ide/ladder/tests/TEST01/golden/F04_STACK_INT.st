(* Generated from ladder program F04_STACK_INT (format v2) *)
(* IEC 61131-3 Annex F F.4: body of function block STACK_INT in the LD *)
(* language, drawn as a program. The IEC drawing dispatches with jumps *)
(* (>>RESET, >>POP_STK, >>PUSH_STK, <RETURN>); the format has no jumps, so *)
(* rungs 1-3 compute one dispatch flag per label (first match wins, as with *)
(* the jumps) and each label's rungs start with its flag. PUSH and POP are *)
(* R_EDGE inputs, so they are P contacts. The SEL box of POP_STK (IN0 = *)
(* STK[PTR]) is two moves, so STK[-1] is never read. STK is an ARRAY *)
(* variable, as in the declaration. *)

PROGRAM F04_STACK_INT
VAR_INPUT
  PUSH AT %IX0.0 : BOOL;  (* Push IN (rising edge) *)
  POP AT %IX0.1 : BOOL;   (* Pop (rising edge) *)
  R1 AT %IX0.2 : BOOL;    (* Over-riding reset *)
  IN : INT := 7;          (* Input to be pushed *)
  N : INT := 4;           (* Maximum depth after reset *)
END_VAR
VAR_OUTPUT
  EMPTY AT %QX0.0 : BOOL := TRUE;  (* Stack empty *)
  OFLO AT %QX0.1 : BOOL;           (* Stack overflow *)
  OUT : INT := 0;                  (* Top of stack data *)
END_VAR
VAR
  STK : ARRAY[0..127] OF INT;  (* Internal stack *)
  NI : INT := 128;             (* Storage for N upon reset *)
  PTR : INT := -1;             (* Stack pointer *)
  DO_RESET : BOOL;             (* Jump to RESET *)
  DO_POP : BOOL;               (* Jump to POP_STK *)
  DO_PUSH : BOOL;              (* Jump to PUSH_STK *)
  LD_RT_1 : R_TRIG;            (* hidden: P contact on POP *)
  LD_RT_2 : R_TRIG;            (* hidden: P contact on PUSH *)
  LD_ENO_1 : BOOL;             (* hidden: ENO of MOVE in rung r4 *)
  LD_R_1 : DINT;               (* hidden: result of MOVE in rung r4 *)
  LD_ENO_2 : BOOL;             (* hidden: ENO of MOVE in rung r4 *)
  LD_R_2 : DINT;               (* hidden: result of MOVE in rung r4 *)
  LD_ENO_3 : BOOL;             (* hidden: ENO of LIMIT in rung r4 *)
  LD_R_3 : INT;                (* hidden: result of LIMIT in rung r4 *)
  LD_P_1 : BOOL;               (* hidden: power of rung r4 *)
  LD_ENO_4 : BOOL;             (* hidden: ENO of SUB in rung r5 *)
  LD_R_4 : INT;                (* hidden: result of SUB in rung r5 *)
  LD_ENO_5 : BOOL;             (* hidden: ENO of LT in rung r5 *)
  LD_R_5 : BOOL;               (* hidden: result of LT in rung r5 *)
  LD_ENO_6 : BOOL;             (* hidden: ENO of ADD in rung r8 *)
  LD_R_6 : INT;                (* hidden: result of ADD in rung r8 *)
  LD_ENO_7 : BOOL;             (* hidden: ENO of EQ in rung r8 *)
  LD_R_7 : BOOL;               (* hidden: result of EQ in rung r8 *)
  LD_P_2 : BOOL;               (* hidden: power of rung r9 *)
END_VAR

(* Rung r1: >>RESET *)
DO_RESET := R1;

(* Rung r2: >>POP_STK *)
LD_RT_1(CLK := POP);
DO_POP := NOT R1 AND LD_RT_1.Q AND NOT EMPTY;

(* Rung r3: >>PUSH_STK (only when no earlier jump was taken) *)
LD_RT_2(CLK := PUSH);
DO_PUSH := NOT R1 AND NOT DO_POP AND LD_RT_2.Q AND NOT OFLO;

(* Rung r4: RESET: OUT := 0, PTR := -1, NI := LIMIT(1, N, 128), OFLO := 0, EMPTY := 1 *)
LD_R_1 := MOVE(EN := DO_RESET, IN := 0, ENO => LD_ENO_1);
IF LD_ENO_1 THEN OUT := LD_R_1; END_IF;
LD_R_2 := MOVE(EN := LD_ENO_1, IN := -1, ENO => LD_ENO_2);
IF LD_ENO_2 THEN PTR := LD_R_2; END_IF;
LD_R_3 := LIMIT(EN := LD_ENO_2, MN := 1, IN := N, MX := 128, ENO => LD_ENO_3);
IF LD_ENO_3 THEN NI := LD_R_3; END_IF;
LD_P_1 := LD_ENO_3;
IF LD_P_1 THEN OFLO := FALSE; END_IF;
IF LD_P_1 THEN EMPTY := TRUE; END_IF;

(* Rung r5: POP_STK: PTR := PTR - 1; EMPTY := PTR < 0 *)
LD_R_4 := SUB(EN := DO_POP, IN1 := PTR, IN2 := 1, ENO => LD_ENO_4);
IF LD_ENO_4 THEN PTR := LD_R_4; END_IF;
LD_R_5 := LT(EN := LD_ENO_4, IN1 := PTR, IN2 := 0, ENO => LD_ENO_5);
IF LD_ENO_5 THEN EMPTY := LD_R_5; END_IF;
IF LD_ENO_5 THEN OFLO := FALSE; END_IF;

(* Rung r6: POP_STK: OUT := 0 when empty *)
IF DO_POP AND EMPTY THEN OUT := 0; END_IF;

(* Rung r7: POP_STK: OUT := STK[PTR] otherwise *)
IF DO_POP AND NOT EMPTY THEN OUT := STK[PTR]; END_IF;

(* Rung r8: PUSH_STK: PTR := PTR + 1; OFLO := PTR = NI *)
LD_R_6 := ADD(EN := DO_PUSH, IN1 := PTR, IN2 := 1, ENO => LD_ENO_6);
IF LD_ENO_6 THEN PTR := LD_R_6; END_IF;
LD_R_7 := EQ(EN := LD_ENO_6, IN1 := PTR, IN2 := NI, ENO => LD_ENO_7);
IF LD_ENO_7 THEN OFLO := LD_R_7; END_IF;
IF LD_ENO_7 THEN EMPTY := FALSE; END_IF;

(* Rung r9: PUSH_STK: STK[PTR] := IN; OUT := IN *)
LD_P_2 := DO_PUSH AND NOT OFLO;
IF LD_P_2 THEN STK[PTR] := IN; END_IF;
IF LD_P_2 THEN OUT := IN; END_IF;

(* Rung r10: PUSH_STK: OUT := 0 on overflow *)
IF DO_PUSH AND OFLO THEN OUT := 0; END_IF;

END_PROGRAM
