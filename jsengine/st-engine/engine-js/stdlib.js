// Time is always milliseconds. T#1s -> 1000.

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

function emitRuntimeLog(msg, level) {
  const text = String(msg);
  if (typeof net !== "undefined" && net && typeof net.send === "function") {
    try {
      net.send(JSON.stringify({ evt: "log", level: level || "ok", msg: text }));
      return;
    } catch (_error) {
      // Fall back to print when protocol transport is unavailable.
    }
  }
  if (typeof print === "function") print(text);
}

function makeMockPeriphChipId() {
  return {
    kind: "FB_MOCK_PERIPH_CHIPID",
    ENABLE: false, TRIG: false,
    OK: false, DONE: false, CHIP_ID: "", ERR: 0,
    _prevTrig: false,
    execute() {
      this.DONE = false;
      if (!this.ENABLE) {
        this.OK = false;
        this.ERR = 0;
        this.CHIP_ID = "";
        this._prevTrig = Boolean(this.TRIG);
        return;
      }

      const rising = Boolean(this.TRIG) && !this._prevTrig;
      this._prevTrig = Boolean(this.TRIG);
      if (!rising) return;

      if (typeof hal === "undefined" || !hal || typeof hal.chipId !== "function") {
        this.OK = false;
        this.ERR = 2;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: hal.chipId() is unavailable", "warn");
        return;
      }

      let result;
      try {
        result = hal.chipId();
      } catch (_error) {
        this.OK = false;
        this.ERR = 3;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: hal.chipId() threw an error", "error");
        return;
      }

      if (result && result.ok) {
        this.OK = true;
        this.ERR = 0;
        this.CHIP_ID = String(result.chipId || "");
        this.DONE = true;
        emitRuntimeLog("Mock peripheral chip ID: " + this.CHIP_ID, "ok");
      } else {
        this.OK = false;
        this.ERR = Number(result && result.err !== undefined ? result.err : 3) | 0;
        this.CHIP_ID = "";
        emitRuntimeLog("FB_MOCK_PERIPH_CHIPID: failed to read chip ID", "error");
      }
    }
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
  RS: { inputs: { S: "BOOL", R1: "BOOL" }, outputs: { Q1: "BOOL" } },
  FB_MOCK_PERIPH_CHIPID: {
    inputs: { ENABLE: "BOOL", TRIG: "BOOL" },
    outputs: { OK: "BOOL", DONE: "BOOL", CHIP_ID: "STRING", ERR: "UINT" }
  }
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
  RS: () => makeBistable("RS"),
  FB_MOCK_PERIPH_CHIPID: () => makeMockPeriphChipId()
};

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

module.exports = { FB_DEFS, isFunctionBlock, instantiate, fieldType, fieldNames };
