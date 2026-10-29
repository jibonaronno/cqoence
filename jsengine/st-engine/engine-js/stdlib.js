// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Time is always milliseconds. T#1s -> 1000.

const types = require("./types");

function makeTimer(kind) {
  return {
    kind,
    IN: false, PT: 0, Q: false, ET: 0,
    _running: false, _start: 0, _prevIn: false,

    execute(now) {
      const rising = this.IN && !this._prevIn;
      const falling = !this.IN && this._prevIn;
      this._prevIn = this.IN;

      if (kind === "TON") {
        if (this.IN) {
          if (!this._running) { this._running = true; this._start = now; }
          this.ET = Math.min(now - this._start, this.PT);
          this.Q = this.ET >= this.PT;
        } else {
          this._running = false; this.ET = 0; this.Q = false;
        }
        return;
      }

      if (kind === "TOF") {
        if (this.IN) {
          this._running = false; this.ET = 0; this.Q = true;
        } else {
          if (falling) { this._running = true; this._start = now; }
          if (this._running) {
            this.ET = Math.min(now - this._start, this.PT);
            this.Q = this.ET < this.PT;
          } else {
            this.Q = false;
          }
        }
        return;
      }

      if (kind === "TP") {          // single pulse of length PT
        if (rising && !this._running) { this._running = true; this._start = now; }
        if (this._running) {
          this.ET = Math.min(now - this._start, this.PT);
          this.Q = this.ET < this.PT;
          if (this.ET >= this.PT) this._running = false;
        } else {
          this.Q = false;
          if (!this.IN) this.ET = 0;
        }
      }
    }
  };
}

function makeTrigger(kind) {
  return {
    kind, CLK: false, Q: false, _prev: false,
    execute() {
      this.Q = kind === "R_TRIG" ? (this.CLK && !this._prev)
                                 : (!this.CLK && this._prev);
      this._prev = this.CLK;
    }
  };
}

const CV_MAX = 32767;      // CV is INT
const CV_MIN = -32768;

function makeCounter(kind) {
  const counter = { kind, PV: 0, CV: 0, _prevUp: false, _prevDown: false };
  if (kind === "CTU" || kind === "CTUD") Object.assign(counter, { CU: false, R: false });
  if (kind === "CTD" || kind === "CTUD") Object.assign(counter, { CD: false, LD: false });
  if (kind === "CTUD") Object.assign(counter, { QU: false, QD: false });
  else counter.Q = false;

  counter.execute = function () {
    const up = Boolean(this.CU) && !this._prevUp;
    const down = Boolean(this.CD) && !this._prevDown;
    this._prevUp = Boolean(this.CU);
    this._prevDown = Boolean(this.CD);

    if (kind === "CTU") {
      if (this.R) this.CV = 0;
      else if (up && this.CV < CV_MAX) this.CV++;
      this.Q = this.CV >= this.PV;
    } else if (kind === "CTD") {
      if (this.LD) this.CV = this.PV;
      else if (down && this.CV > CV_MIN) this.CV--;
      this.Q = this.CV <= 0;
    } else {
      if (this.R) this.CV = 0;
      else if (this.LD) this.CV = this.PV;
      else if (!(up && down)) {
        if (up && this.CV < CV_MAX) this.CV++;
        else if (down && this.CV > CV_MIN) this.CV--;
      }
      this.QU = this.CV >= this.PV;
      this.QD = this.CV <= 0;
    }
  };
  return counter;
}

function makeBistable(kind) {
  if (kind === "SR") {
    return {
      kind, S1: false, R: false, Q1: false,
      execute() { this.Q1 = this.S1 || (!this.R && this.Q1); }     // set dominant
    };
  }
  return {
    kind, S: false, R1: false, Q1: false,
    execute() { this.Q1 = !this.R1 && (this.S || this.Q1); }       // reset dominant
  };
}

const TIMER = { inputs: { IN: "BOOL", PT: "TIME" }, outputs: { Q: "BOOL", ET: "TIME" } };
const TRIGGER = { inputs: { CLK: "BOOL" }, outputs: { Q: "BOOL" } };

// Interface of each standard function block (IEC 61131-3 table 43-46).
const FB_DEFS = {
  TON: TIMER, TOF: TIMER, TP: TIMER,
  R_TRIG: TRIGGER, F_TRIG: TRIGGER,
  CTU: { inputs: { CU: "BOOL", R: "BOOL", PV: "INT" }, outputs: { Q: "BOOL", CV: "INT" } },
  CTD: { inputs: { CD: "BOOL", LD: "BOOL", PV: "INT" }, outputs: { Q: "BOOL", CV: "INT" } },
  CTUD: {
    inputs: { CU: "BOOL", CD: "BOOL", R: "BOOL", LD: "BOOL", PV: "INT" },
    outputs: { QU: "BOOL", QD: "BOOL", CV: "INT" }
  },
  SR: { inputs: { S1: "BOOL", R: "BOOL" }, outputs: { Q1: "BOOL" } },
  RS: { inputs: { S: "BOOL", R1: "BOOL" }, outputs: { Q1: "BOOL" } }
};

const FACTORIES = {
  TON: () => makeTimer("TON"),
  TOF: () => makeTimer("TOF"),
  TP: () => makeTimer("TP"),
  R_TRIG: () => makeTrigger("R_TRIG"),
  F_TRIG: () => makeTrigger("F_TRIG"),
  CTU: () => makeCounter("CTU"),
  CTD: () => makeCounter("CTD"),
  CTUD: () => makeCounter("CTUD"),
  SR: () => makeBistable("SR"),
  RS: () => makeBistable("RS")
};

// The IEC 61131-3 blocks above; register() cannot replace them.
const STANDARD = Object.keys(FB_DEFS);

function isFunctionBlock(type) {
  return Object.prototype.hasOwnProperty.call(FB_DEFS, type);
}

// Every instance also has the IEC 61131-3 execution control pair EN / ENO.
// The compiler guards the call with EN; CALL_STD sets ENO before execute().
const EN_ENO = { inputs: { EN: "BOOL" }, outputs: { ENO: "BOOL" } };

function instantiate(type) {
  if (!isFunctionBlock(type)) throw new Error(`Unknown function block: ${type}`);
  const instance = FACTORIES[type]();
  instance.EN = true;
  instance.ENO = true;
  return instance;
}

// Type of a field, or null; `direction` limits to "inputs" or "outputs".
// EN / ENO are not listed by fieldNames (they stay out of the watch).
function fieldType(type, field, direction) {
  const def = FB_DEFS[type];
  for (const group of direction ? [direction] : ["inputs", "outputs"]) {
    if (Object.prototype.hasOwnProperty.call(EN_ENO[group], field)) return EN_ENO[group][field];
  }
  for (const group of direction ? [direction] : ["inputs", "outputs"]) {
    if (Object.prototype.hasOwnProperty.call(def[group], field)) return def[group][field];
  }
  return null;
}

function fieldNames(type) {
  return Object.keys(FB_DEFS[type].inputs).concat(Object.keys(FB_DEFS[type].outputs));
}

// Add a function block that the engine does not define itself, e.g. the
// peripheral and communication blocks of the CQOENCE SDK (sdk/js/fb). Hosts
// call it before compiling, in the IDE and on the device alike, so both know
// the block. def: { inputs: { NAME: "TYPE" }, outputs: { ... } } with
// elementary types; factory() returns a fresh instance with those fields and
// execute(now). Registering the same name again replaces the earlier block.
function register(name, def, factory) {
  const type = String(name);
  if (!/^[A-Z_][A-Z0-9_]*$/.test(type)) throw new Error(`Function block name must be upper-case: ${type}`);
  if (STANDARD.indexOf(type) >= 0) throw new Error(`${type} is a standard function block`);
  if (!def || typeof def.inputs !== "object" || typeof def.outputs !== "object") {
    throw new Error(`${type}: definition needs inputs and outputs`);
  }
  if (typeof factory !== "function") throw new Error(`${type}: factory must be a function`);
  const checked = { inputs: {}, outputs: {} };
  for (const group of ["inputs", "outputs"]) {
    for (const field of Object.keys(def[group])) {
      const ft = types.canonicalType(def[group][field]);
      if (!/^[A-Z_][A-Z0-9_]*$/.test(field)) throw new Error(`${type}.${field}: field names must be upper-case`);
      if (!types.isElementaryType(ft)) throw new Error(`${type}.${field}: ${def[group][field]} is not an elementary type`);
      if (field === "EN" || field === "ENO" || (group === "outputs" && Object.prototype.hasOwnProperty.call(checked.inputs, field))) {
        throw new Error(`${type}.${field}: duplicate or reserved field`);
      }
      checked[group][field] = ft;
    }
  }
  FB_DEFS[type] = checked;
  FACTORIES[type] = factory;
}

function isStandard(type) {
  return STANDARD.indexOf(type) >= 0;
}

module.exports = { FB_DEFS, isFunctionBlock, isStandard, instantiate, fieldType, fieldNames, register };
