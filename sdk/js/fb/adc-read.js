// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// FB_ADC_READ: the value of an analog input, scaled (17.Peripheral As Function
// Block.md, A; 19.PLC SDK Plan.md, section 9). The raw value is the one the
// last input scan read (the same as the channel's %IW word), so the block
// never waits for the converter.
//
//   EN           BOOL   standard enable: FALSE = the block does not run, ENO = FALSE
//   CH           INT    analog input number: 0 = AI0
//   SCALE_GAIN   REAL   VALUE = RAW * SCALE_GAIN + SCALE_OFFSET (default 1.0)
//   SCALE_OFFSET REAL   (default 0.0)
//   OK           BOOL   the read succeeded
//   VALID        BOOL   RAW and VALUE hold a value of this scan
//   RAW          DINT   converter value (0..4095 on the ESP32-S3)
//   VALUE        REAL   scaled value
//   ERR          UINT   0, or a code of sdk/include/cq_err.h (1 no such channel, 2 not supported)

const ERR = require("../errors");

const NAME = "FB_ADC_READ";

const DEF = {
  inputs: { CH: "INT", SCALE_GAIN: "REAL", SCALE_OFFSET: "REAL" },
  outputs: { OK: "BOOL", VALID: "BOOL", RAW: "DINT", VALUE: "REAL", ERR: "UINT" }
};

function factory(env) {
  return function () {
    return {
      kind: NAME,
      CH: 0, SCALE_GAIN: 1.0, SCALE_OFFSET: 0.0,
      OK: false, VALID: false, RAW: 0, VALUE: 0.0, ERR: 0,
      execute() {
        const periph = env.periph();
        let result;
        if (!periph) {
          result = { err: ERR.ENOTSUP, raw: 0 };
        } else {
          try {
            result = periph.adcRead(this.CH);
          } catch (_error) {
            result = { err: ERR.EIO, raw: 0 };
          }
        }
        this.ERR = result.err;
        this.OK = result.err === ERR.OK;
        this.VALID = this.OK;
        if (this.OK) {
          this.RAW = result.raw | 0;
          this.VALUE = this.RAW * Number(this.SCALE_GAIN) + Number(this.SCALE_OFFSET);
        }
      }
    };
  };
}

module.exports = { NAME, DEF, factory,
  help: "Reads analog input AI<CH> (the value of the last input scan) and scales it: VALUE = RAW * SCALE_GAIN + SCALE_OFFSET." };
