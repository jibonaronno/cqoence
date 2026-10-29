// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// JSON message protocol between the Web IDE and the runtime (see spec §4).
// Transport-agnostic: the host passes incoming text to handle() and supplies
// send(text) for outgoing messages (WebSocket on device, direct call in a
// browser simulator).

const LIMITS = require("./limits");

const MAX_SOURCE_LENGTH = LIMITS.SOURCE_MAX_LENGTH;

const COMMANDS = {
  load(runtime, message) {
    if (typeof message.src !== "string") throw new Error("load needs a src string");
    if (message.src.length > MAX_SOURCE_LENGTH) throw new Error("Source too large");
    runtime.load(message.src);
  },
  bp(runtime, message) {
    if (!Array.isArray(message.lines)) throw new Error("bp needs a lines array");
    runtime.setBreakpoints(message.lines.filter(line => Number.isInteger(line) && line > 0));
  },
  run: runtime => runtime.run(),
  pause: runtime => runtime.pause(),
  stop: runtime => runtime.stop(),
  reset(runtime, message) {
    if (message.mode !== undefined && message.mode !== "cold" && message.mode !== "warm") {
      throw new Error("reset mode must be cold or warm");
    }
    runtime.reset(message.mode);
  },
  step: runtime => runtime.step(),
  stepOver: runtime => runtime.stepOver(),
  stepOut: runtime => runtime.stepOut(),
  stepInstruction: runtime => runtime.stepInstruction(),
  write(runtime, message) {
    if (typeof message.var !== "string") throw new Error("write needs a var name");
    runtime.write(message.var, message.value);
  },
  // What the host is: { device: { port, chip, chipId, ... }, board: <its
  // hardware model's IDE profile> } on an SDK target, { device: null } in the
  // IDE's simulator. The IDE asks once per connection (20.Hardware Models
  // Plan.md, M3).
  info(runtime) {
    runtime.emit(Object.assign({ evt: "info" }, runtime.info()));
  },
  state(runtime) {
    runtime.emit(Object.assign({ evt: "state" }, runtime.getState()));
  },
  vars(runtime) {
    runtime.emit({ evt: "vars", data: runtime.vars() });
  },
  imgRead(runtime, message) {
    checkArea(message);
    if (!Number.isInteger(message.count) || message.count < 1 || message.count > MAX_IMAGE_WORDS) {
      throw new Error(`imgRead count must be 1..${MAX_IMAGE_WORDS}`);
    }
    runtime.emit({ evt: "image", area: message.area, start: message.start,
      words: runtime.readImage(message.area, message.start, message.count) });
  },
  // PLC files (files.js): answered by fsList / fsData / fsWritten / fsRemoved /
  // fsInfo events, or { evt: "error", cmd, code, msg }, possibly later (async storage).
  fsList: runtime => runtime.files.list(),
  fsInfo: runtime => runtime.files.info(),
  fsRead: (runtime, message) => runtime.files.read(message),
  fsWrite: (runtime, message) => runtime.files.write(message),
  fsRemove: (runtime, message) => runtime.files.remove(message),
  imgWrite(runtime, message) {
    checkArea(message);
    const words = message.words;
    if (!Array.isArray(words) || words.length < 1 || words.length > MAX_IMAGE_WORDS ||
        !words.every(w => Number.isInteger(w) && w >= -32768 && w <= 65535)) {
      throw new Error(`imgWrite needs 1..${MAX_IMAGE_WORDS} integer words`);
    }
    runtime.writeImage(message.area, message.start, words);
  }
};

const MAX_IMAGE_WORDS = 125;   // same as one Modbus read

function checkArea(message) {
  if (message.area !== "I" && message.area !== "Q" && message.area !== "M") throw new Error("area must be I, Q or M");
  if (!Number.isInteger(message.start) || message.start < 0) throw new Error("start must be a word number >= 0");
}

class Protocol {
  constructor(runtime, send) {
    this.runtime = runtime;
    this.send = event => send(JSON.stringify(event));
    runtime.onEvent = this.send;
  }

  handle(text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch (error) {
      this.send({ evt: "error", msg: "Invalid JSON" });
      return;
    }
    if (!message || typeof message !== "object" ||
        !Object.prototype.hasOwnProperty.call(COMMANDS, message.cmd)) {
      this.send({ evt: "error", msg: "Unknown command" });
      return;
    }
    try {
      COMMANDS[message.cmd](this.runtime, message);
    } catch (error) {
      this.send({ evt: "error", cmd: message.cmd, msg: error.message });
    }
  }
}

module.exports = { Protocol, MAX_SOURCE_LENGTH };
