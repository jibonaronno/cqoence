(* Generated from edge-latch-timer.ld.json (ladder format v1) *)
(* Push-on / push-off with lockout: a press of %IX0.0 toggles relay %MX0.0 at once, *)
(* then the button is ignored for DebounceTime (at least 1 s). A short release     *)
(* guard stops contact bounce on release from counting as a new press.             *)
PROGRAM EdgeLatchTimer
VAR_INPUT
  Start AT %IX0.0 : BOOL;            (* Push button *)
END_VAR
VAR
  Relay AT %MX0.0 : BOOL;            (* Toggled relay M0.0 *)
  DebounceTime : TIME := T#1s;       (* Lockout time after a press, never below 1 s *)
  ReleaseGuard : TIME := T#50ms;     (* Ignore time after the button is released *)
  Pulse : BOOL;                      (* One scan TRUE per accepted press *)
  PressLock : BOOL;                  (* TRUE for DebounceTime after an accepted press *)
  ReleaseLock : BOOL;                (* TRUE while pressed and for ReleaseGuard after release *)
  T1 : TP;                           (* Press lockout timer *)
  T2 : TOF;                          (* Release guard timer *)
  LD_RT_1 : R_TRIG;                  (* hidden: P contact on Start *)
END_VAR

(* Rung r1: Keep the lockout time at 1 s or more *)
IF DebounceTime < T#1s THEN DebounceTime := T#1s; END_IF;

(* Rung r2: Accept a press only when not locked out *)
LD_RT_1(CLK := Start);
Pulse := LD_RT_1.Q AND NOT PressLock AND NOT ReleaseLock;

(* Rung r3: Each accepted press starts the 1 s lockout *)
T1(IN := Pulse, PT := DebounceTime);
PressLock := T1.Q;

(* Rung r4: Release guard: ignore bounce right after release *)
T2(IN := Start, PT := ReleaseGuard);
ReleaseLock := T2.Q;

(* Rung r5: Toggle: Pulse flips Relay *)
Relay := (Pulse AND NOT Relay) OR (NOT Pulse AND Relay);

END_PROGRAM
