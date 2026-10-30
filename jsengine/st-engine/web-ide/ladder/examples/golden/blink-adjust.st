(* Generated from ladder program BlinkAdjust (format v2) *)
(* DO9 (%QX1.1) blinks: on for HalfPeriod, off for HalfPeriod (1 s at start). *)
(* Each press of Up (DI4, %IX0.4) adds 0.5 s, each press of Down (DI5, *)
(* %IX0.5) takes 0.5 s off, never below 0.5 s. The on-board RGB LED (RGB0) *)
(* blinks green with it. *)

PROGRAM BlinkAdjust
VAR_INPUT
  BtnUp AT %IX0.4 : BOOL;    (* Up button, DI4 *)
  BtnDown AT %IX0.5 : BOOL;  (* Down button, DI5 *)
END_VAR
VAR_OUTPUT
  Lamp AT %QX1.1 : BOOL;  (* Blinking output, DO9 *)
END_VAR
VAR
  Steps : INT := 2;           (* HalfPeriod in 0.5 s steps: 2 = 1 s *)
  MinSteps : INT := 1;        (* Down limit: 1 step = 0.5 s *)
  Step : TIME := T#500ms;     (* One step *)
  HalfPeriod : TIME := T#1s;  (* On time = off time *)
  UpPressed : BOOL;           (* One scan TRUE per Up press *)
  DownPressed : BOOL;         (* One scan TRUE per Down press *)
  Ready : BOOL;               (* HalfPeriod updated (MUL_TIME ENO) *)
  OffDone : BOOL;             (* The off phase is over *)
  TimerOff : TON;             (* Times the off phase, then turns Lamp on *)
  TimerOn : TON;              (* Times the on phase, then ends the cycle *)
  Led : FB_RGB_LED;           (* The on-board RGB LED, lit while Lamp is on *)
  LedOk : BOOL;               (* FB_RGB_LED ran (ENO) *)
  LD_RT_1 : R_TRIG;           (* hidden: P contact on BtnUp *)
  LD_ENO_1 : BOOL;            (* hidden: ENO of ADD in rung r1 *)
  LD_R_1 : INT;               (* hidden: result of ADD in rung r1 *)
  LD_RT_2 : R_TRIG;           (* hidden: P contact on BtnDown *)
  LD_ENO_2 : BOOL;            (* hidden: ENO of SUB in rung r2 *)
  LD_R_2 : INT;               (* hidden: result of SUB in rung r2 *)
  LD_ENO_3 : BOOL;            (* hidden: ENO of MAX in rung r2 *)
  LD_R_3 : INT;               (* hidden: result of MAX in rung r2 *)
  LD_ENO_4 : BOOL;            (* hidden: ENO of MUL_TIME in rung r3 *)
  LD_R_4 : TIME;              (* hidden: result of MUL_TIME in rung r3 *)
END_VAR

(* Rung r1: Up: each press adds one step (0.5 s) *)
LD_RT_1(CLK := BtnUp);
LD_R_1 := ADD(EN := LD_RT_1.Q, IN1 := Steps, IN2 := 1, ENO => LD_ENO_1);
IF LD_ENO_1 THEN Steps := LD_R_1; END_IF;
UpPressed := LD_ENO_1;

(* Rung r2: Down: each press takes one step off, never below MinSteps (0.5 s) *)
LD_RT_2(CLK := BtnDown);
LD_R_2 := SUB(EN := LD_RT_2.Q, IN1 := Steps, IN2 := 1, ENO => LD_ENO_2);
LD_R_3 := MAX(EN := LD_ENO_2, IN1 := LD_R_2, IN2 := MinSteps, ENO => LD_ENO_3);
IF LD_ENO_3 THEN Steps := LD_R_3; END_IF;
DownPressed := LD_ENO_3;

(* Rung r3: HalfPeriod = Steps x 0.5 s *)
LD_R_4 := MUL_TIME(EN := TRUE, IN1 := Step, IN2 := Steps, ENO => LD_ENO_4);
IF LD_ENO_4 THEN HalfPeriod := LD_R_4; END_IF;
Ready := LD_ENO_4;

(* Rung r4: Off phase: after HalfPeriod, Lamp goes on *)
TimerOff(IN := NOT OffDone, PT := HalfPeriod);
Lamp := TimerOff.Q;

(* Rung r5: On phase: after HalfPeriod, OffDone restarts the cycle *)
TimerOn(IN := Lamp, PT := HalfPeriod);
OffDone := TimerOn.Q;

(* Rung r6: The on-board RGB LED follows Lamp: EN = FALSE switches it off *)
Led(EN := Lamp, LED := 'RGB0', R := 0, G := 64, B := 0);
LedOk := Led.ENO;

END_PROGRAM
