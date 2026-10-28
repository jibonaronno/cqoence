(* Generated from ladder program F06_03_AVERAGE_CORRECTED (format v2) *)
(* IEC 61131-3 Annex F F.6.3 corrected: as printed (1996 and Ed.2), AVERAGE *)
(* runs SUM := SUM - FIFO.XOUT; FIFO(...); SUM := SUM + FIFO.XOUT, so XIN *)
(* never enters SUM and a step from 10 to 20 settles at 12.5 (see *)
(* F06_03_AVERAGE). Here SUM is the sum of the last N samples: after the FIFO *)
(* call, SUM := SUM + XIN - FIFO.XOUT (the sample leaving the window), so the *)
(* average reaches the new value after N samples. DELAY (F.6.2) unchanged. *)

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

FUNCTION_BLOCK AVERAGE
VAR_INPUT
  RUN : BOOL;     (* 1 = run, 0 = reset *)
  XIN : REAL;     (* Input variable *)
  N : INT;        (* 0 <= N < 128 or manufacturer-specified maximum value *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR   (* Averaged output *)
VAR SUM : REAL := 0.0;            (* Sum of the last N samples *)
    FIFO : DELAY;                 (* N-Element FIFO *)
END_VAR
FIFO(RUN := RUN, XIN := XIN, N := N);
IF RUN THEN SUM := SUM + XIN - FIFO.XOUT;   (* newest sample in, sample N scans old out *)
            XOUT := SUM / N;
ELSE SUM := N * XIN; XOUT := XIN;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_03_AVERAGE_CORRECTED
VAR_INPUT
  RUN AT %IX0.0 : BOOL;  (* 1 = run, 0 = reset *)
  XIN : REAL := 10.0;    (* Input variable *)
  N : INT := 4;          (* Samples, 0 <= N < 128 *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;               (* Averaged output *)
  RUNNING AT %QX0.0 : BOOL;  (* AVERAGE.ENO *)
END_VAR
VAR
  AVG : AVERAGE;
END_VAR

(* Rung r1: Running average *)
AVG(RUN := RUN, XIN := XIN, N := N);
XOUT := AVG.XOUT;
RUNNING := AVG.ENO;

END_PROGRAM
