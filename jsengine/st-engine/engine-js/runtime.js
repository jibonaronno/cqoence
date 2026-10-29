// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Top-level facade used by the host (firmware bridge, browser simulator or
// tests): load source, control execution, debug, and inspect state.

const { compile } = require("./compiler");
const { VirtualMachine } = require("./vm");
const { ScanScheduler } = require("./scheduler");
const { Debugger } = require("./debugger");
const { ProcessImage } = require("./image");
const { FileService } = require("./files");

class Runtime {
  // options: clock (required), binding | io, cycleTimeMs, budget, watchdogSteps,
  //          statsIntervalMs, onEvent, image | imageSize (words per area, default 4000),
  //          storage (file adapter of the target, see files.js; without it fs* answer ENODEV),
  //          info (function returning what the "info" command reports, see protocol.js)
  constructor(options = {}) {
    this.options = options;
    this.onEvent = options.onEvent || null;
    this.breakpointLines = [];
    this.image = options.image || new ProcessImage(options.imageSize);
    this.pendingImage = [];
    this.vm = null;
    this.scheduler = null;
    this.debugger = null;
    this.files = new FileService(options.storage || null, event => this.emit(event));
    this.listeners = [];

    // PLC time: the host clock minus the time spent STOPPED (or in error), so
    // TON / TOF / TP and task intervals pause while the PLC is stopped and go
    // on from the same point on RUN. Paused in the debugger, time runs on.
    this.hostClock = options.clock;
    this.clockOffset = 0;
    this.frozenAt = null;                // PLC time while frozen, else null
    this.clock = () => this._plcTime();
  }

  _plcTime() {
    return this.frozenAt !== null ? this.frozenAt : this.hostClock() - this.clockOffset;
  }

  _freeze() {
    if (this.frozenAt === null) this.frozenAt = this.hostClock() - this.clockOffset;
  }

  _thaw() {
    if (this.frozenAt === null) return;
    this.clockOffset = this.hostClock() - this.frozenAt;
    this.frozenAt = null;
  }

  // Extra event observers next to onEvent (which the Protocol owns), e.g.
  // the SDK platform driving outputs safe on "stopped" / "error".
  // Returns a function that removes the listener.
  on(listener) {
    this.listeners.push(listener);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  emit(event) {
    if (event.evt === "stopped" || event.evt === "error") this._freeze();
    else if (event.evt === "running" || event.evt === "paused") this._thaw();
    if (this.onEvent) this.onEvent(event);
    for (const listener of this.listeners.slice()) listener(event);
  }

  load(source) {
    let program;
    let vm;
    try {
      program = compile(source);
      vm = new VirtualMachine(program, { image: this.image });
    } catch (error) {
      const result = {
        evt: "compiled",
        ok: false,
        errors: [{
          line: error.line !== undefined ? error.line : null,
          column: error.column !== undefined ? error.column : null,
          msg: error.message
        }]
      };
      this.emit(result);
      return result;
    }

    if (this.scheduler) this.scheduler.stop();
    this._freeze();                      // a new program starts STOPPED
    this.vm = vm;
    this.scheduler = new ScanScheduler(this.vm, {
      clock: this.clock,
      binding: this.options.binding,
      io: this.options.io,
      cycleTimeMs: this.options.cycleTimeMs,
      budget: this.options.budget,
      watchdogSteps: this.options.watchdogSteps,
      statsIntervalMs: this.options.statsIntervalMs,
      beforeCycle: () => this._applyImageWrites(),
      onEvent: event => this._forward(event)
    });
    this.debugger = new Debugger(this.vm, this.scheduler);

    const result = {
      evt: "compiled",
      ok: true,
      errors: [],
      lines: this.debugger.statementLines,
      breakpoints: this.debugger.setBreakpoints(this.breakpointLines),
      watch: this.debugger.watchList(),
      pous: program.pous.map(p => ({ name: p.name, kind: p.kind })),
      tasks: program.tasks.map(t => ({ name: t.name, interval: t.interval, priority: t.priority, single: t.single !== null }))
    };
    this.emit(result);
    return result;
  }

  _forward(event) {
    this.emit(event);
    if (event.evt === "paused" || event.evt === "error") this.emitVars();
  }

  _loaded() {
    if (!this.scheduler) throw new Error("No program loaded");
  }

  run() { this._loaded(); this.scheduler.start(); }
  pause() { this._loaded(); this.scheduler.pause(); }
  stop() { this._loaded(); this.scheduler.stop(); }

  // mode "cold": defaults and initial values, PERSISTENT kept;
  // mode "warm": RETAIN and PERSISTENT kept.
  reset(mode) {
    this._loaded();
    this.scheduler.stop();
    this.vm.reset({ mode });
    this.emitVars();
  }

  step() { this._loaded(); this.debugger.stepInto(); }
  stepOver() { this._loaded(); this.debugger.stepOver(); }
  stepOut() { this._loaded(); this.debugger.stepOut(); }
  stepInstruction() { this._loaded(); this.debugger.stepInstruction(); }

  tick() {
    return this.scheduler ? this.scheduler.tick() : "empty";
  }

  setBreakpoints(lines) {
    this.breakpointLines = lines.slice();
    const armed = this.debugger ? this.debugger.setBreakpoints(lines) : [];
    this.emit({ evt: "breakpoints", lines: armed });
    return armed;
  }

  write(name, value) {
    this._loaded();
    this.debugger.write(name, value);
    this.emitVars();
  }

  // Display text of every watched scalar: { path: text }
  vars() {
    this._loaded();
    return this.debugger.snapshot();
  }

  // Raw value at a variable path.
  get(path) {
    this._loaded();
    return this.debugger.get(path);
  }

  emitVars() {
    if (this.debugger) this.emit({ evt: "vars", data: this.debugger.snapshot() });
  }

  // 16-bit words of area "I" | "Q" | "M" starting at word `start`.
  readImage(area, start, count) {
    return this.image.readWords(area, start, count);
  }

  // While a scan cycle is in progress, writes wait for the next cycle start
  // so the program sees a consistent image within one scan.
  writeImage(area, start, words) {
    this.image.readWords(area, start, words.length);
    if (this.scheduler && this.scheduler.cycleActive) this.pendingImage.push({ area, start, words: words.slice() });
    else this.image.writeWords(area, start, words);
  }

  _applyImageWrites() {
    const pending = this.pendingImage;
    this.pendingImage = [];
    for (const w of pending) this.image.writeWords(w.area, w.start, w.words);
  }

  info() {
    const reported = typeof this.options.info === "function" ? this.options.info() : null;
    return reported || { device: null, board: null };
  }

  getState() {
    if (!this.scheduler) return { state: "empty" };
    return {
      state: this.scheduler.state,
      line: this.debugger.currentLine,
      pc: this.scheduler.cycleActive ? this.vm.pc : null,
      pou: this.scheduler.cycleActive ? this.vm.currentPou : null,
      stack: this.scheduler.cycleActive ? this.vm.callStack() : [],
      breakpoints: this.debugger.breakpointLines,
      stats: Object.assign({}, this.scheduler.stats)
    };
  }
}

module.exports = { Runtime };
