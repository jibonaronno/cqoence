(* Generated from ladder program F08_AGV (format v2) *)
(* IEC 61131-3 Annex F F.8: program AGV (automatic guided vehicle). The two *)
(* SFCs of figure F.12 (main sequence and single-cycle sequence) become one *)
(* BOOL per step: transition rungs, firing rungs, then actions. Divergences *)
(* take the left branch first. Addresses from figure F.11 (%IX1 -> %IX0.1, *)
(* %QX1 -> %QX0.1). The vehicle starts on the left, so LEFT_LS should be TRUE *)
(* at the start. *)

PROGRAM F08_AGV
VAR_INPUT
  SINGLE_PB AT %IX0.1 : BOOL;  (* 1 cycle *)
  DOUBLE_PB AT %IX0.2 : BOOL;  (* 2 cycles *)
  LEFT_LS AT %IX0.3 : BOOL;    (* Left limit switch (normal position) *)
  RIGHT_LS AT %IX0.4 : BOOL;   (* Right limit switch *)
END_VAR
VAR_OUTPUT
  FWD_MOTOR AT %QX0.1 : BOOL;
  REV_MOTOR AT %QX0.2 : BOOL;
END_VAR
VAR
  START : BOOL := TRUE;  (* Step START: initial, main sequence *)
  SINGLE : BOOL;         (* Step SINGLE *)
  DOUBLE_1 : BOOL;       (* Step DOUBLE_1 *)
  DOUBLE_WAIT : BOOL;    (* Step DOUBLE_WAIT *)
  DOUBLE_2 : BOOL;       (* Step DOUBLE_2 *)
  NON_REPEAT : BOOL;     (* Step NON_REPEAT *)
  READY : BOOL := TRUE;  (* Step READY: initial, single-cycle sequence *)
  FORWARD : BOOL;        (* Step FORWARD *)
  REVERSE : BOOL;        (* Step REVERSE *)
  DONE : BOOL;           (* Step DONE *)
  CYCLE : BOOL;          (* Perform one cycle (N action of SINGLE, DOUBLE_1, DOUBLE_2) *)
  A1 : BOOL;             (* Transition START -> SINGLE *)
  A2 : BOOL;             (* Transition START -> DOUBLE_1 *)
  A3 : BOOL;             (* Transition SINGLE -> NON_REPEAT *)
  A4 : BOOL;             (* Transition SINGLE -> DOUBLE_WAIT *)
  A5 : BOOL;             (* Transition DOUBLE_1 -> DOUBLE_WAIT *)
  A6 : BOOL;             (* Transition DOUBLE_WAIT -> DOUBLE_2 *)
  A7 : BOOL;             (* Transition DOUBLE_2 -> NON_REPEAT *)
  A8 : BOOL;             (* Transition NON_REPEAT -> START *)
  B1 : BOOL;             (* Transition READY -> FORWARD *)
  B2 : BOOL;             (* Transition FORWARD -> REVERSE *)
  B3 : BOOL;             (* Transition REVERSE -> DONE *)
  B4 : BOOL;             (* Transition DONE -> READY *)
  LD_P_1 : BOOL;         (* hidden: power of rung r13 *)
  LD_P_2 : BOOL;         (* hidden: power of rung r14 *)
  LD_P_3 : BOOL;         (* hidden: power of rung r15 *)
  LD_P_4 : BOOL;         (* hidden: power of rung r16 *)
  LD_P_5 : BOOL;         (* hidden: power of rung r17 *)
  LD_P_6 : BOOL;         (* hidden: power of rung r18 *)
  LD_P_7 : BOOL;         (* hidden: power of rung r19 *)
  LD_P_8 : BOOL;         (* hidden: power of rung r20 *)
  LD_P_9 : BOOL;         (* hidden: power of rung r21 *)
  LD_P_10 : BOOL;        (* hidden: power of rung r22 *)
  LD_P_11 : BOOL;        (* hidden: power of rung r23 *)
  LD_P_12 : BOOL;        (* hidden: power of rung r24 *)
END_VAR

(* Rung r1: A1: READY.X & SINGLE_PB (left branch) *)
A1 := START AND READY AND SINGLE_PB;

(* Rung r2: A2: READY.X & DOUBLE_PB *)
A2 := START AND NOT A1 AND READY AND DOUBLE_PB;

(* Rung r3: A3: DONE.X & NOT DOUBLE_PB (left branch) *)
A3 := SINGLE AND DONE AND NOT DOUBLE_PB;

(* Rung r4: A4: DONE.X & DOUBLE_PB *)
A4 := SINGLE AND NOT A3 AND DONE AND DOUBLE_PB;

(* Rung r5: A5: DONE.X *)
A5 := DOUBLE_1 AND DONE;

(* Rung r6: A6: READY.X *)
A6 := DOUBLE_WAIT AND READY;

(* Rung r7: A7: DONE.X *)
A7 := DOUBLE_2 AND DONE;

(* Rung r8: A8: NOT (SINGLE_PB OR DOUBLE_PB) *)
A8 := NON_REPEAT AND NOT SINGLE_PB AND NOT DOUBLE_PB;

(* Rung r9: B1: CYCLE *)
B1 := READY AND CYCLE;

(* Rung r10: B2: RIGHT_LS *)
B2 := FORWARD AND RIGHT_LS;

(* Rung r11: B3: LEFT_LS *)
B3 := REVERSE AND LEFT_LS;

(* Rung r12: B4: NOT CYCLE *)
B4 := DONE AND NOT CYCLE;

(* Rung r13: Fire A1: START -> SINGLE *)
LD_P_1 := A1;
IF LD_P_1 THEN START := FALSE; END_IF;
IF LD_P_1 THEN SINGLE := TRUE; END_IF;

(* Rung r14: Fire A2: START -> DOUBLE_1 *)
LD_P_2 := A2;
IF LD_P_2 THEN START := FALSE; END_IF;
IF LD_P_2 THEN DOUBLE_1 := TRUE; END_IF;

(* Rung r15: Fire A3: SINGLE -> NON_REPEAT *)
LD_P_3 := A3;
IF LD_P_3 THEN SINGLE := FALSE; END_IF;
IF LD_P_3 THEN NON_REPEAT := TRUE; END_IF;

(* Rung r16: Fire A4: SINGLE -> DOUBLE_WAIT *)
LD_P_4 := A4;
IF LD_P_4 THEN SINGLE := FALSE; END_IF;
IF LD_P_4 THEN DOUBLE_WAIT := TRUE; END_IF;

(* Rung r17: Fire A5: DOUBLE_1 -> DOUBLE_WAIT *)
LD_P_5 := A5;
IF LD_P_5 THEN DOUBLE_1 := FALSE; END_IF;
IF LD_P_5 THEN DOUBLE_WAIT := TRUE; END_IF;

(* Rung r18: Fire A6: DOUBLE_WAIT -> DOUBLE_2 *)
LD_P_6 := A6;
IF LD_P_6 THEN DOUBLE_WAIT := FALSE; END_IF;
IF LD_P_6 THEN DOUBLE_2 := TRUE; END_IF;

(* Rung r19: Fire A7: DOUBLE_2 -> NON_REPEAT *)
LD_P_7 := A7;
IF LD_P_7 THEN DOUBLE_2 := FALSE; END_IF;
IF LD_P_7 THEN NON_REPEAT := TRUE; END_IF;

(* Rung r20: Fire A8: NON_REPEAT -> START *)
LD_P_8 := A8;
IF LD_P_8 THEN NON_REPEAT := FALSE; END_IF;
IF LD_P_8 THEN START := TRUE; END_IF;

(* Rung r21: Fire B1: READY -> FORWARD *)
LD_P_9 := B1;
IF LD_P_9 THEN READY := FALSE; END_IF;
IF LD_P_9 THEN FORWARD := TRUE; END_IF;

(* Rung r22: Fire B2: FORWARD -> REVERSE *)
LD_P_10 := B2;
IF LD_P_10 THEN FORWARD := FALSE; END_IF;
IF LD_P_10 THEN REVERSE := TRUE; END_IF;

(* Rung r23: Fire B3: REVERSE -> DONE *)
LD_P_11 := B3;
IF LD_P_11 THEN REVERSE := FALSE; END_IF;
IF LD_P_11 THEN DONE := TRUE; END_IF;

(* Rung r24: Fire B4: DONE -> READY *)
LD_P_12 := B4;
IF LD_P_12 THEN DONE := FALSE; END_IF;
IF LD_P_12 THEN READY := TRUE; END_IF;

(* Rung r25: CYCLE (N) in SINGLE, DOUBLE_1, DOUBLE_2 *)
CYCLE := SINGLE OR DOUBLE_1 OR DOUBLE_2;

(* Rung r26: FORWARD: FWD_MOTOR (N) *)
FWD_MOTOR := FORWARD;

(* Rung r27: REVERSE: REV_MOTOR (N) *)
REV_MOTOR := REVERSE;

END_PROGRAM
