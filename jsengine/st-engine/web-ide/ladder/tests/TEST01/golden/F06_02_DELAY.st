(* Generated from ladder program F06_02_DELAY (format v2) *)
(* IEC 61131-3 Annex F F.6.2: N-sample delay DELAY (body in ST with an ARRAY, *)
(* as in the standard) placed on a rung. *)

FUNCTION_BLOCK DELAY   (* N-sample delay *)
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;
  N : INT;        (* 0 <= N < 128 or manufacturer-specified maximum value *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Delayed output *)
VAR X : ARRAY [0..127] OF REAL;   (* N-Element queue with FIFO discipline *)
    I, IXIN, IXOUT : INT := 0;
END_VAR
IF RUN THEN IXIN := MOD(IXIN + 1, 128); X[IXIN] := XIN;
            IXOUT := MOD(IXOUT + 1, 128); XOUT := X[IXOUT];
ELSE XOUT := XIN; IXIN := N; IXOUT := 0;
     FOR I := 0 TO N DO X[I] := XIN; END_FOR;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_02_DELAY
VAR_INPUT
  RUN AT %IX0.0 : BOOL;  (* 1 = run, 0 = reset *)
  XIN : REAL := 1.0;     (* Input variable *)
  N : INT := 5;          (* Delay in samples, 0 <= N < 128 *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;               (* Delayed output *)
  RUNNING AT %QX0.0 : BOOL;  (* DELAY.ENO *)
END_VAR
VAR
  DLY : DELAY;
END_VAR

(* Rung r1: N-sample delay *)
DLY(RUN := RUN, XIN := XIN, N := N);
XOUT := DLY.XOUT;
RUNNING := DLY.ENO;

END_PROGRAM
