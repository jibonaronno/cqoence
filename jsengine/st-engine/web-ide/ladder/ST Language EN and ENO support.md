
ST Language EN and ENO support

Here it states that 'EN' and 'ENO' is not supported. 
My question is does ST Language originally wupport EN and ENO statement ?

Yes, the IEC 61131-3 standard originally defines EN (Enable Input) and ENO (Enable Output) as part of its Common Elements for Functions and Function Blocks, and Structured Text (ST) does support them in the official standard. 

However, it is important to clarify what EN and ENO actually are and why many ST-only engines (like the one in your document) choose not to implement them:

1. They are POU parameters, not ST statements
In IEC 61131-3 (Ed. 2 Clause 2.5.1.2 / Ed. 3 Clause 6.6.1.4), EN and ENO are not standalone ST control-flow statements (like IF or CASE). Instead, they are implicit or explicit boolean parameters attached to Functions (FUNCTION) and Function Blocks (FUNCTION_BLOCK):

EN (BOOL input): When EN is FALSE, the body of the Function or Function Block is not executed.
ENO (BOOL output): Set to FALSE if EN is FALSE, or if a runtime error (such as division by zero or overflow) occurs inside the POU; otherwise set to TRUE.
2. How EN and ENO look in Structured Text
Because ST supports formal parameter assignment in function and function block calls (:= for inputs, => for outputs), the IEC 61131-3 standard allows you to pass EN and read ENO directly inside an ST call:

iecst

Collapse


 Copy

(* Calling a standard function in ST with EN and ENO *)
result := ADD(EN := runCalc, IN1 := a, IN2 := b, ENO => calcOk);

(* Calling a Function Block in ST with EN and ENO *)
myTimer(EN := enableTimer, IN := startSig, PT := T#5s, Q => done, ENO => timerOk);
3. Why your compliance document marks it as "Not Supported"
Optional Feature in IEC 61131-3: Under IEC 61131-3 compliance rules, a vendor is not required to implement every feature table in the standard—they only need to declare which features from the standard tables are supported or omitted in their Compliance Statement (which is exactly what your document is doing).
Designed Primarily for Graphical Languages (LD / FBD): EN and ENO were originally invented so that blocks without boolean inputs/outputs (like ADD or MOVE) could be chained together along a "power rail" or rung in Ladder Diagram (LD) and Function Block Diagram (FBD).
Redundant in Pure ST: In Structured Text, conditional execution is much more naturally and readably written using standard IF statements rather than passing EN := ... into a call:
iecst

Collapse


 Copy

(* Idiomatic ST equivalent *)
IF runCalc THEN
    result := a + b;
END_IF;
In short: Yes, the IEC 61131-3 standard includes EN/ENO support for ST calls, and your compliance statement notes it as "Not supported" precisely because the standard defines it, and a compliant ST implementation must explicitly state if it omits that feature.

If a ST Language has EN/ENO feature enabled, how does it look like or written, give me an example

In IEC 61131-3 Structured Text (ST), when the EN/ENO feature is supported, it is used in two places: calling a Function or Function Block, and declaring/writing a custom Function or Function Block that controls its own ENO status.

Here are concrete examples of how it is written in both cases.

1. Calling Standard Functions with EN and ENO
When calling a built-in or user-defined Function using formal parameter syntax, you pass EN using the input assignment operator (:=) and capture ENO using the output assignment operator (=>).

iecst

Collapse


 Copy

PROGRAM Main
VAR
    bEnableCalc : BOOL := TRUE;
    bMathOk     : BOOL;
    iNum1       : INT := 100;
    iNum2       : INT := 0;
    iResult     : INT := 50;
END_VAR

(* 
   If bEnableCalc is FALSE:
     - DIV is not executed
     - iResult keeps its previous value (50)
     - bMathOk becomes FALSE
     
   If bEnableCalc is TRUE, but iNum2 is 0 (Division by zero error):
     - DIV detects a runtime error and sets ENO to FALSE
     - bMathOk becomes FALSE
*)
iResult := DIV(
    EN  := bEnableCalc, 
    IN1 := iNum1, 
    IN2 := iNum2, 
    ENO => bMathOk
);

IF NOT bMathOk THEN
    (* Handle error or disabled state *)
END_IF;

END_PROGRAM
2. Chaining Multiple Calls Using ENO (Like a Ladder Rung)
In Ladder Diagram (LD) or Function Block Diagram (FBD), people often connect the ENO of one block to the EN of the next block. In ST, that exact same logic looks like this:

iecst

Collapse


 Copy

(* Step 1: Convert INT to REAL *)
rTemp := INT_TO_REAL(EN := bStart, IN := iRawSensor, ENO => bStep1Ok);

(* Step 2: Only divide if Step 1 succeeded *)
rScaled := DIV(EN := bStep1Ok, IN1 := rTemp, IN2 := rScaleFactor, ENO => bAllOk);
3. Calling a Function Block (FB) with EN and ENO
For a Function Block instance, EN and ENO work inside the FB invocation parentheses, or ENO can be accessed as a dot-property (Instance.ENO):

iecst

Collapse


 Copy

PROGRAM Main
VAR
    fbTimer     : TON;
    bRunTimer   : BOOL := TRUE;
    bStartInput : BOOL := TRUE;
    bTimerDone  : BOOL;
    bTimerValid : BOOL;
END_VAR

(* Calling TON Function Block with EN and ENO *)
fbTimer(
    EN  := bRunTimer,      (* If FALSE, the timer freezes/skips execution *)
    IN  := bStartInput,
    PT  := T#5s,
    Q   => bTimerDone,
    ENO => bTimerValid
);

(* You can also read ENO directly from the instance in many PLCs: *)
IF fbTimer.ENO THEN
    (* Timer executed normally *)
END_IF;

END_PROGRAM
4. Writing Your Own Function Using EN and ENO
According to IEC 61131-3, you can either let the PLC compiler generate EN/ENO automatically, or explicitly manipulate ENO inside your custom Function to signal an invalid parameter or error to the caller:

iecst

Collapse


 Copy

FUNCTION SafeSqrt : REAL
VAR_INPUT
    EN : BOOL := TRUE;   (* Explicitly declared or implicitly provided by compiler *)
    x  : REAL;
END_VAR
VAR_OUTPUT
    ENO : BOOL;          (* Explicitly declared or implicitly provided by compiler *)
END_VAR

(* If EN is FALSE, the runtime automatically sets ENO := FALSE and skips the body.
   If EN is TRUE, the runtime initializes ENO := TRUE and runs the code below: *)

IF x < 0.0 THEN
    ENO := FALSE;        (* Signal an error to the caller *)
    SafeSqrt := 0.0;
    RETURN;
END_IF;

SafeSqrt := SQRT(x);     (* ENO remains TRUE *)

END_FUNCTION
And then calling your custom function in ST:

iecst

Collapse


 Copy

rRoot := SafeSqrt(EN := bCalcEnable, x := rInputVal, ENO => bValidRoot);

So even my ST does not support EN/ENO I Still can use it by just declaring EN as INPUT Variable and ENO as Output Variable ?

Yes, almost! You can manually declare EN as a VAR_INPUT and ENO as a VAR_OUTPUT in your own Function Blocks (and in Functions, if your compiler supports VAR_OUTPUT inside a FUNCTION), with three important caveats you need to watch out for:

1. Caveat 1: EN and ENO Might Be Reserved Keywords
Even if a compiler does not implement the automatic EN/ENO mechanism, its lexer/parser often still reserves the words EN and ENO as IEC 61131-3 keywords.

If your compiler allows it: You can name them EN and ENO.
If your compiler throws a syntax error: Just rename them slightly (for example, bEN / bENO or Enable / DoneOk).
2. Caveat 2: You Must Write the Skip Logic Yourself
When a PLC natively supports EN/ENO, the compiler automatically skips the function body if EN = FALSE. When you declare them manually as normal variables, your code inside the block will still run unless you add an IF NOT EN THEN RETURN; check at the very top.

Here is how you manually implement EN/ENO in a Function Block:

iecst

Collapse


 Copy

FUNCTION_BLOCK FB_SafeDivide
VAR_INPUT
    EN  : BOOL := TRUE;   (* Default to TRUE in case caller omits it *)
    IN1 : REAL;
    IN2 : REAL;
END_VAR
VAR_OUTPUT
    ENO : BOOL;
    OUT : REAL;
END_VAR

(* 1. Manually handle EN = FALSE *)
IF NOT EN THEN
    ENO := FALSE;
    RETURN;               (* Exit immediately without updating OUT *)
END_IF;

(* 2. Validate inputs / check for errors *)
IF IN2 = 0.0 THEN
    ENO := FALSE;         (* Error: division by zero *)
    OUT := 0.0;
    RETURN;
END_IF;

(* 3. Normal execution *)
ENO := TRUE;
OUT := IN1 / IN2;

END_FUNCTION_BLOCK
You can then call it in ST the exact same way:

iecst

Collapse


 Copy

myDivider(EN := bRun, IN1 := 100.0, IN2 := rDivisor, OUT => rResult, ENO => bOk);
3. Caveat 3: Difference Between FUNCTION and FUNCTION_BLOCK
If you want to do this inside a FUNCTION (rather than a FUNCTION_BLOCK):

Return Value Behavior: In native IEC 61131-3 EN/ENO, if EN := FALSE in res := MyFunc(EN := FALSE, ...), the variable res on the left side is not overwritten (it keeps its old value). With a manual EN input on a FUNCTION, the function * always* returns a value and overwrites res (usually with 0), because the assignment res := MyFunc(...) still happens outside the function.
VAR_OUTPUT in Functions: Only IEC 61131-3 Edition 3 (and some Edition 2 compilers) allow VAR_OUTPUT inside a FUNCTION. If your compiler only allows inputs and a single return value in a FUNCTION, use a FUNCTION_BLOCK instead whenever you need both a result (OUT) and an ENO flag.

If I want to introduce LADDER Diagram in to my project, can I also use alternatives of EN/ENO to the ladder elements like function and FBs ?

**Yes, you can!** However, because **Ladder Diagram (LD)** is built around a boolean "power rail" (a wire carrying `TRUE`/`FALSE` from left to right), every box placed on a rung **must have at least one `BOOL` input and one `BOOL` output** so the rung wire can connect through it.

If you are introducing Ladder Diagram into a system where automatic `EN`/`ENO` is not supported, here are the **3 standard ways** to handle Functions and Function Blocks in LD without native `EN`/`ENO`:

---

### Alternative 1: Use Your Explicit `bEN` / `bENO` (or `Execute` / `Done`) Pins as the Rung Connection
In IEC 61131-3 Ladder Diagram, a Function Block doesn't require magic `EN`/`ENO` pins to sit on a rung—it just connects the **first `BOOL` input** and **first `BOOL` output** to the ladder wire.
* For standard IEC blocks like **Timers (`TON`, `TOF`)** and **Counters (`CTU`)**, they already have `IN` (BOOL) and `Q` (BOOL). They sit directly on a Ladder rung without needing `EN`/`ENO` at all:
  ```text
     bStart          +---------+         bMotor
  ----| |------------| IN    Q |----------( )----
                     |   TON   |
             T#5s ---| PT   ET |---
                     +---------+
  ```
* For your own custom Function Blocks or math blocks, you manually declare a `BOOL` input (e.g., `Enable` or `EN`) and a `BOOL` output (e.g., `Ok` or `ENO`) as the **top pins** of the block so the Ladder rung wire passes through them:
  ```text
     bRunCalc        +--------------+       bCalcDone
  ----| |------------| Enable    Ok |----------( )----
                     |  FB_SafeDiv  |
            100.0 ---| IN1      OUT |--- rResult
         rDivisor ---| IN2          |
                     +--------------+
  ```
*(Note: This is actually how PLCopen Motion Control blocks work—they don't use `EN`/`ENO`; instead, they use `Execute : BOOL` as the top input and `Done : BOOL` as the top output).*

---

### Alternative 2: Use Conditional Jump (`JMP`) over Unconditional Blocks
What if you want to call a standard math function like `ADD(IN1, IN2)` that **only** has numeric pins and no `BOOL` pins at all?
In Ladder implementations that do not auto-generate `EN`/`ENO` on standard functions, you have two choices:
1. **Always-Executed Rung + Jump (`JMP`):** If the rung condition is `FALSE`, jump over the rung or network that contains the math block.
   ```text
      bRunCalc                        SkipCalc
   ----|/|------------------------------(JMP)----

   ----[ ADD(IN1 := a, IN2 := b) => res ]--------

   SkipCalc:
   ```
2. **Wrapper Function Blocks:** Create lightweight wrapper blocks (like `LD_ADD`, `LD_MOVE`, `LD_MUL`) that have a top `BOOL` input and `BOOL` output pin specifically for Ladder users, while calling the pure math operator inside when the `BOOL` input is `TRUE`.

---

### Alternative 3: Inline ST Expression Box (Execute-on-Rung Coil)
Many modern PLC environments (like CODESYS, TwinCAT, Studio 5000 `CPT`, or Mitsubishi) provide an **Execute / Inline ST Box** in Ladder Diagram.
* Instead of adding `EN`/`ENO` to every single math function (`ADD`, `SUB`, `MUL`, `DIV`), the Ladder editor provides **one special Ladder element** with a `BOOL` rung input.
* When the rung is `TRUE`, it executes a line of ST inside the box:
  ```text
     bRunCalc        +------------------------+
  ----| |------------|  EXECUTE (Inline ST)   |----
                     |  rResult := a + b;     |
                     +------------------------+
  ```
If you are designing or extending the Ladder editor/compiler for your project, this is often the **cleanest and easiest architecture**:
* Standard boolean FBs (`TON`, `CTU`, `SR`, custom FBs with `BOOL` pins) wire directly onto the rung.
* Pure numeric functions (`ADD`, `SIN`, `SQRT`) don't need `EN`/`ENO`—they are either wrapped in a single `EXECUTE` box triggered by the rung condition, or generated by the LD-to-ST transpiler as:
  ```iecst
  (* What the Ladder compiler generates behind the scenes for a rung *)
  IF bRungCondition THEN
      rResult := ADD(a, b);
  END_IF;
  ```

### Summary Recommendation
If your Ladder compiler compiles **LD down to ST** (which is how most IEC 61131-3 compilers work), you **do not need native ST `EN`/`ENO` support** to support boxes on a Ladder rung! Your LD-to-ST generator can simply translate any Ladder box on a conditional rung into a standard ST `IF rung_wire THEN ... END_IF;` block.

