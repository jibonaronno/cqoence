(* Generated from ladder program F03_FWD_REV_MON (format v2) *)
(* IEC 61131-3 Annex F F.3: body of function block FWD_REV_MON in the LD *)
(* language, drawn as a program. CMD_MONITOR (F.2) is a FUNCTION_BLOCK in ST. *)
(* As in the IEC drawing, the rungs use contacts on the FB outputs *)
(* FWD_MON.CMD and REV_MON.CMD. *)

FUNCTION_BLOCK CMD_MONITOR
VAR_INPUT
  AUTO_CMD : BOOL;     (* Automated command *)
  AUTO_MODE : BOOL;    (* AUTO_CMD enable *)
  MAN_CMD : BOOL;      (* Manual command *)
  MAN_CMD_CHK : BOOL;  (* Negated MAN_CMD to debounce *)
  T_CMD_MAX : TIME;    (* Max time from CMD to FDBK *)
  FDBK : BOOL;         (* Confirmation of CMD completion by operative unit *)
  ACK : BOOL;          (* Acknowledge/cancel ALRM *)
END_VAR
VAR_OUTPUT
  CMD : BOOL;          (* Command to operative unit *)
  ALRM : BOOL;         (* T_CMD_MAX expired without FDBK *)
END_VAR
VAR
  CMD_TMR : TON;       (* CMD-to-FDBK timer *)
  ALRM_FF : SR;        (* Over-riding S input: command must be cancelled before ACK can cancel alarm *)
END_VAR
CMD := AUTO_CMD & AUTO_MODE
       OR MAN_CMD & NOT MAN_CMD_CHK & NOT AUTO_MODE;
CMD_TMR(IN := CMD, PT := T_CMD_MAX);
ALRM_FF(S1 := CMD_TMR.Q & NOT FDBK, R := ACK);
ALRM := ALRM_FF.Q1;
END_FUNCTION_BLOCK

PROGRAM F03_FWD_REV_MON
VAR_INPUT
  AUTO AT %IX0.0 : BOOL;         (* Enable automated commands *)
  ACK AT %IX0.1 : BOOL;          (* Acknowledge/cancel all alarms *)
  AUTO_FWD AT %IX0.2 : BOOL;     (* Automated forward command *)
  MAN_FWD AT %IX0.3 : BOOL;      (* Manual forward command *)
  MAN_FWD_CHK AT %IX0.4 : BOOL;  (* Negated MAN_FWD for debouncing *)
  FWD_FDBK AT %IX0.5 : BOOL;     (* Confirmation of FWD_CMD completion *)
  AUTO_REV AT %IX1.2 : BOOL;     (* Automated reverse command *)
  MAN_REV AT %IX1.3 : BOOL;      (* Manual reverse command *)
  MAN_REV_CHK AT %IX1.4 : BOOL;  (* Negated MAN_REV for debouncing *)
  REV_FDBK AT %IX1.5 : BOOL;     (* Confirmation of REV_CMD completion *)
  T_FWD_MAX : TIME := T#5s;      (* Maximum time from FWD_CMD to FWD_FDBK *)
  T_REV_MAX : TIME := T#5s;      (* Maximum time from REV_CMD to REV_FDBK *)
END_VAR
VAR_OUTPUT
  KLAXON AT %QX0.0 : BOOL;        (* Any alarm active *)
  FWD_REV_ALRM AT %QX0.1 : BOOL;  (* Forward/reverse command conflict *)
  FWD_CMD AT %QX0.2 : BOOL;       (* Forward command to operative unit *)
  FWD_ALRM AT %QX0.3 : BOOL;      (* T_FWD_MAX expired without FWD_FDBK *)
  REV_CMD AT %QX0.4 : BOOL;       (* Reverse command to operative unit *)
  REV_ALRM AT %QX0.5 : BOOL;      (* T_REV_MAX expired without REV_FDBK *)
END_VAR
VAR
  FWD_MON : CMD_MONITOR;  (* Forward command monitor *)
  REV_MON : CMD_MONITOR;  (* Reverse command monitor *)
END_VAR

(* Rung r1: FWD_MON: command monitor (inputs wired to the FB pins, ALRM to the alarm coil) *)
FWD_MON(AUTO_CMD := AUTO_FWD, AUTO_MODE := AUTO, MAN_CMD := MAN_FWD, MAN_CMD_CHK := MAN_FWD_CHK, FDBK := FWD_FDBK, ACK := ACK, T_CMD_MAX := T_FWD_MAX);
FWD_ALRM := FWD_MON.ALRM;

(* Rung r2: REV_MON: command monitor (inputs wired to the FB pins, ALRM to the alarm coil) *)
REV_MON(AUTO_CMD := AUTO_REV, AUTO_MODE := AUTO, MAN_CMD := MAN_REV, MAN_CMD_CHK := MAN_REV_CHK, FDBK := REV_FDBK, ACK := ACK, T_CMD_MAX := T_REV_MAX);
REV_ALRM := REV_MON.ALRM;

(* Rung r3: ACK resets the contention alarm *)
IF ACK THEN FWD_REV_ALRM := FALSE; END_IF;

(* Rung r4: Both commands at once: contention alarm *)
IF FWD_MON.CMD AND REV_MON.CMD THEN FWD_REV_ALRM := TRUE; END_IF;

(* Rung r5: Forward command unless contention *)
FWD_CMD := FWD_MON.CMD AND NOT FWD_REV_ALRM;

(* Rung r6: Reverse command unless contention *)
REV_CMD := REV_MON.CMD AND NOT FWD_REV_ALRM;

(* Rung r7: KLAXON: any alarm *)
KLAXON := FWD_REV_ALRM OR FWD_ALRM OR REV_ALRM;

END_PROGRAM
