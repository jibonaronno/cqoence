// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Stack virtual machine for the bytecode produced by compiler.js.
// One scan cycle runs the task stubs queued by startCycle(); each stub calls
// a program instance. Execution is never recursive in JS, so it can stop
// after any instruction (breakpoints, stepping, instruction budgets).

const { compile } = require("./compiler");
const types = require("./types");
const functions = require("./functions");
const storage = require("./storage");
const LIMITS = require("./limits");
const { ProcessImage, parseAddress } = require("./image");

const MAX_STEPS = 200000;

class VirtualMachine {
  // options: clock, image (shared ProcessImage) or imageSize (words per area)
  constructor(program, options = {}) {
    this.program = typeof program === "string" ? compile(program) : program;
    this.breakpoints = new Set();
    this.clock = options.clock || null;   // injected; no Date.now in engine core
    this.now = 0;
    this.globals = null;
    this.image = options.image || new ProcessImage(options.imageSize);
    this.located = this.program.globals
      .map((g, slot) => ({ g, slot }))
      .filter(x => x.g.address)
      .map(x => {
        const addr = parseAddress(x.g.address);
        try {
          this.image.check(addr, x.g.address);
        } catch (error) {
          if (x.g.line !== undefined) error.line = x.g.line;
          throw error;
        }
        return { slot: x.slot, addr, type: this.program.types[x.g.t].n };
      });
    this.reset();
  }

  // mode "cold" (default) keeps PERSISTENT data, "warm" keeps RETAIN too.
  // %Q and %M are cleared; %I keeps the last values from the host.
  reset(options) {
    const mode = options && options.mode === "warm" ? "warm" : "cold";
    const fresh = storage.clone(this.program.templates[this.program.globalTemplate]);
    if (this.globals) storage.carryOver(this.program, this.globals, fresh, mode);
    this._bindImage(fresh);
    this.image.clear(["Q", "M"]);
    this.globals = fresh;
    this.pauseRequested = false;   // pause at the next statement boundary
    this.pauseDepth = Infinity;    // ...only at call depth <= pauseDepth
    this.lastPc = -1;              // address of the last executed instruction
    this.startCycle();
  }

  allStubs() {
    const stubs = [];
    for (const task of this.program.tasks) stubs.push.apply(stubs, task.stubs);
    return stubs;
  }

  // Located global slots read/write the process image, so every access path
  // (LOAD_G, ADDR_G + LOADX, VAR_IN_OUT refs, debugger) shares one memory.
  _bindImage(globals) {
    const image = this.image;
    for (const x of this.located) {
      Object.defineProperty(globals, x.slot, {
        get: () => image.read(x.addr, x.type),
        set: value => image.write(x.addr, x.type, value),
        enumerable: true,
        configurable: true
      });
    }
  }

  // Begins a scan cycle running the given task stubs (default: all tasks).
  startCycle(stubs) {
    this.queue = (stubs || this.allStubs()).slice();
    this.cycleStubs = this.queue.slice();   // the task stubs of this cycle
    this.stub = this.queue.length > 0 ? this.queue[0] : null;   // the one running now
    this.stack = [];
    this.aux = [];
    this.frames = [];
    this.self = null;
    this.pou = -1;
    this.steps = 0;
    this._resumeAt = -1;           // breakpoint address to skip when resuming
    this.halted = this.queue.length === 0;
    this.pc = this.halted ? 0 : this.queue.shift();
  }

  get depth() {
    return this.frames.length;
  }

  isStatementStart(address) {
    const instruction = this.program.code[address];
    return Boolean(instruction && instruction.stmt);
  }

  lineAt(address) {
    const instruction = this.program.code[address];
    return instruction && instruction.line !== undefined ? instruction.line : null;
  }

  get currentLine() {
    return this.halted ? null : this.lineAt(this.pc);
  }

  get currentPou() {
    return this.pou >= 0 ? this.program.pous[this.pou].name : null;
  }

  // Innermost first: [{ pou, line }]
  callStack() {
    const stack = [];
    if (this.halted || this.pou < 0) return stack;
    stack.push({ pou: this.currentPou, line: this.lineAt(this.pc) });
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const frame = this.frames[i];
      if (frame.pou >= 0) stack.push({ pou: this.program.pous[frame.pou].name, line: this.lineAt(frame.ret - 1) });
    }
    return stack;
  }

  locate(path) {
    return storage.locate(this.program, this.globals, path);
  }

  get(path) {
    const location = this.locate(path);
    return location.c[location.k];
  }

  set(path, value) {
    const location = this.locate(path);
    if (!storage.isScalarDesc(location.desc)) throw new Error(`${path} is not a scalar variable`);
    location.c[location.k] = storage.coerceTo(value, location.desc);
  }

  setBreakpoint(address) { this.breakpoints.add(address); }
  clearBreakpoint(address) { this.breakpoints.delete(address); }

  pop() {
    if (this.stack.length === 0) throw new Error("Stack underflow");
    return this.stack.pop();
  }

  coerce(value, typeId) {
    return storage.coerceTo(value, this.program.types[typeId]);
  }

  ref(slot) {
    const r = this.self[slot];
    if (!storage.isRef(r)) throw new Error("VAR_IN_OUT is not connected");
    return r;
  }

  popArgs(count) {
    if (this.stack.length < count) throw new Error("Stack underflow");
    return this.stack.splice(this.stack.length - count, count);
  }

  step() {
    if (this.halted) return { status: "halted", pc: this.pc };

    const instruction = this.program.code[this.pc];
    if (!instruction) throw new Error(`Invalid program counter: ${this.pc}`);

    this.lastPc = this.pc;
    this._resumeAt = -1;
    this.pc++;
    this.steps++;
    const op = instruction.op;
    const arg = instruction.arg;
    const stack = this.stack;

    switch (op) {
      case "PUSH": stack.push(arg); break;
      case "LOAD": stack.push(this.self[arg]); break;
      case "STORE": this.self[arg.s] = this.coerce(this.pop(), arg.t); break;
      case "LOAD_G": stack.push(this.globals[arg]); break;
      case "STORE_G": this.globals[arg.s] = this.coerce(this.pop(), arg.t); break;
      case "LOAD_REF": {
        const r = this.ref(arg);
        stack.push(r.c[r.k]);
        break;
      }
      case "STORE_REF": {
        const r = this.ref(arg.s);
        r.c[r.k] = this.coerce(this.pop(), arg.t);
        break;
      }

      // (container, key) addressing
      case "ADDR": stack.push(this.self, arg); break;
      case "ADDR_G": stack.push(this.globals, arg); break;
      case "ADDR_REF": {
        const r = this.ref(arg);
        stack.push(r.c, r.k);
        break;
      }
      case "FIELD": {
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k], arg);
        break;
      }
      case "INDEX": {
        const indices = this.popArgs(arg.length);
        let offset = 0;
        for (let i = 0; i < arg.length; i++) {
          const n = Math.trunc(Number(indices[i]));
          const lo = arg[i][0];
          const size = arg[i][1];
          if (!(n >= lo && n < lo + size)) {
            throw new Error(`Array index ${indices[i]} out of bounds [${lo}..${lo + size - 1}]`);
          }
          offset = offset * size + (n - lo);
        }
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k], offset);
        break;
      }
      case "LOADX": {
        const k = this.pop();
        const c = this.pop();
        stack.push(c[k]);
        break;
      }
      case "STOREX": {
        const v = this.pop();
        const k = this.pop();
        const c = this.pop();
        c[k] = this.coerce(v, arg);
        break;
      }
      case "STORE_RAW": {
        const v = this.pop();
        const k = this.pop();
        const c = this.pop();
        c[k] = v;
        break;
      }
      case "MKREF": {
        const k = this.pop();
        const c = this.pop();
        stack.push(storage.makeRef(c, k));
        break;
      }

      case "DUP": stack.push(stack[stack.length - 1]); break;
      case "POP": this.pop(); break;
      case "TO_AUX": this.aux.push(this.pop()); break;
      case "AUX": stack.push(this.aux[this.aux.length - 1]); break;
      case "FROM_AUX": stack.push(this.aux.pop()); break;

      case "NEG": stack.push(-Number(this.pop())); break;
      case "NOT": stack.push(!this.pop()); break;
      case "BNOT": stack.push(types.bitNot(this.pop(), arg)); break;
      case "BIT": {
        const r = this.pop();
        const l = this.pop();
        stack.push(types.bitwise(arg.op, l, r, arg.t));
        break;
      }
      case "ADD": case "SUB": case "MUL": case "DIV": case "IDIV": case "MOD": case "POW":
      case "EQ": case "NE": case "LT": case "LE": case "GT": case "GE":
      case "AND": case "OR": case "XOR": {
        const r = this.pop();
        const l = this.pop();
        stack.push(this.binary(op, l, r));
        break;
      }

      case "JUMP": this.pc = arg; break;
      case "JUMP_IF_FALSE": if (!this.pop()) this.pc = arg; break;

      case "ALLOC":
        stack.push(storage.clone(this.program.templates[this.program.pous[arg].template]));
        break;
      case "CALL_FN": case "CALL_FB": {
        const target = this.pop();
        if (this.frames.length >= LIMITS.CALL_DEPTH) {
          throw new Error(`Call depth limit (${LIMITS.CALL_DEPTH}) exceeded`);
        }
        this.frames.push({ ret: this.pc, self: this.self, pou: this.pou });
        this.self = target;
        this.pou = arg;
        this.pc = this.program.pous[arg].entry;
        break;
      }
      case "RET": {
        const locals = this.self;
        const isFunction = this.program.pous[this.pou].kind === "FUNCTION";
        const frame = this.frames.pop();
        this.pc = frame.ret;
        this.self = frame.self;
        this.pou = frame.pou;
        if (isFunction) stack.push(locals);
        break;
      }
      case "CALL_STD": {
        const fb = this.pop();
        fb.ENO = true;
        fb.execute(this.now);
        break;
      }
      case "CALL_STDFN": {
        const args = this.popArgs(arg.argc);
        if (arg.eno) this._withEno(() => functions.call(arg.name, args, arg.t), arg.d);
        else stack.push(functions.call(arg.name, args, arg.t));
        break;
      }
      case "CONV": {
        const value = this.pop();
        if (arg.eno) this._withEno(() => functions.convert(value, arg.from, arg.to, arg.mode), arg.d);
        else stack.push(functions.convert(value, arg.from, arg.to, arg.mode));
        break;
      }
      case "INIT": this.self[arg.s] = storage.clone(this.program.templates[arg.tpl]); break;
      case "END":
        if (this.queue.length > 0) {
          this.pc = this.queue.shift();
          this.stub = this.pc;
          this.self = null;
          this.pou = -1;
        } else {
          this.halted = true;
        }
        break;

      default: throw new Error(`Unknown opcode: ${op}`);
    }

    return { status: this.halted ? "halted" : "running", pc: this.pc };
  }

  // Standard function call with ENO connected: pushes the result and ENO.
  // A runtime error gives ENO = FALSE and the default result instead.
  _withEno(call, fallback) {
    let result;
    let ok = true;
    try {
      result = call();
    } catch (error) {
      result = fallback;
      ok = false;
    }
    this.stack.push(result, ok);
  }

  binary(op, left, right) {
    switch (op) {
      case "ADD": return Number(left) + Number(right);
      case "SUB": return Number(left) - Number(right);
      case "MUL": return Number(left) * Number(right);
      case "DIV":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Number(left) / Number(right);
      case "IDIV":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Math.trunc(Number(left) / Number(right));
      case "MOD":
        if (Number(right) === 0) throw new Error("Division by zero");
        return Number(left) % Number(right);
      case "POW": return Math.pow(Number(left), Number(right));
      case "EQ": return left === right;
      case "NE": return left !== right;
      case "LT": return left < right;
      case "LE": return left <= right;
      case "GT": return left > right;
      case "GE": return left >= right;
      case "AND": return Boolean(left) && Boolean(right);
      case "OR": return Boolean(left) || Boolean(right);
      case "XOR": return Boolean(left) !== Boolean(right);
    }
    throw new Error(`Unknown operator ${op}`);
  }

  // Executes until the cycle ends, a breakpoint, a requested pause at a
  // statement boundary, or `budget` instructions (status "running").
  // `maxSteps` is the per-cycle watchdog and throws when exceeded.
  run({ maxSteps = MAX_STEPS, budget = Infinity } = {}) {
    let executed = 0;

    while (!this.halted) {
      if (this.pc !== this._resumeAt) {
        if (this.breakpoints.has(this.pc)) return this._pause("breakpoint");
        if (this.pauseRequested && this.isStatementStart(this.pc) && this.frames.length <= this.pauseDepth) {
          return this._pause("step");
        }
      }
      if (executed >= budget) return { status: "running", pc: this.pc };
      if (this.steps >= maxSteps) {
        throw new Error(`Step limit (${maxSteps}) exceeded`);
      }
      this.step();
      executed++;
    }

    return { status: "halted", pc: this.pc };
  }

  _pause(reason) {
    this.pauseRequested = false;
    this.pauseDepth = Infinity;
    this._resumeAt = this.pc;
    return { status: "paused", pc: this.pc, reason, line: this.lineAt(this.pc) };
  }

  readInputs(io) {
    for (const entry of this.program.io.inputs) {
      if (!Object.prototype.hasOwnProperty.call(io, entry.key)) continue;
      const value = this.coerce(io[entry.key], entry.t);
      if (entry.field < 0) this.globals[entry.slot] = value;
      else this.globals[entry.slot][entry.field] = value;
    }
  }

  writeOutputs(io) {
    for (const entry of this.program.io.outputs) {
      const value = entry.field < 0 ? this.globals[entry.slot] : this.globals[entry.slot][entry.field];
      io[entry.key] = Array.isArray(value) ? storage.clone(value) : value;
    }
  }

  scan(io = {}, options = {}) {
    this.now = options.now !== undefined ? options.now
           : (this.clock ? this.clock() : this.now);
    this.readInputs(io);
    this.startCycle();
    const result = this.run(options);
    this.writeOutputs(io);
    return result;
  }
}

module.exports = { VirtualMachine, MAX_STEPS };
