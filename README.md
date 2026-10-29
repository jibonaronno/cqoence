<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# CQOENCE HLPD 1.0.1

IEC 61131-3 Structured Text (ST) PLC for the ESP32-S3. A JavaScript compiler and
bytecode VM (`jsengine/st-engine`) is designed to run inside JerryScript on the
microcontroller; a browser Web IDE talks to it over USB NCM (virtual Ethernet).
The engine is platform-agnostic: it runs unchanged in Node.js, in a browser and
under the JerryScript CLI.

## Licence

CQOENCE is open source:

| Part | Licence | File |
|---|---|---|
| Software: engine, Web IDE, firmware, SDK, tools, tests, documentation | Apache-2.0 | `LICENSE` |
| Hardware: schematics, PCB, BOM, fabrication files (`hardware/`) | CERN-OHL-P-2.0 | `hardware/LICENSE` |
| The name and logo **CQOENCE** | trademark, not licensed | `TRADEMARKS.md` |

Anyone may use, modify, port, build and sell it, for personal and commercial use; keep the
licence and `NOTICE` files. Third-party parts (JerryScript, ESP-IDF components) keep their own
licences, listed in `NOTICE`.

**For contributors (people and coding assistants):** every new file starts with an SPDX header,
e.g. for JavaScript and C:

```
// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0
```

The full rules (comment form per file type, generated files, third-party code, files in
`hardware/`) are in `CLAUDE.md`, section "Licensing and file headers".

## 1. Status

| Step | Content | State |
|---|---|---|
| Phase 1 | ST engine on the PC: lexer, parser, compiler, VM, debugger, scan scheduler, standard library, JerryScript-safe bundle | Done; verified under JerryScript (WSL) |
| Phase 2 | Web IDE with a simulated device (same engine in the browser) | Done |
| PREPHASE 1 | IEC 61131-3 common elements: user FUNCTION / FUNCTION_BLOCK, STRUCT / TYPE, all variable classes, standard library, CONFIGURATION / TASK | Done; re-run the bundles under `jerry` |
| PREPHASE 2 | Static type checker (compile-time validation of assignments, calls, operators, index/range, returns, and declaration consistency) | Done (compile-time subrange constant-range rejection deferred) |
| PREPHASE 3 | Conformance test suite per feature table | Done |
| PREPHASE 4 | Compliance statement and implementation limits | Done; see `14.Compliance Statement and Implementation Limits.md` |
| Phase 3 | ESP32-S3 firmware basics | Done: USB NCM + static IP + HTTP from LittleFS + `/ws` WebSocket echo work (verified with host at `192.168.20.10`). No DHCP server; the host adapter is set up by hand |
| Phase 4 | JerryScript on the MCU: engine component + ESP port (heap in PSRAM), bundle loaded from flash, `Runtime.tick` task on core 1, `/ws` <-> JS through FreeRTOS queues, Web IDE served at `/ide/` | Done; verified under QEMU (ESP32-S3, 8 MB octal PSRAM): all engine test bundles pass on-device and the protocol round trip works. On-board test pending |
| Phase 5-7 | Hardware I/O, persistence, porting | Open |

## 2. Development environment

- **Node.js** 18 or newer (tested with 24). No npm packages are needed.
- **Python 3, make, cmake, gcc** (WSL / Linux) to build the JerryScript CLI.
- **ESP-IDF v5.x** for the firmware in `espusbncm/`.
- A Chromium-based browser for the Web IDE.

## 3. Source file structure

```
espusbncm/                              (workspace root)
├── 01..07 *.md, PLC Code Example001.txt   specifications, design notes, summaries
├── README.md                           this file
├── espusbncm/                          ESP-IDF firmware project (ESP32-S3 N16R8)
│   ├── CMakeLists.txt, sdkconfig*, partitions.csv
│   ├── main/tusb_ncm_main.c            app_main: LittleFS, JS runtime, USB NCM netif, web server
│   ├── main/web_server.c               HTTP from LittleFS + /ws bridge (inbox / broadcast)
│   ├── main/js_runtime.c               JerryScript task on core 1: bundle, host.js, scan loop, self-test
│   ├── main/js_bindings.c              natives: print, sys.millis, net.send
│   ├── main/js/host.js                 embedded glue: STEngine Runtime + Protocol -> host.handle/tick
│   ├── main/Kconfig.projbuild          "ST PLC runtime" options
│   ├── main/CMakeLists.txt             stages websrc/ + web-ide + dist bundle into the `www` LittleFS image
│   ├── main/idf_component.yml          esp_tinyusb, littlefs dependencies
│   ├── components/jerryscript/         JerryScript v3.0.0 jerry-core (downloaded, pinned) + ESP port
│   └── websrc/                         device pages flashed to the `www` partition root
└── jsengine/st-engine/                 the ST engine (all JavaScript)
    ├── package.json                    npm scripts: test, bundle, test:portable
    ├── engine-js/                      PORTABLE CORE - no OS, timer or hardware access
    │   ├── index.js                    public entry point / bundle entry
    │   ├── lexer.js                    source text -> tokens
    │   ├── parser.js                   tokens -> AST (compilation unit)
    │   ├── compiler.js                 AST -> bytecode, type tables, templates, tasks, I/O map
    │   ├── vm.js                       stack virtual machine
    │   ├── scheduler.js                scan cycle and IEC tasks
    │   ├── debugger.js                 breakpoints, stepping, watch, forcing
    │   ├── runtime.js                  facade used by hosts (firmware, simulator, tests)
    │   ├── protocol.js                 JSON command/event protocol for the IDE
    │   ├── types.js                    elementary types, coercion, bit operations
    │   ├── values.js                   value <-> ST text (display, forcing, *_TO_STRING)
    │   ├── storage.js                  runtime value helpers, VAR_IN_OUT refs, RETAIN, paths
    │   ├── functions.js                standard functions and type conversions
    │   ├── stdlib.js                   standard function blocks (TON, CTU, ...)
    │   ├── limits.js                   implementation-dependent limits
    │   ├── image.js                    process image: byte-addressed %I / %Q / %M memory
    │   ├── files.js                    PLC file service (fs* commands) over a storage adapter; memory adapter
    │   └── vm.test.js                  node:test unit tests (belongs in test/)
    ├── platform/                       the only layer that knows about hardware/time
    │   ├── io-binding.js               maps ST names to driver channels; scan loop factory
    │   ├── mock-driver.js              PC-side virtual GPIO with virtual time
    │   └── STORAGE.md                  how to write the file storage adapter of a target
    ├── test/
    │   ├── harness.js                  dependency-free assertions (Node + JerryScript)
    │   ├── smoke.js                    core language, scheduler, debugger, protocol (21 checks)
    │   ├── common-elements.js          PREPHASE 1 features (21 checks)
    │   ├── process-image.js            %I / %Q / %M layout, sizes, host access, protocol
    │   ├── engine.test.js              node:test lexer/parser tests
    │   └── pcmoctest.js                example: TON + mock driver + io-binding
    ├── tools/
    │   ├── bundle.js                   CommonJS bundler + JerryScript portability check. Tools for compile time or build time.
    │   ├── run-isolated.js             runs a bundle in an empty V8 context (print only). Tools for compile time or build time.
    |   └── conformance-runner.js       Conformance and Compliance Test or just a runner ?
    ├── web-ide/                        browser IDE (no build step, works from file://)
    │   ├── index.html                  layout: toolbar, editor, watch, console, status bar
    │   ├── ide.css                     dark theme, editor layers, syntax colours
    │   ├── ide.js                      IDE classes (see 4.4)
    │   ├── st-runtime.js               GENERATED engine bundle used by the simulator
    │   └── cq-sdk.js                   GENERATED SDK bundle (function blocks of sdk/js), global `CQSDK`
    └── dist/                           GENERATED by `npm run bundle`
        ├── st-runtime.js               engine bundle, global `STEngine` (for the firmware)
        ├── cq-sdk.js                   SDK bundle from `sdk/js`, global `CQSDK` (firmware and IDE)
        ├── smoke.bundle.js             smoke.js + engine, for `jerry`
        └── common.bundle.js            common-elements.js + engine, for `jerry`
```

Dependency direction is one-way: `platform/`, `test/`, `web-ide/` and the
firmware use `engine-js/`; `engine-js/` never uses them.

## 4. Files and functions

### 4.1 Pipeline overview

```
source ──lexer──> tokens ──parser──> AST ──compiler──> program ──VirtualMachine──> execution
                                                          │            ▲
                                       ScanScheduler ─────┘   Debugger ┘
                                       Runtime (facade) ── Protocol (JSON) ── IDE / firmware
```

The compiled `program` object contains:

| Field | Meaning |
|---|---|
| `code` | flat instruction list `{ op, arg, line, stmt }`; `stmt` marks a statement start |
| `types` | runtime type descriptors (`e` elementary, `en` enum, `sr` subrange, `a` array, `st` struct, `fb` user FB/program, `sfb` standard FB) with display name `d` |
| `templates` | initial values; instances are deep copies of these |
| `pous` | per POU: name, kind, entry address, variable list, name index, template id |
| `globals`, `globalIndex`, `globalTemplate` | global variables, direct addresses (`%IX0.0`) and program instances |
| `instances` | program instances (name, POU, global slot) |
| `tasks` | name, interval, priority, SINGLE trigger slot, stub addresses |
| `io` | input/output map: `%I` / `%Q` addresses, or program parameters by name when there is no CONFIGURATION |

**Storage model.** Every value lives in a JS array slot: globals, program and FB
instances, function locals, structs and arrays are arrays; standard FB instances
are objects keyed by field name. A storage location is `(container, key)`;
`VAR_IN_OUT` parameters hold a reference `{ $ref: true, c, k }`.

**Instruction set.**

| Group | Opcodes |
|---|---|
| Values | `PUSH`, `LOAD`/`STORE` (current instance), `LOAD_G`/`STORE_G` (globals), `LOAD_REF`/`STORE_REF` (VAR_IN_OUT) |
| Addressing | `ADDR`, `ADDR_G`, `ADDR_REF`, `FIELD`, `INDEX`, `LOADX`, `STOREX`, `STORE_RAW`, `MKREF` |
| Stack | `DUP`, `POP`, `TO_AUX`, `AUX`, `FROM_AUX` |
| Arithmetic | `ADD`, `SUB`, `MUL`, `DIV`, `IDIV`, `MOD`, `POW`, `NEG` |
| Logic / bits | `AND`, `OR`, `XOR`, `NOT`, `BIT {op,t}`, `BNOT t` |
| Compare | `EQ`, `NE`, `LT`, `LE`, `GT`, `GE` |
| Control | `JUMP`, `JUMP_IF_FALSE`, `ALLOC`, `CALL_FN`, `CALL_FB`, `RET`, `CALL_STD`, `CALL_STDFN`, `CONV`, `INIT`, `END` |

A scan cycle runs task "stubs": each stub writes the configured inputs of one
program instance, calls it (`CALL_FB`), copies outputs back, then `END` moves to
the next stub or ends the cycle.

### 4.2 engine-js (portable core)

**lexer.js** — tokens `{ type, value, line, column, real? }`.

| Function | Purpose |
|---|---|
| `tokenize(source)` | Keywords (case-insensitive), identifiers, numbers (`1_000`, `16#FF`, `1.5E3`), `T#`/`D#`/`TOD#`/`DT#` literals, `'STRING'` and `"WSTRING"` with `$` escapes, `%IX0.0` addresses, operators (`:=`, `=>`, `**`, `..`), comments `(* *)` `/* */` `//`, pragmas `{ }` |
| `syntaxError(msg, line, col)` | SyntaxError carrying `line` / `column` |
| `parseTimeLiteral`, `parseDateLiteral`, `parseTodLiteral`, `parseDtLiteral` | literal text -> milliseconds |

**parser.js** — `parse(source)` returns a `Unit { types, pous, configurations, globals }`.
Bare declarations and statements outside any POU become an implicit `PROGRAM MAIN`.

| Internal function | Parses |
|---|---|
| `parseTypeRef`, `parseEnum` | `ARRAY [..] OF`, `STRUCT`, enums, `STRING[n]`, subranges, named types |
| `parseInitializer` | expressions, `[1, 2(0)]` array and `(x := 1)` structure initializers |
| `parseDeclList`, `parseVarBlock` | declarations with `AT`, sections and qualifiers (`CONSTANT`, `RETAIN`, `PERSISTENT`) |
| `parseTypeDecls` | `TYPE ... END_TYPE` |
| `parsePou` | `PROGRAM`, `FUNCTION`, `FUNCTION_BLOCK` |
| `parseConfiguration`, `parseTask`, `parseProgramConfig` | `CONFIGURATION / RESOURCE / TASK / PROGRAM ... WITH` |
| `parseStatements`, `parseStatement`, `parseStatementNode` | statement lists; assignments and call statements |
| `parseIf`, `parseFor`, `parseWhile`, `parseRepeat`, `parseCase` | control statements (`EXIT`, `CONTINUE`, `RETURN` inline) |
| `atCaseLabel` | detects the start of the next CASE label |
| `parseArguments` | call arguments: `x := v`, `y => target`, positional |
| `parsePostfix` | variable chains `a.b[i, j]` and calls |
| `parsePrimary`, `parseTypedLiteral`, `parseUnary`, `parseExpression` | expressions with IEC precedence (`OR < XOR < AND < = <> < relational < + - < * / MOD < **`, unary tightest); `MOD(...)` is a call of the standard function MOD |

**compiler.js** — `compile(sourceOrUnit)` returns the program object (4.1).
Errors carry `line`.

| Function | Purpose |
|---|---|
| `elem`, `elemName`, `isScalar`, `typeName`, `located` | type helpers; error with line |
| `emit`, `markStatement`, `withLine` | append instructions; mark statement starts; attach lines to errors |
| `addTemplate`, `typeId` | register initial values; intern runtime type descriptors |
| `constInt`, `constEval`, `constTo` | compile-time evaluation (array bounds, CASE labels, initial values, task properties) |
| `resolveTypeRef`, `namedType`, `resolveDeclaredType` | turn type syntax into types; aliases; recursion detection |
| `defaultTemplate`, `initValue` | build initial values (defaults, array / struct / FB initializers) |
| `literalType`, `literalValue`, `enumLiteral`, `boolLiteral` | literal typing (`ANY_INT`, `ANY_REAL`, typed literals, `Enum#Value`; `0` / `1` as BOOL where a BOOL is expected, Ed.2 2.2.1) |
| `lookup`, `localDesc`, `globalDesc`, `variable` | name resolution: locals, VAR_EXTERNAL, globals, enum values |
| `addressVar`, `declareGlobal`, `declareGlobalBlock` | `%I/%Q/%M` variables and VAR_GLOBAL |
| `registerPou`, `layout`, `declareVar`, `addVar`, `addHidden`, `pouTemplate` | POU registration and variable layout (slots, VAR_IN_OUT refs, aliases, hidden temporaries) |
| `emitLoad`, `emitStore`, `checkWritable`, `checkAssignable` | variable access; constant / FB-instance protection |
| `compileExpr`, `compileUnary`, `compileBinary`, `arithmeticType` | expressions with type inference (integer `/` -> `IDIV`, bitwise on ANY_BIT, time/date arithmetic) |
| `compileAddress` | `(container, key)` for identifiers, addresses, members, indices |
| `compileCall`, `compileUserFunction`, `compileStdFunction`, `compileFbCall`, `passArgument` | function and FB calls (formal/positional, `=>` outputs, VAR_IN_OUT) |
| `compileStatement`, `compileStatementNode`, `compileAssignment`, `compileFor`, `compileCase`, `caseLabel`, `compileBody`, `innermostLoop`, `closeLoop` | statements, loops, EXIT/CONTINUE/RETURN patching |
| `generatePou` | code for one POU (VAR_TEMP `INIT`, body, `RET`) |
| `declareInstance`, `buildTasks`, `generateStub` | program instances, tasks and per-instance call stubs |
| `buildIo` | the I/O map |

**vm.js** — `class VirtualMachine(programOrSource, { clock })`.

| Method | Purpose |
|---|---|
| `reset({ mode })` | new memory from templates; `cold` keeps PERSISTENT, `warm` keeps RETAIN too |
| `startCycle(stubs)`, `allStubs()` | begin a scan cycle with given task stubs |
| `step()` | execute one instruction |
| `run({ budget, maxSteps })` | run until end of cycle, breakpoint, requested pause (respecting `pauseDepth`) or budget; `maxSteps` is the watchdog |
| `binary(op, l, r)` | arithmetic / comparison / logic |
| `scan(io, { now })` | read inputs, run one full cycle, write outputs |
| `readInputs(io)`, `writeOutputs(io)` | apply the I/O map |
| `get(path)`, `set(path, value)`, `locate(path)` | access variables by path (`Main.Motor.Q`, `a[2]`) |
| `callStack()`, `currentLine`, `currentPou`, `depth`, `lineAt`, `isStatementStart` | debugger information |
| `setBreakpoint`, `clearBreakpoint`, `coerce`, `ref`, `pop`, `popArgs` | helpers |

**scheduler.js** — `class ScanScheduler(vm, { clock, io | binding, cycleTimeMs, budget, watchdogSteps, statsIntervalMs, onEvent })`.

| Method | Purpose |
|---|---|
| `start()`, `pause()`, `stop()` | state machine: stopped / running / paused / error |
| `tick()` | called often by the host; starts a cycle when tasks are due, runs `budget` instructions, ends the cycle |
| `advance(mode)` | debugger steps: `into`, `over`, `out`, `instruction`, `cycle` (crosses into the next cycle when needed) |
| `_dueStubs(now)` | which tasks are due: INTERVAL, cyclic (`cycleTimeMs`) or SINGLE (rising edge); priority order |
| `_beginCycle`, `_endCycle` | read inputs / write outputs, cycle statistics, overruns |
| `_run`, `_paused`, `_fail` | run with watchdog; emit `paused` (line, POU, call stack) and `error` events |

**debugger.js** — `class Debugger(vm, scheduler)`.

| Method | Purpose |
|---|---|
| `setBreakpoints(lines)`, `resolveLine(line)` | line breakpoints; a line without code moves to the next statement |
| `stepInto()`, `stepOver()`, `stepOut()`, `stepInstruction()` | delegate to `scheduler.advance` |
| `buildWatch()`, `watchList()` | flat watch layout `{ path, type, kind, depth, leaf }` |
| `snapshot()`, `read(keys)` | `{ path: display text }` of all watched scalars |
| `get(path)`, `write(path, value)` | raw read; force a value given as ST text or primitive |

**runtime.js** — `class Runtime(options)`; the only class hosts need.
Methods: `load(source)` (returns/emits `compiled` with errors or `lines`,
`breakpoints`, `watch`, `pous`, `tasks`), `run`, `pause`, `stop`, `reset(mode)`,
`step`, `stepOver`, `stepOut`, `stepInstruction`, `tick`, `setBreakpoints`,
`write(path, value)`, `vars()`, `get(path)`, `getState()`, `emitVars()`,
`readImage(area, start, count)`, `writeImage(area, start, words)` (deferred to the
next cycle start while a cycle runs). Options `image` (shared `ProcessImage`) or
`imageSize`; the image is kept across `load()`.

**protocol.js** — `class Protocol(runtime, send)`; `handle(text)` parses one JSON
command and calls the runtime; events go out through `send(text)`.

| Browser -> device | Device -> browser |
|---|---|
| `{"cmd":"load","src":"..."}` | `{"evt":"compiled","ok":true,"watch":[...],"lines":[...],...}` / `ok:false, errors:[{line,msg}]` |
| `{"cmd":"bp","lines":[5,12]}` | `{"evt":"breakpoints","lines":[...]}` |
| `run`, `pause`, `stop`, `step`, `stepOver`, `stepOut`, `stepInstruction` | `{"evt":"running"}`, `{"evt":"stopped"}`, `{"evt":"paused","line":12,"pou":"Main","reason":"breakpoint","stack":[...]}` |
| `{"cmd":"reset","mode":"cold"\|"warm"}` | `{"evt":"vars","data":{"Main.Count":"5",...}}` |
| `{"cmd":"write","var":"Main.Speed","value":"50"}` | `{"evt":"cycle","n":..,"timeMs":..,"maxMs":..,"overruns":..}` |
| `{"cmd":"state"}`, `{"cmd":"vars"}` | `{"evt":"error","msg":"...","line":3,"pou":"Main"}` (with `cmd` for command errors) |
| `{"cmd":"imgRead","area":"M","start":100,"count":4}` (max 125) | `{"evt":"image","area":"M","start":100,"words":[...]}` |
| `{"cmd":"imgWrite","area":"M","start":100,"words":[50]}` | (none; errors as above) |
| `{"cmd":"fsList"}`, `{"cmd":"fsInfo"}` | `{"evt":"fsList","files":[{"name":"a.ld.json","size":812}],"total":1048576,"used":812}` / `{"evt":"fsInfo",...}` |
| `{"cmd":"fsRead","name":"a.ld.json","offset":0}` | `{"evt":"fsData","name":...,"offset":0,"data":"...","length":812,"last":true}` (16 KB chunks) |
| `{"cmd":"fsWrite","name":...,"offset":0,"data":"...","last":true}` | `{"evt":"fsWritten",...}`; the last chunk saves atomically (`.tmp` then rename) |
| `{"cmd":"fsRemove","name":...}` | `{"evt":"fsRemoved","name":...}`; file errors carry `code` (`ENOENT`, `ENOSPC`, `EINVAL`, `EIO`, `ENODEV` without storage) |

**types.js** — `canonicalType`, `isElementaryType`, `isInteger`, `isReal`,
`isNumeric`, `isBitString`, `isStringType`, `isDateType`, `bitWidth`,
`defaultValue`, `coerce(value, type, length)` (integer wrap-around, string
truncation, TOD wrap), `wrapInteger`, `bitwise`, `bitNot`, `shift` (SHL/SHR/ROL/ROR).

**values.js** — `formatElementary(value, type)` (`TRUE`, `T#1s500ms`,
`D#2024-01-15`, `'text'`), `formatTime`, `parseLiteral(text)`,
`parseElementary(text, type)`.

**storage.js** — `clone` (deep copy; creates standard FB instances from
templates), `coerceTo(value, desc)` (assignment by runtime type, subrange and
enum checks), `isRef`, `makeRef`, `isScalarDesc`, `format`, `parseFor`,
`carryOver` (RETAIN / PERSISTENT on reset), `parsePath`, `locate(program, globals, path)`.

**functions.js** — `resolve(name, argTypes)` (overload resolution, result type),
`call(name, args, typeKey)`, `convert(value, from, to, mode)`,
`isStandardFunction`, `formalParams`, `commonType`, `concrete`, `isIntLike`,
`isRealLike`, `isNumLike`. Library: ABS SQRT LN LOG EXP SIN COS TAN ASIN ACOS
ATAN EXPT TRUNC, ADD MUL SUB DIV MOD MOVE, SHL SHR ROL ROR, SEL MAX MIN LIMIT
MUX, GT GE EQ LE LT NE, LEN LEFT RIGHT MID CONCAT INSERT DELETE REPLACE FIND,
ADD_TIME ... CONCAT_DATE_TOD, all `X_TO_Y`, `TO_Y`, `X_TRUNC_Y`, BCD conversions.

**stdlib.js** — standard FBs TON TOF TP R_TRIG F_TRIG CTU CTD CTUD SR RS.
`FB_DEFS` (inputs/outputs and types), `isFunctionBlock`, `instantiate`,
`fieldType`, `fieldNames`; internal factories `makeTimer`, `makeTrigger`,
`makeCounter`, `makeBistable`. Each instance has `execute(now)`.

**limits.js** — STRING default length 254 (max 65535), 65536 array elements,
8 dimensions, call depth 32, 100 array elements shown in the watch, source 64 KB,
process image 4000 words per area by default (max 65536).

**image.js** — `ProcessImage(size)` with three areas `I`, `Q`, `M`; `size` is
words per area (number) or `{ I, Q, M }`. Layout is word-indexed and
little-endian (CODESYS style): `%MW10` = `%MB20`/`%MB21`, `%MX20.0` is its
lowest bit, `%MD5` = `%MW10` (low word) + `%MW11` (high word), `%QX1.2` = coil 10.
Located variables (`AT %MW0 : INT`, `%MD2 : REAL`, ...) must match the address
size. Methods: `get(text)`, `set(text, v)`, `readWords`/`writeWords(area, start, ...)`,
`readBits`/`writeBits(area, start, ...)`, `clear(areas)`, `check`, `read`/`write`.
`parseAddress(text)`, `fits(size, type)`. The VM backs every located global slot
with a getter/setter on the image, so all access paths share one memory.
Cold/warm reset clears `%Q` and `%M` and keeps `%I`.

**index.js** — exports `tokenize`, `parse`, `compile`, `VirtualMachine`,
`ScanScheduler`, `Debugger`, `Runtime`, `Protocol`.

### 4.3 platform, tools, tests

| File | Contents |
|---|---|
| `platform/io-binding.js` | `IoBinding` (`bindInput`, `bindOutput`, `sample`, `commit`); `createScanner(vm, binding, { clock })` returns `scanOnce()` |
| `platform/mock-driver.js` | `MockDriver`: `read`/`write`, `define`/`defineInputs`/`defineOutputs`, `setInput(s)`, `stub`, `square`, `fail`/`clearFault`, `watch`, virtual time `tick`/`advance`/`clock`, `history`, `edges`, `writesTo`, `snapshot`, `reset` |
| `tools/bundle.js` | `bundle(entry, globalName)` inlines all relative `require`s into one script; `checkPortable` rejects `?.`, `??`, `matchAll`, `replaceAll`, sticky regex, non-relative requires |
| `tools/run-isolated.js` | runs a bundle in an empty context with only `print` (approximates the `jerry` CLI) |
| `test/harness.js` | `check`, `equal`, `near`, `equalList`, `throws`, `finish` |

### 4.4 web-ide/ide.js

| Class / function | Purpose |
|---|---|
| `highlight(source)`, `escapeHtml` | ST syntax colouring (all HTML escaped) |
| `SimulatedDevice` | runs `STEngine.Runtime` in the page, JSON both ways, `tick()` every 2 ms |
| `WebSocketDevice` | WebSocket client to `ws://<device>/ws` with reconnect back-off |
| `EditorView` | textarea over a highlighted layer; gutter with line numbers and breakpoints; current/error line markers |
| `ConsolePanel` | timestamped log |
| `VariableWatch` | rows from the engine's watch list; values as text; double-click to force (BOOL toggles) |
| `DebugToolbar` | enables buttons by state |
| `App` | wiring: target selection, compile-before-run, breakpoints, event handling, vars polling, shortcuts (Ctrl+Enter, F5, Shift+F5, F6, F9, F10, F11, Shift+F11) |

### 4.5 Firmware (espusbncm/main)

**tusb_ncm_main.c** — `usb_transmit`, `usb_free_rx_buffer`, `usb_post_attach`
(esp_netif driver glue), `mount_web_filesystem`, `start_usb_network` (TinyUSB
task on core 0, netif `192.168.20.1/24`), `app_main` (LittleFS, JS runtime,
USB NCM, web server; the JS runtime keeps running if USB fails).

**web_server.c** — `web_server_start(base_path, on_message)` (HTTP task on core
0, LRU purge), `static_file_get_handler` (serves `/littlefs/*`, directory URLs
serve `index.html`, rejects `..`), `ws_handler` (text frames up to
`CONFIG_ST_WS_MAX_FRAME_LEN` go to the receiver; overflow/busy answered with
`{"evt":"error","cmd":"device",...}`), `web_server_broadcast(data, len)` (send
queue) and `ws_sender_task` (sends each message to every `/ws` client).

**js_runtime.c** — `js_runtime_start({bundle_path, send})`, `js_runtime_post(data, len)`
(inbox queue, copies). Task `js_task` on core 1: `engine_start` (context + heap
in PSRAM via `jerry_port_esp_alloc_context`, natives, bundle, `host.js`), then a
loop that delivers inbox messages to `host.handle` and calls `host.tick`
(0 idle: block on the inbox; 1 between cycles: poll every 1 ms; 2 cycle in
progress: continue, yielding every 20 ms). A JerryScript VM halt callback also
yields every 20 ms during long JS calls (bundle load, large compiles).
`CONFIG_ST_RUNTIME_SELFTEST` runs the test bundles and a protocol round trip at boot.

**js_bindings.c** — `print(...)`, `sys.millis()` (`esp_timer`), `net.send(text)`.

**js/host.js** — `new STEngine.Runtime({ clock: sys.millis, cycleTimeMs: 100,
budget: 2000, statsIntervalMs: 500 })`, `new STEngine.Protocol(runtime, net.send)`,
`host.handle(text)`, `host.tick()`.

**components/jerryscript** — downloads JerryScript v3.0.0 (SHA-256 pinned, or
`JERRYSCRIPT_DIR`), compiles `jerry-core` (es.next, external context, mem stats,
VM halt, `-O2`). `port/jerry_port_esp.c`: fatal -> log + abort, log/print to the console,
`gettimeofday` time, file reads through VFS, context + heap
(`CONFIG_JERRYSCRIPT_HEAP_SIZE_KB`, default 1 MB) in PSRAM.

## 5. Building after a change

All commands run in `jsengine/st-engine`.

1. Edit files in `engine-js/` (or `web-ide/`, `test/`).
2. `node --test` — fast check under Node.
3. `npm run bundle` — regenerates `dist/*.js`, `web-ide/st-runtime.js` and `web-ide/cq-sdk.js`
   (the SDK bundle; also after any change in `sdk/js`).
   It fails if a JerryScript-unsupported feature is used.
4. `npm run test:portable` — bundle and run both suites in an isolated context.
5. In WSL: run `dist/smoke.bundle.js` and `dist/common.bundle.js` with `jerry` (6.3).
6. Reload the Web IDE page.
7. Firmware: rebuild and flash `espusbncm/` (`idf.py -p PORT build flash`). The build copies
   `dist/st-runtime.js` and `web-ide/` into the `www` LittleFS image. With
   `CONFIG_ST_RUNTIME_SELFTEST=y` the test bundles also run on the device at boot
   (see `espusbncm/README.md`).

Generated files (`dist/`, `web-ide/st-runtime.js`, `web-ide/cq-sdk.js`) are never edited by hand.

**Rules for `engine-js/`:** no `require` of Node modules, no `Date.now`,
timers, `console` or I/O; no `?.`, `??`, `matchAll`, `replaceAll`, sticky
regex; only relative `require`. Hardware and time come from the host.

**Recipes for new features**

| Feature | Where |
|---|---|
| Standard function | add an entry to `DEFS` in `functions.js` (`params` or `ext`, `result`, `impl`); add the name to `FUNCTIONS` in `web-ide/ide.js` for colouring |
| Standard function block | factory + `FB_DEFS` entry + `FACTORIES` entry in `stdlib.js`; add to `TYPES` in `ide.js` |
| Elementary type | `types.js` (sets, `defaultValue`, `coerce`), `values.js` (format/parse), lexer literal if needed |
| Keyword / statement | `KEYWORDS` in `lexer.js`, parse function in `parser.js`, case in `compileStatementNode`, IDE `KEYWORDS` |
| Opcode | emit in `compiler.js`, case in `VirtualMachine.step` |
| Protocol command | `COMMANDS` in `protocol.js` + `Runtime` method + IDE `App.command` / `receive` |
| Limit | `limits.js` |
| Test | portable checks in `test/smoke.js` or `test/common-elements.js` (add a new suite to the `bundle` / `test:portable` scripts) |

## 6. Testing on the PC

### 6.1 Automated

```sh
cd jsengine/st-engine
node --test                  # all node:test files + smoke.js + common-elements.js + pcmoctest.js
node test/smoke.js           # 21 checks
node test/common-elements.js # 21 checks
node test/process-image.js   # process image checks
npm run test:portable        # bundled suites in an isolated context
npm run test:conformance     # feature-matrix conformance run + summary + JSON report
```

### 6.2 Web IDE

Run `npm run bundle`, then open `jsengine/st-engine/web-ide/index.html` in the
browser (Target: Simulator). Compile, click line numbers for breakpoints, Run,
step, double-click watch values to force them. Served from the ESP32 it
connects to `ws://<host>/ws` automatically.

### 6.3 JerryScript (WSL)

```sh
git clone https://github.com/jerryscript-project/jerryscript.git && cd jerryscript
git checkout v3.0.0
python3 tools/build.py --profile=es.next --error-messages=ON --mem-heap=512
build/bin/jerry /mnt/c/Users/tebun/Documents/oxydox/ESP32S3/espusbncm/jsengine/st-engine/dist/smoke.bundle.js
build/bin/jerry /mnt/c/Users/tebun/Documents/oxydox/ESP32S3/espusbncm/jsengine/st-engine/dist/common.bundle.js
```

Exit code 0 means all checks passed.

### 6.4 Manual inspection

```sh
# bytecode of the implicit MAIN program
node -e "const {compile}=require('./engine-js/compiler'); const p=compile('VAR x:INT; END_VAR x := 1 + 2;'); p.code.forEach((i,n)=>console.log(n, i.op, JSON.stringify(i.arg ?? ''), 'line', i.line))"

# run one scan and read variables by path
node -e "const {VirtualMachine}=require('./engine-js/vm'); const vm=new VirtualMachine('VAR t:TON; q:BOOL; END_VAR t(IN:=TRUE, PT:=T#1s); q:=t.Q;'); vm.scan({}, {now:0}); vm.scan({}, {now:1500}); console.log(vm.get('q'), vm.get('t.ET'))"

# mock hardware with virtual time
node test/pcmoctest.js
```

## 7. Language coverage and limits

Supported: see PREPHASE 1 in section 1 and the libraries in 4.2.

### Planned in PREPHASE 2: static type checking

The static checker is planned as a compile-time pass that rejects invalid programs
before bytecode execution. The intended checks include:

- Assignment compatibility checks (for example, invalid source/target type pairs and invalid implicit conversions).
- Function and function block call checks (argument count, argument type, named/positional rules, VAR_IN_OUT and output binding rules).
- Operator/type compatibility checks (arithmetic, relational, logical and bitwise operators used only with valid operand types).
- Compile-time index/subrange checks where provable (constant index out of bounds, constant value outside declared subrange).
- Function return consistency checks (returned value type must match the declared function result type).
- Type consistency across declarations and wiring (struct/array/enum/named-type usage and program/task variable interfaces).

### PREPHASE 2 implementation roadmap (Done)

This is the planned placement of the static checker responsibilities.

| Check category | Primary files | Already implemented notes |
|---|---|---|
| Assignment compatibility | `engine-js/compiler.js`, `engine-js/types.js`, `engine-js/storage.js` | Reuse compile-time type descriptors in expression compilation and assignment emission; reject invalid implicit conversions before bytecode emit. Status: implemented for compile-time type compatibility. Handles most of type missmatch. Like INT := BOOL not allowd, but INT := 3.7 is allowed. |
| Function / FB call validation | `engine-js/compiler.js`, `engine-js/functions.js`, `engine-js/stdlib.js` | Validate arity, formal names, direction (`:=` vs `=>`), `VAR_IN_OUT` reference requirements, and overload resolution at compile time. Status: implemented with stricter diagnostics and negative tests. |
| Operator / operand compatibility | `engine-js/compiler.js`, `engine-js/types.js` | Centralize binary/unary operator type rules so arithmetic, relational, logic and bitwise checks are enforced consistently before opcode selection. |
| Constant index / subrange validation | `engine-js/compiler.js` | Use `constEval` / `constTo` paths to fail early for provable out-of-range constants (array bounds, subrange limits, CASE labels). |
| Function return type consistency | `engine-js/compiler.js` | During FUNCTION body generation, verify every explicit and implicit result assignment conforms to the declared function result type. |
| Declaration / wiring consistency | `engine-js/compiler.js`, `engine-js/parser.js` | Validate consistency of declared types and interfaces across globals, POU declarations, and CONFIGURATION/TASK/PROGRAM bindings. Status: type-mismatch diagnostics implemented for VAR_EXTERNAL, located-address reuse, and PROGRAM bindings. |

Completed PREPHASE 2 slices so far:

- Compile-time assignment type compatibility checks before STORE/STOREX in assignments and bindings.
- Call-site checks for FUNCTION / FUNCTION_BLOCK argument direction and connection rules (:= vs =>), including mandatory VAR_IN_OUT reference binding checks.
- Parameter-level standard function argument type validation in functions.resolve, with argument-specific diagnostics.
- Operator/type compatibility enforcement in expression compilation, so invalid operand category combinations are rejected during compile time.
- Function/FB interface consistency diagnostics with expected-vs-actual wording across call sites and declaration/wiring mismatch cases.
- Declaration/wiring consistency checks for VAR_EXTERNAL typing, located-address type reuse, and PROGRAM binding argument types.
- Regression coverage expanded in test/common-elements.js and test/smoke.js, including portable bundle verification via npm run test:portable and JerryScript bundle execution.

Current PREPHASE 2 boundary:

- Compile-time subrange constant-range rejection is intentionally deferred; subrange value-range enforcement remains at runtime for now.

Implemented diagnostics format:

- Compiler-thrown errors carry `line` metadata so IDE/protocol error reporting remains unchanged.
- Messages use concise expected-vs-actual wording, including argument index/name for call errors.

Diagnostics style guide used by current checks:

- Type mismatch: `<context> expects <TargetType>, got <SourceType>`.
- Assignment mismatch: `cannot assign <SourceType> to <TargetType>`.
- Direction mismatch: explicit `use := instead of =>` or `must be connected with =>`.
- Missing mandatory reference binding: explicit `VAR_IN_OUT <Owner.Param> must be connected with :=`.

Planned tests to add:

- Add negative compile tests in `test/engine.test.js` for categories not covered there yet.
- Continue adding portable regression checks in `test/smoke.js` and `test/common-elements.js` for remaining PREPHASE 2 slices.
- Keep `npm run test:portable` as required validation so JerryScript-compatible bundles enforce identical checker behavior.

Conformance tooling (PREPHASE 3 bootstrap):

- Feature matrix: `jsengine/st-engine/conformance/feature-matrix.json`.
- Traceable conformance cases: `jsengine/st-engine/conformance/cases.js`.
- Runner: `npm run test:conformance` (or `npm run test:conformance:json`).
- Machine-readable output: `jsengine/st-engine/conformance/reports/latest.json`.
- Policy: unsupported features are explicitly marked in the matrix; supported features with no mapped case are reported as `NO_TESTS` and fail the run.

### PREPHASE 3 baseline: ST-engine feature support table

This table is the baseline for conformance-suite planning. Each row maps one
feature group to its current implementation status and where it is exercised.

| Feature group | Status | Notes / current scope | Evidence |
|---|---|---|---|
| Lexing/parsing core ST syntax | Supported | Programs, functions, function blocks, declarations, control statements, expressions, calls, configuration/task parsing | `test/engine.test.js`, `test/smoke.js`, `test/common-elements.js` |
| Elementary types & literals | Supported | BOOL, signed/unsigned integers, REAL/LREAL style numeric behavior via JS number, strings, time/date families implemented in `types.js`/`values.js` | `engine-js/types.js`, `engine-js/values.js`, `test/smoke.js` |
| User `TYPE` system | Supported | Named types, enums, subranges, arrays (multi-dim), structs | `test/common-elements.js` |
| Variable classes | Supported | `VAR`, `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_GLOBAL`, `VAR_EXTERNAL`, temp/internal layouts | `engine-js/compiler.js`, `test/common-elements.js` |
| User POUs | Supported | `FUNCTION`, `FUNCTION_BLOCK`, `PROGRAM`, instance templates/layout | `test/common-elements.js`, `test/smoke.js` |
| Standard functions | Supported | Arithmetic, compare, selection, string, bitwise, conversions, time/date helpers (as listed in section 4.2) | `engine-js/functions.js`, `test/smoke.js` |
| Standard function blocks | Supported | TON, TOF, TP, R_TRIG, F_TRIG, CTU, CTD, CTUD, SR, RS | `engine-js/stdlib.js`, `test/common-elements.js` |
| VM execution model | Supported | Bytecode VM, scan execution, call stack, watchdog, path-based get/set | `engine-js/vm.js`, `test/smoke.js` |
| Scheduler/tasks | Supported (cooperative) | Interval/cyclic/SINGLE trigger handling and in-cycle priority ordering | `engine-js/scheduler.js`, `test/smoke.js` |
| Debug/runtime protocol | Supported | Breakpoints, stepping, watch/force, JSON command/event protocol | `engine-js/debugger.js`, `engine-js/protocol.js`, `test/smoke.js` |
| Static type checker | Supported | Compile-time validation for assignments, calls, operators, returns, and wiring consistency | `engine-js/compiler.js`, `test/smoke.js`, `test/common-elements.js` |
| Constant range proofs | Partial | Some constant evaluation exists; complete compile-time subrange/index rejection remains to be finalized | `engine-js/compiler.js` |
| Firmware transport integration | Supported | USB NCM + static IP (host `192.168.20.10/24`, no DHCP) + HTTP serving + Web IDE at `/ide/`; `/ws` routed to the engine in JerryScript through FreeRTOS queues | `espusbncm/main/web_server.c`, `espusbncm/main/js_runtime.c` |

Not supported yet: edition 3 OOP (CLASS, METHOD, INTERFACE), `REF_TO`,
`NAMESPACE`, `LTIME`/`LDATE`, typed counter variants (`CTU_DINT`
...), FB instances inside STRUCT, pre-emptive tasks (due tasks run in priority
order inside one cycle), full compile-time subrange/index constant-range rejection. 64-bit integers are
exact only up to 2^53; `REAL` is stored in double precision; TIME resolution 1 ms.

### EN / ENO

Every FUNCTION and FUNCTION_BLOCK has an implicit `EN : BOOL` input and `ENO : BOOL`
output (they may also be declared explicitly; a PROGRAM has neither). Standard
functions and standard FBs accept them too. A call that uses `EN` or `ENO` must name
every argument (IEC 61131-3 table 19a); `ADD(EN := c, 2, 3)` is a compile error.

```
net := WEIGH(EN := scale_ready, weigh_command := cmd, gross_weight := g,
             tare_weight := t, ENO => weigh_ok);
WEIGH := INT_TO_BCD(IN := BCD_TO_INT(gross_weight) - tare_weight, ENO => ENO);
fb(EN := run, x := 5);  ok := fb.ENO;
```

- `EN = FALSE`: the call is skipped. No arguments are evaluated, `=>` outputs are not
  written, a connected `ENO` and `instance.ENO` become FALSE, and a function returns the
  default value of its result type.
- Otherwise `ENO` starts TRUE and the body may set `ENO := FALSE`. If a FUNCTION_BLOCK
  ends with `ENO = FALSE`, its VAR_OUTPUTs go back to their values from the previous
  call (2.5.2.1a rule 3). Only FBs whose body mentions `ENO` pay for this save/restore.
- A standard function whose `ENO` is connected traps its own runtime errors (negative
  or invalid BCD, division by zero, ...): `ENO` becomes FALSE and the result is the
  default value, so the PLC keeps running. Errors inside a user POU body still stop it.
- Implicit `EN`/`ENO` are left out of the watch list but can be read by path
  (`Main.fb.ENO`).

# Conformance Test 12.ConformanceTest.md
Created files
- Feature matrix with explicit support state:
  `feature-matrix.json`
- Traceable conformance cases mapped to feature IDs:
  `cases.js`
- Conformance runner (summary + JSON report + exit policy):
  `conformance-runner.js`
- NPM scripts:
  `package.json`
- README usage/docs updates:
  `README.md`

Natural next steps:
1. Expand the matrix with clause-level IDs from your chosen IEC edition/table.
2. Add more negative cases for each supported feature until coverage is complete.
3. Add npm run test:conformance to CI as a required check.

# Modbus Implementation Requirements
The intention is to use MODBUS protocol in this project. 
Target device can be Modbus Master or Modebus Slave 
Before Implementing modbus, it is required to set the memory model 
proper so the MODBUS can access memory. 
First implement real PLC memory adress sharing scenario.
Memory model is implemented and documented in 13.ModbusA.md

IEC 61131-3: PLC Languages, POUs, Tasks and Edition 4
https://plcprogramming.io/pillar/iec-61131-3-standards
This article discusses or summerizes the compliance of iec-61131-3-standards up to ED4

# Ladder Diagram Implementation
### Unsupported ST features:
S=/R=, JMP, labels and R_EDGE/F_EDGE are not supported (`.../web-ide/ladder/planB.md`). EN/ENO is supported in ST and,
from ladder format **version 2**, in ladder: `EN`/`ENO` as block power pins and `call` function boxes on the rung
(`jsengine/st-engine/web-ide/ladder/FORMAT-v2.md`, `planC-EN-ENO.md`). Version 2 is a draft until the IEC 61131-3
example programs have been tested; version 1 files are still read and upgraded on load.
Format v2 also lets a FUNCTION's body be drawn in ladder (`"language": "LD"`), with boxes
connected by `@box` wires as in the IEC drawings (`planD-LD-Functions.md`).
The ladder file bar opens and saves `.ld.json` files on this computer (a real save where the browser
allows it, a download otherwise) or on the PLC (the simulator's 1 MB simulated flash today; the
target's flash later through a storage adapter, `platform/STORAGE.md`); see `planB-Phase 4.md`. The Ladder tab has
**PROGRAM** and **FUNCTIONS** sub-tabs: FUNCTIONS lists the file's functions (ladder or ST) and edits
their bodies; the palette's **Functions** group drops them (and standard functions) on a rung as
function boxes. FUNCTION_BLOCK bodies in ladder will be a third sub-tab. 

### Ladder and ST together (Phase 5, `planB-Phase 5.md`)
- **One program.** The ladder writes the ST it generates into the ST Editor. A flag stored with the ST
  (`st-ide.source.origin`) says where the ST Editor's text comes from: the untouched **default**
  example, the **user**'s own program, ST generated from the **ladder**, or generated ST that was
  **edited**. A bar above the ST Editor shows it.
  - While the ST Editor holds unedited generated ST, every ladder edit, undo, Open or New rewrites it
    silently. Only ST that compiles is written: while the diagram has problems, the ST Editor keeps
    the last good version. The untouched default example is replaced at the first ladder edit.
  - **One-way:** the first edit of generated ST asks **Edit ST anyway** / **Cancel**, because ST
    edits are never carried back into the diagram.
  - **Never lost silently:** a ladder edit while the ST Editor holds your own ST or edited generated
    ST asks **Replace ST (lose my ST edits)** / **Keep my ST**. The ladder edit always goes through.
    After *Keep my ST* it does not ask again; the Ladder tab shows *ST Editor not from this diagram*
    with **Replace ST now**. **Restore previous ST** brings back, once, the text a replacement
    overwrote.
- **Compile / Run in the Ladder tab** runs the diagram: its ST is written if needed, or, when the
  ST Editor holds other ST, a dialog offers **Replace ST and run**, **Keep my ST and run** or
  **Cancel**. Resume and the ST Editor tab's buttons are never gated. A diagram with problems does
  not run.
- **PLC errors back to the rung.** When the PLC runs exactly the diagram's ST, a compile or runtime
  error (array index, division by zero, …) appears in Problems as *PLC stopped: …* at its rung,
  element, ST line or POU source, and the rung is selected.
- **Live view.** While the PLC runs or is paused in the diagram's ST, the PROGRAM is drawn live from
  the values of the last scan (4 reads a second): powered wires green, conducting contacts and TRUE
  ST conditions green, energised coils, function boxes with ENO FALSE in red, and `operand=value`
  next to box pins. The diagram is read-only meanwhile (**LIVE · read-only**). Limits: values are the
  end of a scan, so a one-scan pulse is usually not seen; LD FUNCTION bodies have no live view; only
  the first 100 elements of an array are read.
- **What it does.** The property panel describes the selected element: its operation, and its inputs
  and outputs with IEC types (generic and, where known, the actual type), connections and meanings.
  User FUNCTIONs and FUNCTION_BLOCKs use their **Description** (the POU's `comment`).
- **More room for the diagram:** the property panel, the console / problems area and the side
  panels fold away (▾ / ▸, » / «); the choice is remembered.
- Try it with the IEC 61131-3 Annex F programs: `web-ide/ladder/tests/TEST01/README.md`, *Run it*.
- **Developer guide** (the files, how a drawing becomes ST, how to extend each part, with commands):
  `jsengine/st-engine/web-ide/ladder/README.md`. Tests: TEST02 (12 basic examples), 100 basic tests
  (`test/ld-basic.test.js`, also as files in TEST03) and 500 random rungs (`test/ld-random.test.js`).

### Claude : 
1. First confirm the JSON format to save and load ladder diagram
2. 
