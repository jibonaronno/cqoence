(* Generated from ladder program B07_TRAFFIC_LIGHT (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Traffic light: one cycle timer (14 s) restarts itself; *)
(* compare boxes on its elapsed time pick the lamps: red 0-5 s, red and amber *)
(* 5-7 s, green 7-12 s, amber 12-14 s. *)

PROGRAM B07_TRAFFIC_LIGHT
VAR_INPUT
  RUN AT %IX0.0 : BOOL;  (* Traffic light on *)
END_VAR
VAR_OUTPUT
  RED AT %QX0.0 : BOOL;
  AMBER AT %QX0.1 : BOOL;
  GREEN AT %QX0.2 : BOOL;
END_VAR
VAR
  T_CYCLE : TON;      (* Cycle timer *)
  CYCLE_DONE : BOOL;  (* Cycle over: the timer restarts *)
END_VAR

(* Rung r1: Cycle timer, restarted for one scan when it runs out *)
T_CYCLE(IN := RUN AND NOT CYCLE_DONE, PT := T#14s);
CYCLE_DONE := T_CYCLE.Q;

(* Rung r2: Red: 0 to 7 s (alone, then with amber) *)
RED := RUN AND (T_CYCLE.ET < T#7s);

(* Rung r3: Amber: 5 to 7 s with red, 12 to 14 s alone *)
AMBER := RUN AND (((T_CYCLE.ET >= T#5s) AND (T_CYCLE.ET < T#7s)) OR (T_CYCLE.ET >= T#12s));

(* Rung r4: Green: 7 to 12 s *)
GREEN := RUN AND (T_CYCLE.ET >= T#7s) AND (T_CYCLE.ET < T#12s);

END_PROGRAM
