(* Generated from ladder program B08_PARTS_COUNTER (format v2) *)
(* Basic example written for this project (planB-Phase 6, TEST02) on a common *)
(* PLC course topic. Counters: an up counter (CTU) counts parts and signals a *)
(* full batch; an up / down counter (CTUD) counts cars in a car park and *)
(* signals FULL; FREE while places are left. RESET clears both. *)

PROGRAM B08_PARTS_COUNTER
VAR_INPUT
  PART AT %IX0.0 : BOOL;     (* Part sensor *)
  RESET AT %IX0.1 : BOOL;    (* Reset both counters *)
  CAR_IN AT %IX0.2 : BOOL;   (* Car at the entry *)
  CAR_OUT AT %IX0.3 : BOOL;  (* Car at the exit *)
  BATCH_SIZE : INT := 10;    (* Parts per batch *)
  CAPACITY : INT := 5;       (* Places in the car park *)
END_VAR
VAR_OUTPUT
  BATCH_DONE AT %QX0.0 : BOOL;  (* Batch complete *)
  FULL AT %QX0.1 : BOOL;        (* Car park full *)
  FREE AT %QX0.2 : BOOL;        (* Places left *)
  PARTS : INT;                  (* Parts counted *)
  CARS : INT;                   (* Cars inside *)
END_VAR
VAR
  C_PARTS : CTU;
  C_CARS : CTUD;
END_VAR

(* Rung r1: Parts counter: counts the rising edges of PART *)
C_PARTS(CU := PART, R := RESET, PV := BATCH_SIZE);
PARTS := C_PARTS.CV;
BATCH_DONE := C_PARTS.Q;

(* Rung r2: Car park: up at the entry, down at the exit; QU when CAPACITY is reached *)
C_CARS(CU := CAR_IN, CD := CAR_OUT, R := RESET, PV := CAPACITY);
CARS := C_CARS.CV;
FULL := C_CARS.QU;

(* Rung r3: Places left *)
FREE := (CARS < CAPACITY);

END_PROGRAM
