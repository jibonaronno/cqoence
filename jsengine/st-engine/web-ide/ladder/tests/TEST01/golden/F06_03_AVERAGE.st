(* Generated from ladder program F06_03_AVERAGE (format v2) *)
(* IEC 61131-3 Annex F F.6.3: running average AVERAGE over N samples, using *)
(* DELAY (F.6.2); bodies in ST as in the standard. Annex F declares the first *)
(* input as EN but uses RUN in the body and the graphical declaration, so it *)
(* is declared RUN here. *)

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
VAR SUM : REAL := 0.0;            (* Running sum *)
    FIFO : DELAY;                 (* N-Element FIFO *)
END_VAR
SUM := SUM - FIFO.XOUT;
FIFO(RUN := RUN, XIN := XIN, N := N);
SUM := SUM + FIFO.XOUT;
IF RUN THEN XOUT := SUM / N;
ELSE SUM := N * XIN; XOUT := XIN;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_03_AVERAGE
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
