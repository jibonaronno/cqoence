// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// FB_RGB_LED: a WS2812-type RGB LED (e.g. the DevKitC-1's on-board LED, RGB0
// of HLPD-V1). Such an LED needs a timed data stream, not an on/off level, so
// it cannot be a digital output: the port sends the colour in the background
// (the ESP32-S3's RMT), only when it changes.
//
//   EN    BOOL    standard enable. The LED shows R, G, B while the block runs
//                 with EN = TRUE in every cycle of its task; EN = FALSE (or not
//                 calling the block), STOP, a PLC error and a new program
//                 switch it off at the end of that cycle. EN := blink blinks it.
//   LED   STRING  the board's RGB LED line, e.g. 'RGB0' ('' = the first one)
//   R, G, B USINT 0..255
//   OK    BOOL    the colour is set
//   ERR   UINT    0, or a code of sdk/include/cq_err.h: 2 no such LED on this device,
//                 4 the LED is used by another block

const ERR = require("../errors");

const NAME = "FB_RGB_LED";

const DEF = {
  inputs: { LED: "STRING", R: "USINT", G: "USINT", B: "USINT" },
  outputs: { OK: "BOOL", ERR: "UINT" }
};

function factory(env) {
  return function () {
    return {
      kind: NAME,
      LED: "", R: 0, G: 0, B: 0,
      OK: false, ERR: 0,
      _released() {
        this.OK = false;
      },
      execute() {
        const periph = env.periph();
        const err = periph ? periph.rgbSet(this, String(this.LED || ""), this.R, this.G, this.B) : ERR.ENOTSUP;
        this.ERR = err;
        this.OK = err === ERR.OK;
      }
    };
  };
}

module.exports = { NAME, DEF, factory,
  help: "RGB LED (WS2812 type, LED e.g. 'RGB0'): shows colour R, G, B (0..255) while the block runs with EN = TRUE; EN = FALSE switches it off." };
