// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// FB_UART_PORT: a serial port that never makes the scan wait (17.Peripheral
// As Function Block.md, B; 19.PLC SDK Plan.md, section 9, D1 / D4 / D5).
//
//   EN       BOOL    standard enable. The port is the block's only while it runs
//                    with EN = TRUE in every cycle of its task: EN = FALSE (or not
//                    calling the block) closes the port at the end of that cycle.
//   PORT     STRING  port name of the board, e.g. 'UART0', 'RS485_0'
//   BAUD     UDINT   0 = the device configuration's setting (default 115200)
//   TX       STRING  text to send
//   TX_TRIG  BOOL    rising edge: queue TX for sending
//   RX_MAX   INT     most characters taken into RX per scan (0 = 254)
//   OK       BOOL    the port is open and has no error
//   BUSY     BOOL    a TX is being sent
//   TX_DONE  BOOL    TRUE for one scan when a TX has been sent
//   RX_RDY   BOOL    TRUE for the scan in which new characters arrived in RX
//   RX       STRING  the characters received in that scan (kept until new ones arrive)
//   ERR      UINT    0, or a code of sdk/include/cq_err.h: 1 no PORT, 2 port not
//                    available (see the IDE console), 4 port used by another
//                    block, 10 send queue full, 3 / 14 receive error
//
// One character is one byte (codes 0..255).

const ERR = require("../errors");

const NAME = "FB_UART_PORT";
const RX_DEFAULT = 254;

const DEF = {
  inputs: { PORT: "STRING", BAUD: "UDINT", TX: "STRING", TX_TRIG: "BOOL", RX_MAX: "INT" },
  outputs: { OK: "BOOL", BUSY: "BOOL", TX_DONE: "BOOL", RX_RDY: "BOOL", RX: "STRING", ERR: "UINT" }
};

function factory(env) {
  return function () {
    return {
      kind: NAME,
      PORT: "", BAUD: 0, TX: "", TX_TRIG: false, RX_MAX: 0,
      OK: false, BUSY: false, TX_DONE: false, RX_RDY: false, RX: "", ERR: 0,
      _prevTrig: false,
      _sending: false,
      // Called by the peripheral manager when it takes the port back.
      _released() {
        this.OK = false;
        this.BUSY = false;
        this._sending = false;
      },
      execute() {
        this.TX_DONE = false;
        this.RX_RDY = false;
        const rising = Boolean(this.TX_TRIG) && !this._prevTrig;
        this._prevTrig = Boolean(this.TX_TRIG);

        const periph = env.periph();
        const port = String(this.PORT || "");
        const claimed = periph ? periph.uartClaim(this, port, Number(this.BAUD) || 0) : ERR.ENOTSUP;
        if (claimed !== ERR.OK) {
          this.OK = false;
          this.BUSY = false;
          this._sending = false;
          this.ERR = claimed;
          return;
        }

        let err = ERR.OK;
        const status = periph.uartStatus(this, port);
        if (status.err) err = status.err;
        if (this._sending && status.txPending === 0) {
          this._sending = false;
          this.TX_DONE = true;
        }
        if (rising) {
          const sent = periph.uartWrite(this, port, String(this.TX));
          if (sent === ERR.OK) this._sending = true;
          else err = sent;
        }
        this.BUSY = this._sending;

        const max = this.RX_MAX > 0 ? Math.min(this.RX_MAX, RX_DEFAULT) : RX_DEFAULT;
        const text = periph.uartRead(this, port, max);
        if (text.length > 0) {
          this.RX = text;
          this.RX_RDY = true;
        }
        this.ERR = err;
        this.OK = err === ERR.OK;
      }
    };
  };
}

module.exports = { NAME, DEF, factory,
  help: "Serial port (PORT, e.g. 'UART0'): a rising edge of TX_TRIG sends TX; received characters arrive in RX (RX_RDY). EN = FALSE closes the port." };
