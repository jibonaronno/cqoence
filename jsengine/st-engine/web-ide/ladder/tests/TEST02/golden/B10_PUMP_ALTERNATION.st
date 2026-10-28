(* Generated from ladder program B10_PUMP_ALTERNATION (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Duty / standby pumps: the lead pump runs on demand; at *)
(* the end of each demand (F_TRIG) the lead changes (RS latch), so both pumps *)
(* wear evenly. If the lead pump has a fault, the other one runs. *)

PROGRAM B10_PUMP_ALTERNATION
VAR_INPUT
  DEMAND AT %IX0.0 : BOOL;   (* Pressure low: a pump is needed *)
  FAULT_1 AT %IX0.1 : BOOL;  (* Pump 1 fault *)
  FAULT_2 AT %IX0.2 : BOOL;  (* Pump 2 fault *)
END_VAR
VAR_OUTPUT
  PUMP_1 AT %QX0.0 : BOOL;
  PUMP_2 AT %QX0.1 : BOOL;
  LEAD_2 : BOOL;  (* Pump 2 is the lead pump *)
END_VAR
VAR
  DEMAND_END : BOOL;
  SET_2 : BOOL;
  RESET_2 : BOOL;
  DEMAND_FALL : F_TRIG;
  ALTERNATE : RS;  (* Lead pump latch *)
END_VAR

(* Rung r1: End of a demand (falling edge) *)
DEMAND_FALL(CLK := DEMAND);
DEMAND_END := DEMAND_FALL.Q;

(* Rung r2: Change over to pump 2 when pump 1 was the lead *)
SET_2 := DEMAND_END AND NOT LEAD_2;

(* Rung r3: Change back to pump 1 when pump 2 was the lead *)
RESET_2 := DEMAND_END AND LEAD_2;

(* Rung r4: Lead pump latch *)
ALTERNATE(S := SET_2, R1 := RESET_2);
LEAD_2 := ALTERNATE.Q1;

(* Rung r5: Pump 1: lead, or standby for a faulty pump 2 *)
PUMP_1 := DEMAND AND NOT FAULT_1 AND (NOT LEAD_2 OR FAULT_2);

(* Rung r6: Pump 2: lead, or standby for a faulty pump 1 *)
PUMP_2 := DEMAND AND NOT FAULT_2 AND (LEAD_2 OR FAULT_1);

END_PROGRAM
