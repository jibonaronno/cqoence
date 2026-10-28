(* Generated from ladder program F06_13_TRANSFER (format v2) *)
(* IEC 61131-3 Annex F F.6.13: manual transfer station TRANSFER (body in ST, *)
(* uses INTEGRAL F.6.4) on a rung: AUTO contact -> TRANSFER (power into AUTO) *)
(* -> coil TRACKING (ENO). *)

FUNCTION_BLOCK INTEGRAL
VAR_INPUT
  RUN : BOOL;     (* 1 = integrate, 0 = hold *)
  R1 : BOOL;      (* Overriding reset *)
  XIN : REAL;     (* Input variable *)
  X0 : REAL;      (* Initial value *)
  CYCLE : TIME;   (* Sampling period *)
END_VAR
VAR_OUTPUT
  Q : BOOL;       (* NOT R1 *)
  XOUT : REAL;    (* Integrated output *)
END_VAR
Q := NOT R1;
IF R1 THEN XOUT := X0;
ELSIF RUN THEN XOUT := XOUT + XIN * TIME_TO_REAL(CYCLE);
END_IF;
END_FUNCTION_BLOCK

FUNCTION_BLOCK TRANSFER
VAR_INPUT
  AUTO : BOOL;                    (* 1 - track X0, 0 - ramp or hold *)
  XIN : REAL;                     (* Typically from PID Function Block *)
  FAST_RATE, SLOW_RATE : REAL;    (* Up/down ramp slopes *)
  FAST_UP, SLOW_UP,               (* Typically pushbuttons *)
  FAST_DOWN, SLOW_DOWN : BOOL;
  CYCLE : TIME;                   (* Sampling period *)
END_VAR
VAR_OUTPUT XOUT : REAL; END_VAR
VAR XFER_RAMP : INTEGRAL;
    RAMP_RATE : REAL;
END_VAR
RAMP_RATE := 0.0;
IF NOT AUTO THEN
  IF FAST_UP THEN RAMP_RATE := FAST_RATE; END_IF;
  IF SLOW_UP THEN RAMP_RATE := RAMP_RATE + SLOW_RATE; END_IF;
  IF FAST_DOWN THEN RAMP_RATE := RAMP_RATE - FAST_RATE; END_IF;
  IF SLOW_DOWN THEN RAMP_RATE := RAMP_RATE - SLOW_RATE; END_IF;
END_IF;
XFER_RAMP(RUN := 1, CYCLE := CYCLE, R1 := AUTO,
          XIN := RAMP_RATE, X0 := XIN);
XOUT := XFER_RAMP.XOUT;
END_FUNCTION_BLOCK

PROGRAM F06_13_TRANSFER
VAR_INPUT
  AUTO AT %IX0.0 : BOOL;      (* 1 - track XIN, 0 - ramp or hold *)
  FAST_UP AT %IX0.1 : BOOL;
  SLOW_UP AT %IX0.2 : BOOL;
  FAST_DOWN AT %IX0.3 : BOOL;
  SLOW_DOWN AT %IX0.4 : BOOL;
  XIN : REAL := 50.0;         (* Typically from PID *)
  FAST_RATE : REAL := 0.01;   (* per ms of CYCLE *)
  SLOW_RATE : REAL := 0.001;  (* per ms of CYCLE *)
  CYCLE : TIME := T#100ms;    (* Sampling period *)
END_VAR
VAR_OUTPUT
  XOUT : REAL;
  TRACKING AT %QX0.0 : BOOL;  (* TRANSFER.ENO *)
END_VAR
VAR
  STATION : TRANSFER;
END_VAR

(* Rung r1: Transfer station *)
STATION(AUTO := AUTO, XIN := XIN, FAST_RATE := FAST_RATE, SLOW_RATE := SLOW_RATE, FAST_UP := FAST_UP, SLOW_UP := SLOW_UP, FAST_DOWN := FAST_DOWN, SLOW_DOWN := SLOW_DOWN, CYCLE := CYCLE);
XOUT := STATION.XOUT;
TRACKING := STATION.ENO;

END_PROGRAM
