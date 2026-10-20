"use strict";

/**
 * platform/mock-driver.js
 *
 * PC-side fake GPIO driver used to test the ST engine without hardware.
 * Implements the same surface the real driver must expose:
 *
 *     read(channel)          -> current value of that channel
 *     write(channel, value)  -> set that channel
 *
 * Anything beyond read/write (log, stubbing, assertions, virtual time) is a
 * test convenience and is NOT part of the driver contract, so swapping in a
 * real driver later requires no change to platform/io-binding.js.
 *
 * This file lives outside engine-js on purpose: the engine core stays free of
 * OS and hardware knowledge.
 */

const INPUT = "input";
const OUTPUT = "output";

class MockDriver {
  /**
   * @param {object}  [initial]            Initial channel values, e.g. { BUTTON: false, GPIO_4: false }
   * @param {object}  [options]
   * @param {boolean} [options.strict]     Throw on unknown channels instead of returning undefined.
   * @param {object}  [options.directions] Per-channel direction map, e.g. { BUTTON: "input" }.
   * @param {number}  [options.maxLog]     Cap on retained log entries (default 10000).
   */
  constructor(initial = {}, options = {}) {
    this.strict = Boolean(options.strict);
    this.maxLog = Number.isFinite(options.maxLog) ? options.maxLog : 10000;

    this.pins = { ...initial };
    this.directions = { ...(options.directions || {}) };

    this.log = [];          // { t, dir, channel, value }
    this.writeCount = 0;
    this.readCount = 0;
    this.time = 0;          // virtual tick, advanced by tick()/advance()

    this._stubs = new Map();   // channel -> () => value
    this._faults = new Map();  // channel -> Error to throw
    this._watchers = new Map();// channel -> Set<fn>
  }

  // ---------------------------------------------------------------- driver API

  read(channel) {
    this._assertKnown(channel, "read");

    if (this._faults.has(channel)) {
      throw this._faults.get(channel);
    }

    const value = this._stubs.has(channel)
      ? this._stubs.get(channel)(this.time, channel)
      : this.pins[channel];

    this.readCount++;
    this._record("read", channel, value);
    return value;
  }

  write(channel, value) {
    this._assertKnown(channel, "write");

    if (this.directions[channel] === INPUT) {
      throw new Error(`Cannot write to input channel: ${channel}`);
    }
    if (this._faults.has(channel)) {
      throw this._faults.get(channel);
    }

    const previous = this.pins[channel];
    this.pins[channel] = value;
    this.writeCount++;
    this._record("write", channel, value);

    if (previous !== value) {
      this._notify(channel, value, previous);
    }
    return value;
  }

  // ------------------------------------------------------------ channel setup

  /** Declare a channel up front; required when strict mode is on. */
  define(channel, direction = OUTPUT, initial = false) {
    if (direction !== INPUT && direction !== OUTPUT) {
      throw new Error(`Invalid direction for ${channel}: ${direction}`);
    }
    this.directions[channel] = direction;
    if (!Object.prototype.hasOwnProperty.call(this.pins, channel)) {
      this.pins[channel] = initial;
    }
    return this;
  }

  defineInputs(map) {
    for (const [channel, initial] of Object.entries(map)) {
      this.define(channel, INPUT, initial);
    }
    return this;
  }

  defineOutputs(map) {
    for (const [channel, initial] of Object.entries(map)) {
      this.define(channel, OUTPUT, initial);
    }
    return this;
  }

  // -------------------------------------------------- test-side manipulation

  /** Force an input value as if the hardware had changed, bypassing direction checks. */
  setInput(channel, value) {
    this._assertKnown(channel, "setInput");
    const previous = this.pins[channel];
    this.pins[channel] = value;
    this._record("input", channel, value);
    if (previous !== value) this._notify(channel, value, previous);
    return this;
  }

  setInputs(map) {
    for (const [channel, value] of Object.entries(map)) this.setInput(channel, value);
    return this;
  }

  /** Produce a value from a function of virtual time, e.g. a square wave. */
  stub(channel, fn) {
    if (typeof fn !== "function") throw new Error("stub() requires a function");
    this._stubs.set(channel, fn);
    return this;
  }

  clearStub(channel) {
    this._stubs.delete(channel);
    return this;
  }

  /** Make a channel throw, to test error paths in the scan loop. */
  fail(channel, message = `I/O failure on ${channel}`) {
    this._faults.set(channel, new Error(message));
    return this;
  }

  clearFault(channel) {
    this._faults.delete(channel);
    return this;
  }

  /** Call fn(value, previous, channel) whenever a channel changes. */
  watch(channel, fn) {
    if (!this._watchers.has(channel)) this._watchers.set(channel, new Set());
    this._watchers.get(channel).add(fn);
    return () => this._watchers.get(channel).delete(fn);
  }

  /** Convenience square-wave input: toggles every halfPeriod ticks of virtual time. */
  square(channel, halfPeriod) {
    if (!(halfPeriod > 0)) throw new Error("halfPeriod must be positive");
    return this.stub(channel, t => Math.floor(t / halfPeriod) % 2 === 1);
  }

  // ---------------------------------------------------------- virtual time

  /** Advance virtual time; pair with vm.scan(io, { now: driver.time }). */
  advance(ms) {
    if (!Number.isFinite(ms) || ms < 0) throw new Error("advance() needs a non-negative number");
    this.time += ms;
    return this.time;
  }

  tick(ms = 1) {
    return this.advance(ms);
  }

  /** A clock function suitable for createScanner({ clock }). */
  clock() {
    return this.time;
  }

  // --------------------------------------------------------------- inspection

  get(channel) {
    return this.pins[channel];
  }

  snapshot() {
    return { ...this.pins };
  }

  writesTo(channel) {
    return this.log.filter(entry => entry.dir === "write" && entry.channel === channel);
  }

  /** Values a channel passed through, with consecutive duplicates collapsed. */
  history(channel) {
    const values = this.log
      .filter(entry => entry.channel === channel && entry.dir !== "read")
      .map(entry => entry.value);
    return values.filter((value, n) => n === 0 || value !== values[n - 1]);
  }

  /** Count of rising edges observed on a channel, useful for pulse assertions. */
  edges(channel) {
    const values = this.history(channel);
    let count = 0;
    for (let n = 1; n < values.length; n++) {
      if (values[n] && !values[n - 1]) count++;
    }
    return count;
  }

  clearLog() {
    this.log = [];
    this.readCount = 0;
    this.writeCount = 0;
    return this;
  }

  reset(initial = {}) {
    this.pins = { ...initial };
    this.time = 0;
    this._stubs.clear();
    this._faults.clear();
    this.clearLog();
    return this;
  }

  toString() {
    const pins = Object.entries(this.pins)
      .map(([channel, value]) => `${channel}=${value}`)
      .join(" ");
    return `MockDriver(t=${this.time}) ${pins}`;
  }

  // ----------------------------------------------------------------- internals

  _assertKnown(channel, operation) {
    if (typeof channel !== "string" || channel.length === 0) {
      throw new Error(`${operation}() requires a channel name`);
    }
    if (
      this.strict &&
      !Object.prototype.hasOwnProperty.call(this.pins, channel) &&
      !this._stubs.has(channel)
    ) {
      throw new Error(`Unknown channel: ${channel}`);
    }
  }

  _record(dir, channel, value) {
    if (this.maxLog === 0) return;
    this.log.push({ t: this.time, dir, channel, value });
    if (this.log.length > this.maxLog) this.log.shift();
  }

  _notify(channel, value, previous) {
    const watchers = this._watchers.get(channel);
    if (!watchers) return;
    for (const fn of watchers) fn(value, previous, channel);
  }
}

module.exports = { MockDriver, INPUT, OUTPUT };
