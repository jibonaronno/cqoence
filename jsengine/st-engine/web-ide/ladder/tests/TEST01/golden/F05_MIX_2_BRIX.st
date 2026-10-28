(* Generated from ladder program F05_MIX_2_BRIX (format v2) *)
(* IEC 61131-3 Annex F F.5: function block MIX_2_BRIX (an SFC with ST *)
(* transitions) as a ladder program with one BOOL per step. Rungs: *)
(* transitions (from the step states at the start of the scan), then firing *)
(* (reset source steps, set target steps), then actions. The MIX step time *)
(* MIX.T >= t1 is a TON on the MIX step, in the transition rung. The textual *)
(* SFC's second "STEP DROP_1: MT(R)" is DROP_2, as in the graphical SFC. WC *)
(* is BCD (e.g. 16#0120 = 120). *)

PROGRAM F05_MIX_2_BRIX
VAR_INPUT
  ST AT %IX0.0 : BOOL;  (* Start command *)
  d AT %IX0.1 : BOOL;   (* Transit detector *)
  S0 AT %IX0.2 : BOOL;  (* Mixer up limit switch *)
  S1 AT %IX0.3 : BOOL;  (* Mixer down limit switch *)
  WC AT %IW2 : WORD;    (* Current scale reading in BCD *)
  z : INT := 10;        (* Tare (empty) weight *)
  WA : INT := 100;      (* Desired weight of A *)
  WB : INT := 50;       (* Desired weight of B *)
  t1 : TIME := T#5s;    (* Mixing time *)
END_VAR
VAR_OUTPUT
  DONE AT %QX0.0 : BOOL;  (* Cycle done (START active) *)
  VA AT %QX0.1 : BOOL;    (* Valve A *)
  VB AT %QX0.2 : BOOL;    (* Valve B *)
  VC AT %QX0.3 : BOOL;    (* Valve C *)
  MT AT %QX0.4 : BOOL;    (* Feed belt motor *)
  MR AT %QX0.5 : BOOL;    (* Mixer rotation motor *)
  MP0 AT %QX0.6 : BOOL;   (* Tipping motor up *)
  MP1 AT %QX0.7 : BOOL;   (* Tipping motor down *)
END_VAR
VAR
  W : INT;               (* BCD_TO_INT(WC) *)
  LIM_A : INT;           (* WA + z *)
  LIM_B : INT;           (* WA + WB + z *)
  START : BOOL := TRUE;  (* Step START: initial *)
  WEIGH_A : BOOL;        (* Step WEIGH_A *)
  WEIGH_B : BOOL;        (* Step WEIGH_B *)
  FILL : BOOL;           (* Step FILL *)
  BRICK1 : BOOL;         (* Step BRICK1 *)
  DROP_1 : BOOL;         (* Step DROP_1 *)
  BRICK2 : BOOL;         (* Step BRICK2 *)
  DROP_2 : BOOL;         (* Step DROP_2 *)
  MIX : BOOL;            (* Step MIX *)
  TIP : BOOL;            (* Step TIP *)
  RAISE : BOOL;          (* Step RAISE *)
  TR1 : BOOL;            (* Transition START -> WEIGH_A, BRICK1 *)
  TR2 : BOOL;            (* Transition WEIGH_A -> WEIGH_B *)
  TR3 : BOOL;            (* Transition WEIGH_B -> FILL *)
  TR4 : BOOL;            (* Transition BRICK1 -> DROP_1 *)
  TR5 : BOOL;            (* Transition DROP_1 -> BRICK2 *)
  TR6 : BOOL;            (* Transition BRICK2 -> DROP_2 *)
  TR7 : BOOL;            (* Transition FILL, DROP_2 -> MIX *)
  TR8 : BOOL;            (* Transition MIX -> TIP *)
  TR9 : BOOL;            (* Transition TIP -> RAISE *)
  TR10 : BOOL;           (* Transition RAISE -> START *)
  MIX_TMR : TON;         (* Step time of MIX (MIX.T >= t1) *)
  LD_P_1 : BOOL;         (* hidden: power of rung r12 *)
  LD_P_2 : BOOL;         (* hidden: power of rung r13 *)
  LD_P_3 : BOOL;         (* hidden: power of rung r14 *)
  LD_P_4 : BOOL;         (* hidden: power of rung r15 *)
  LD_P_5 : BOOL;         (* hidden: power of rung r16 *)
  LD_P_6 : BOOL;         (* hidden: power of rung r17 *)
  LD_P_7 : BOOL;         (* hidden: power of rung r18 *)
  LD_P_8 : BOOL;         (* hidden: power of rung r19 *)
  LD_P_9 : BOOL;         (* hidden: power of rung r20 *)
  LD_P_10 : BOOL;        (* hidden: power of rung r21 *)
  LD_P_11 : BOOL;        (* hidden: power of rung r30 *)
END_VAR

(* Rung r1: Scale reading and limits *)
W := BCD_TO_INT(WC);
LIM_A := ADD(WA, z);
LIM_B := ADD(WA, WB, z);

(* Rung r2: TR1: ST & S0 & BCD_TO_INT(WC) <= z *)
TR1 := START AND ST AND S0 AND (W <= z);

(* Rung r3: TR2: BCD_TO_INT(WC) >= WA + z *)
TR2 := WEIGH_A AND (W >= LIM_A);

(* Rung r4: TR3: BCD_TO_INT(WC) >= WA + WB + z *)
TR3 := WEIGH_B AND (W >= LIM_B);

(* Rung r5: TR4: d *)
TR4 := BRICK1 AND d;

(* Rung r6: TR5: NOT d *)
TR5 := DROP_1 AND NOT d;

(* Rung r7: TR6: d *)
TR6 := BRICK2 AND d;

(* Rung r8: TR7 (convergence): BCD_TO_INT(WC) <= z & NOT d *)
TR7 := FILL AND DROP_2 AND (W <= z) AND NOT d;

(* Rung r9: TR8: MIX.T >= t1 (TON on the MIX step) *)
MIX_TMR(IN := MIX, PT := t1);
TR8 := MIX_TMR.Q;

(* Rung r10: TR9: S1 *)
TR9 := TIP AND S1;

(* Rung r11: TR10: S0 *)
TR10 := RAISE AND S0;

(* Rung r12: Fire TR1: START -> WEIGH_A, BRICK1 *)
LD_P_1 := TR1;
IF LD_P_1 THEN START := FALSE; END_IF;
IF LD_P_1 THEN WEIGH_A := TRUE; END_IF;
IF LD_P_1 THEN BRICK1 := TRUE; END_IF;

(* Rung r13: Fire TR2: WEIGH_A -> WEIGH_B *)
LD_P_2 := TR2;
IF LD_P_2 THEN WEIGH_A := FALSE; END_IF;
IF LD_P_2 THEN WEIGH_B := TRUE; END_IF;

(* Rung r14: Fire TR3: WEIGH_B -> FILL *)
LD_P_3 := TR3;
IF LD_P_3 THEN WEIGH_B := FALSE; END_IF;
IF LD_P_3 THEN FILL := TRUE; END_IF;

(* Rung r15: Fire TR4: BRICK1 -> DROP_1 *)
LD_P_4 := TR4;
IF LD_P_4 THEN BRICK1 := FALSE; END_IF;
IF LD_P_4 THEN DROP_1 := TRUE; END_IF;

(* Rung r16: Fire TR5: DROP_1 -> BRICK2 *)
LD_P_5 := TR5;
IF LD_P_5 THEN DROP_1 := FALSE; END_IF;
IF LD_P_5 THEN BRICK2 := TRUE; END_IF;

(* Rung r17: Fire TR6: BRICK2 -> DROP_2 *)
LD_P_6 := TR6;
IF LD_P_6 THEN BRICK2 := FALSE; END_IF;
IF LD_P_6 THEN DROP_2 := TRUE; END_IF;

(* Rung r18: Fire TR7: FILL, DROP_2 -> MIX *)
LD_P_7 := TR7;
IF LD_P_7 THEN FILL := FALSE; END_IF;
IF LD_P_7 THEN DROP_2 := FALSE; END_IF;
IF LD_P_7 THEN MIX := TRUE; END_IF;

(* Rung r19: Fire TR8: MIX -> TIP *)
LD_P_8 := TR8;
IF LD_P_8 THEN MIX := FALSE; END_IF;
IF LD_P_8 THEN TIP := TRUE; END_IF;

(* Rung r20: Fire TR9: TIP -> RAISE *)
LD_P_9 := TR9;
IF LD_P_9 THEN TIP := FALSE; END_IF;
IF LD_P_9 THEN RAISE := TRUE; END_IF;

(* Rung r21: Fire TR10: RAISE -> START *)
LD_P_10 := TR10;
IF LD_P_10 THEN RAISE := FALSE; END_IF;
IF LD_P_10 THEN START := TRUE; END_IF;

(* Rung r22: START: DONE (N) *)
DONE := START;

(* Rung r23: WEIGH_A: VA (N) *)
VA := WEIGH_A;

(* Rung r24: WEIGH_B: VB (N) *)
VB := WEIGH_B;

(* Rung r25: FILL: VC (N) *)
VC := FILL;

(* Rung r26: BRICK1: MT (S) *)
IF BRICK1 THEN MT := TRUE; END_IF;

(* Rung r27: DROP_2: MT (R) *)
IF DROP_2 THEN MT := FALSE; END_IF;

(* Rung r28: MIX: MR (S) *)
IF MIX THEN MR := TRUE; END_IF;

(* Rung r29: TIP: MP1 (N) *)
MP1 := TIP;

(* Rung r30: RAISE: MR (R), MP0 (N) *)
LD_P_11 := RAISE;
IF LD_P_11 THEN MR := FALSE; END_IF;
MP0 := LD_P_11;

END_PROGRAM
