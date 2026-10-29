// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// FB_MOCK_PERIPH_CHIPID: reads the chip's unique id on a rising edge of TRIG.
// The first peripheral block, moved out of the engine (engine-js/stdlib.js)
// into the SDK. It works with the SDK platform (cq.info().chipId) and with
// the older firmware natives (hal.chipId()), so programs keep running while
// the ESP32-S3 firmware moves onto the SDK.
//
//   ENABLE  BOOL    FALSE: outputs cleared
//   TRIG    BOOL    rising edge: read the id
//   OK      BOOL    the last read succeeded
//   DONE    BOOL    TRUE for the one scan in which a read succeeded
//   CHIP_ID STRING  hex text, e.g. "A1B2C3D4E5F6"
//   ERR     UINT    0, or an error code of sdk/include/cq_err.h (2 not supported, 3 I/O error)

const ERR = require("../errors");

const NAME = "FB_MOCK_PERIPH_CHIPID";

const DEF = {
  inputs: { ENABLE: "BOOL", TRIG: "BOOL" },
  outputs: { OK: "BOOL", DONE: "BOOL", CHIP_ID: "STRING", ERR: "UINT" }
};

// { ok, err, chipId } from whichever platform API exists.
function readChipId(env) {
  const cq = env.cq();
  if (cq && typeof cq.info === "function") {
    const info = cq.info();
    if (info && info.chipId) return { ok: true, err: ERR.OK, chipId: String(info.chipId) };
    return { ok: false, err: ERR.ENOTSUP, chipId: "" };
  }
  const hal = env.global("hal");
  if (hal && typeof hal.chipId === "function") return hal.chipId();
  return null;
}

function factory(env) {
  return function () {
    return {
      kind: NAME,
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

        let result;
        try {
          result = readChipId(env);
        } catch (_error) {
          this.OK = false;
          this.ERR = ERR.EIO;
          this.CHIP_ID = "";
          env.log(NAME + ": reading the chip id threw an error", "error");
          return;
        }
        if (result === null) {
          this.OK = false;
          this.ERR = ERR.ENOTSUP;
          this.CHIP_ID = "";
          env.log(NAME + ": no chip id on this platform", "warn");
          return;
        }

        if (result.ok) {
          this.OK = true;
          this.ERR = ERR.OK;
          this.CHIP_ID = String(result.chipId || "");
          this.DONE = true;
          env.log("Chip ID: " + this.CHIP_ID, "ok");
        } else {
          this.OK = false;
          this.ERR = Number(result.err !== undefined ? result.err : ERR.EIO) | 0;
          this.CHIP_ID = "";
          env.log(NAME + ": failed to read the chip id", "error");
        }
      }
    };
  };
}

module.exports = { NAME, DEF, factory, palette: false,
  help: "Test block (simulated peripheral) that reads the chip id." };
