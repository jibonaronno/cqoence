// PLC scan cycle: read inputs -> execute due tasks -> write outputs.
// The host calls tick() often (e.g. every 1 ms); execution is sliced into
// `budget` instructions per tick so networking and watchdogs keep running.
// Tasks: INTERVAL tasks run when their period has elapsed, tasks without
// INTERVAL run every `cycleTimeMs`, SINGLE tasks on a rising edge of their
// BOOL global. Due tasks run in priority order within one cycle
// (non-preemptive). Time is injected through `clock`.

const { MAX_STEPS } = require("./vm");

class ScanScheduler {
  constructor(vm, options = {}) {
    if (typeof options.clock !== "function") throw new Error("ScanScheduler needs a clock()");
    this.vm = vm;
    this.clock = options.clock;
    this.binding = options.binding || null;       // { sample(): io, commit(io) }
    this.io = options.io || {};
    this.cycleTimeMs = options.cycleTimeMs !== undefined ? options.cycleTimeMs : 100;
    this.budget = options.budget !== undefined ? options.budget : 2000;
    this.watchdogSteps = options.watchdogSteps !== undefined ? options.watchdogSteps : MAX_STEPS;
    this.statsIntervalMs = options.statsIntervalMs || 0;   // 0 = a cycle event every cycle
    this.beforeCycle = options.beforeCycle || null;       // host hook, runs before inputs are read
    this.onEvent = options.onEvent || null;

    this.state = "stopped";        // stopped | running | paused | error
    this.cycleActive = false;
    this.lastStart = -Infinity;
    this.lastStatsEmit = -Infinity;
    this.period = this.cycleTimeMs;
    this.taskState = vm.program.tasks.map(() => ({ last: -Infinity, level: false }));
    this.stats = { cycles: 0, lastMs: 0, maxMs: 0, lastSteps: 0, overruns: 0 };
  }

  emit(event) {
    if (this.onEvent) this.onEvent(event);
  }

  start() {
    if (this.state === "running") return;
    this.state = "running";
    this.emit({ evt: "running" });
  }

  // From stopped/error this enters paused between cycles, so stepping can begin.
  pause() {
    if (this.state === "paused") return;
    if (this.state === "running" && this.cycleActive) {
      this.vm.pauseRequested = true;
      this.vm.pauseDepth = Infinity;
    } else {
      this._paused("pause");
    }
  }

  stop() {
    this.state = "stopped";
    this.cycleActive = false;
    this.vm.pauseRequested = false;
    this.vm.pauseDepth = Infinity;
    this.emit({ evt: "stopped" });
  }

  tick() {
    if (this.state !== "running") return this.state;

    if (!this.cycleActive) {
      const now = this.clock();
      const stubs = this._dueStubs(now);
      if (!stubs || !this._beginCycle(now, stubs)) return this.state;
    }

    const result = this._run(this.budget);
    if (!result) return this.state;
    if (result.status === "paused") {
      this._paused(result.reason === "breakpoint" ? "breakpoint" : "pause");
    } else if (result.status === "halted" && this._endCycle() && this.vm.pauseRequested) {
      this.vm.pauseRequested = false;
      this._paused("pause");
    }
    return this.state;
  }

  // Debug stepping while paused. mode: "into" | "over" | "out" |
  // "instruction" | "cycle". A step that runs off the end of the cycle
  // continues into the next cycle (all tasks) and stops at its first statement.
  advance(mode) {
    if (this.state !== "paused") throw new Error(`Cannot step while ${this.state}`);
    const fresh = !this.cycleActive;
    if (fresh && !this._beginCycle(this.clock(), this.vm.allStubs())) return;

    if (mode === "instruction") {
      try {
        this.vm.step();
      } catch (error) {
        this._fail(error);
        return;
      }
      if (this.vm.halted && !this._endCycle()) return;
      this._paused("step");
      return;
    }

    const depth = this.vm.depth;
    if (mode === "out" && (fresh || depth <= 1)) mode = "cycle";
    if (fresh && mode === "over") mode = "into";
    this.vm.pauseRequested = mode !== "cycle";
    this.vm.pauseDepth = mode === "over" ? Math.max(depth, 1) : mode === "out" ? depth - 1 : Infinity;
    let crossedCycle = false;
    for (;;) {
      const result = this._run(Infinity);
      if (!result) return;
      if (result.status === "paused") {
        this._paused(result.reason === "breakpoint" ? "breakpoint" : "step");
        return;
      }
      if (!this._endCycle()) return;
      if (mode === "cycle" || crossedCycle) {
        this.vm.pauseRequested = false;
        this.vm.pauseDepth = Infinity;
        this._paused("step");
        return;
      }
      crossedCycle = true;
      this.vm.pauseDepth = Infinity;
      if (!this._beginCycle(this.clock(), this.vm.allStubs())) return;
    }
  }

  // Stubs of the tasks due at `now`, in priority order, or null.
  _dueStubs(now) {
    const stubs = [];
    let period = Infinity;
    this.vm.program.tasks.forEach((task, i) => {
      const state = this.taskState[i];
      let due;
      if (task.single !== null) {
        const level = Boolean(this.vm.globals[task.single]);
        due = level && !state.level;
        state.level = level;
      } else {
        const interval = task.interval || this.cycleTimeMs;
        due = now - state.last >= interval;
        if (due) {
          state.last = now - state.last < 2 * interval ? state.last + interval : now;
          period = Math.min(period, interval);
        }
      }
      if (due) stubs.push.apply(stubs, task.stubs);
    });
    this.period = period === Infinity ? this.cycleTimeMs : period;
    return stubs.length > 0 ? stubs : null;
  }

  _beginCycle(now, stubs) {
    try {
      this.lastStart = now;
      this.vm.now = now;
      if (this.beforeCycle) this.beforeCycle();
      if (this.binding) this.io = this.binding.sample();
      this.vm.readInputs(this.io);
      this.vm.startCycle(stubs);
      this.cycleActive = true;
      this.cycleDebugged = false;
      return true;
    } catch (error) {
      this._fail(error);
      return false;
    }
  }

  _endCycle() {
    try {
      this.vm.writeOutputs(this.io);
      if (this.binding) this.binding.commit(this.io);
    } catch (error) {
      this._fail(error);
      return false;
    }
    this.cycleActive = false;

    const elapsed = this.clock() - this.lastStart;
    // Time spent halted in the debugger is not execution time.
    const timed = !this.cycleDebugged;
    const overrun = timed && elapsed > this.period;
    this.stats.cycles++;
    this.stats.lastSteps = this.vm.steps;
    if (timed) {
      this.stats.lastMs = elapsed;
      if (elapsed > this.stats.maxMs) this.stats.maxMs = elapsed;
    }
    if (overrun) this.stats.overruns++;
    const now = this.lastStart + elapsed;
    if (this.state !== "running" || now - this.lastStatsEmit >= this.statsIntervalMs) {
      this.lastStatsEmit = now;
      this.emit({
        evt: "cycle", n: this.stats.cycles, timeMs: this.stats.lastMs, maxMs: this.stats.maxMs,
        steps: this.vm.steps, overrun, overruns: this.stats.overruns, debugged: !timed
      });
    }
    return true;
  }

  _run(budget) {
    try {
      return this.vm.run({ budget, maxSteps: this.watchdogSteps });
    } catch (error) {
      this._fail(error);
      return null;
    }
  }

  _paused(reason) {
    this.state = "paused";
    if (this.cycleActive) this.cycleDebugged = true;
    this.emit({
      evt: "paused",
      reason,
      line: this.cycleActive ? this.vm.currentLine : null,
      pc: this.cycleActive ? this.vm.pc : null,
      pou: this.cycleActive ? this.vm.currentPou : null,
      stack: this.cycleActive ? this.vm.callStack() : []
    });
  }

  _fail(error) {
    this.state = "error";
    this.cycleActive = false;
    this.vm.pauseRequested = false;
    this.vm.pauseDepth = Infinity;
    this.emit({
      evt: "error",
      msg: error && error.message ? error.message : String(error),
      line: this.vm.lineAt(this.vm.lastPc),
      pou: this.vm.currentPou
    });
  }
}

module.exports = { ScanScheduler };
