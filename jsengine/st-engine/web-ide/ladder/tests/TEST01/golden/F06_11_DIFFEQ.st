(* Generated from ladder program F06_11_DIFFEQ (format v2) *)
(* IEC 61131-3 Annex F F.6.11: general difference equation DIFFEQ, body in ST *)
(* as in Ed.2 (fixed arrays A : ARRAY[1..127] OF REAL, B : ARRAY[0..127] OF *)
(* REAL; the 1996 annex had open arrays). The program's coefficient arrays *)
(* A_COEF and B_COEF are wired to the block's A and B pins. With A[1] = 0.5, *)
(* B[0] = 0.5, M = 1, N = 0, as written the body gives XOUT(k) = 0.5 * XIN(k) *)
(* + 0.5 * XOUT(k-2): A[I] multiplies XO[I] before the history shifts. *)

FUNCTION_BLOCK DIFFEQ
VAR_INPUT
  RUN : BOOL;                    (* 1 = run, 0 = reset *)
  XIN : REAL;
  A : ARRAY[1..127] OF REAL;     (* Input coefficients *)
  M : INT;                       (* Length of input history *)
  B : ARRAY[0..127] OF REAL;     (* Output coefficients *)
  N : INT;                       (* Length of output history *)
END_VAR
VAR_OUTPUT XOUT : REAL := 0.0; END_VAR
VAR (* NOTE : Manufacturer may specify other array sizes *)
  XI : ARRAY [0..127] OF REAL;   (* Input history *)
  XO : ARRAY [0..127] OF REAL;   (* Output history *)
  I : INT;
END_VAR
XO[0] := XOUT; XI[0] := XIN;
XOUT := B[0] * XIN;
IF RUN THEN
  FOR I := M TO 1 BY -1 DO
    XOUT := XOUT + A[I] * XO[I]; XO[I] := XO[I-1];
  END_FOR;
  FOR I := N TO 1 BY -1 DO
    XOUT := XOUT + B[I] * XI[I]; XI[I] := XI[I-1];
  END_FOR;
ELSE
  FOR I := 1 TO M DO XO[I] := 0.0; END_FOR;
  FOR I := 1 TO N DO XI[I] := 0.0; END_FOR;
END_IF;
END_FUNCTION_BLOCK

PROGRAM F06_11_DIFFEQ
VAR_INPUT
  RUN AT %IX0.0 : BOOL;  (* 1 = run, 0 = reset *)
  XIN : REAL := 0.0;
  M : INT := 1;          (* Length of input history *)
  N : INT := 0;          (* Length of output history *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;
  RUNNING AT %QX0.0 : BOOL;  (* DIFFEQ.ENO *)
END_VAR
VAR
  A_COEF : ARRAY[1..127] OF REAL := [0.5, 126(0.0)];  (* A: input coefficients *)
  B_COEF : ARRAY[0..127] OF REAL := [0.5, 127(0.0)];  (* B: output coefficients *)
  DEQ : DIFFEQ;
END_VAR

(* Rung r1: Difference equation *)
DEQ(RUN := RUN, XIN := XIN, A := A_COEF, M := M, B := B_COEF, N := N);
XOUT := DEQ.XOUT;
RUNNING := DEQ.ENO;

END_PROGRAM
