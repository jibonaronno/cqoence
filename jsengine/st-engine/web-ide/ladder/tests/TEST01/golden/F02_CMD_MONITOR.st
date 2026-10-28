(* Generated from ladder program F02_CMD_MONITOR (format v2) *)
(* IEC 61131-3 Annex F F.2: body of function block CMD_MONITOR in the LD *)
(* language, drawn as a program (the FB interface becomes the program's *)
(* inputs and outputs). The drawing's MAN_CMD_CHECK is the declared *)
(* MAN_CMD_CHK. *)

PROGRAM F02_CMD_MONITOR
VAR_INPUT
  AUTO_CMD AT %IX0.0 : BOOL;     (* Automated command *)
  AUTO_MODE AT %IX0.1 : BOOL;    (* AUTO_CMD enable *)
  MAN_CMD AT %IX0.2 : BOOL;      (* Manual command *)
  MAN_CMD_CHK AT %IX0.3 : BOOL;  (* Negated MAN_CMD to debounce *)
  FDBK AT %IX0.4 : BOOL;         (* Confirmation of CMD completion by operative unit *)
  ACK AT %IX0.5 : BOOL;          (* Acknowledge/cancel ALRM *)
  T_CMD_MAX : TIME := T#5s;      (* Max time from CMD to FDBK *)
END_VAR
VAR_OUTPUT
  CMD AT %QX0.0 : BOOL;   (* Command to operative unit *)
  ALRM AT %QX0.1 : BOOL;  (* T_CMD_MAX expired without FDBK *)
END_VAR
VAR
  CMD_TMR : TON;  (* CMD-to-FDBK timer *)
END_VAR

(* Rung r1: CMD: automatic command in AUTO mode, or checked manual command in manual mode *)
CMD := (AUTO_MODE AND AUTO_CMD) OR (NOT AUTO_MODE AND MAN_CMD AND NOT MAN_CMD_CHK);

(* Rung r2: ACK resets the alarm *)
IF ACK THEN ALRM := FALSE; END_IF;

(* Rung r3: No FDBK within T_CMD_MAX sets the alarm (after the reset rung, so set wins like ALRM_FF : SR) *)
CMD_TMR(IN := CMD, PT := T_CMD_MAX);
IF CMD_TMR.Q AND NOT FDBK THEN ALRM := TRUE; END_IF;

END_PROGRAM
