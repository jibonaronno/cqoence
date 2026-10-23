(* Generated from toggle-set-reset.ld.json (ladder format v2) *)
(* Push-on / push-off relay with S/R coils: the 1st debounced press of %IX0.0 *)
(* sets %MX0.0, the 2nd resets it. %IX0.0 must stay TRUE for DebounceTime     *)
(* before a press counts, so bounce on press and on release is ignored.       *)
(* The engine has no S= / R= operator: set/reset coils become IF ... END_IF.  *)
PROGRAM ToggleSetReset
VAR_INPUT
  Button AT %IX0.0 : BOOL;           (* Momentary push button *)
END_VAR
VAR
  Relay AT %MX0.0 : BOOL;            (* Relay M0.0 *)
  DebounceTime : TIME := T#30ms;     (* Button must be stable this long *)
  Stable : BOOL;                     (* Debounced button *)
  Pulse : BOOL;                      (* One scan TRUE per debounced press *)
  SetCmd : BOOL;                     (* Press while Relay was OFF *)
  ResetCmd : BOOL;                   (* Press while Relay was ON *)
  TDeb : TON;                        (* Debounce timer *)
  LD_RT_1 : R_TRIG;                  (* hidden: P contact on Stable *)
END_VAR

(* Rung r1: Debounce: Button must be TRUE for DebounceTime *)
TDeb(IN := Button, PT := DebounceTime);
Stable := TDeb.Q;

(* Rung r2: One pulse per debounced press *)
LD_RT_1(CLK := Stable);
Pulse := LD_RT_1.Q;

(* Rung r3: Decide before acting: press while OFF means set *)
SetCmd := Pulse AND NOT Relay;

(* Rung r4: Press while ON means reset *)
ResetCmd := Pulse AND Relay;

(* Rung r5: S coil: turn the relay on   (Relay S= SetCmd) *)
IF SetCmd THEN Relay := TRUE; END_IF;

(* Rung r6: R coil: turn the relay off  (Relay R= ResetCmd) *)
IF ResetCmd THEN Relay := FALSE; END_IF;

END_PROGRAM
