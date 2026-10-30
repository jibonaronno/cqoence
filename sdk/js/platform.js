// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// PAL-JS: builds the engine's Runtime and Protocol on top of the `cq` object
// that the CQ core (sdk/core, C) gives every target. The engine never sees
// `cq`; this file is the only JavaScript that does.
//
// The `cq` object (ABI 1; the C core builds it from sdk/include/cq_port.h):
//
//   cq.abi                 1
//   cq.millis()            monotonic milliseconds
//   cq.send(text)          one JSON message to the IDE
//   cq.info()              { port, chip, chipId, cpuMhz, psramBytes, flashBytes }
//   cq.board               this hardware model's IDE profile (from its board table)
//   cq.io.scanIn(bytes)    fill the %I bytes (Uint8Array) from the inputs: one call per scan
//   cq.io.scanOut(bytes)   drive the outputs from the %Q bytes: one call per scan
//   cq.io.safe()           every output to its `safe` value from board.json
//   cq.fs                  optional file store, the adapter of platform/STORAGE.md
//   cq.periph              optional peripherals for the SDK's blocks (sdk/js/periph.js)
//   cq.netcfg, cq.restart  optional: the NVRAM copy of the network settings, a restart
//
// What the platform does with it:
//   - the scan reads inputs into %I before the program and writes %Q to the
//     outputs after it (IEC 61131-3 Ed.2 2.4.1.1), through the scheduler's
//     binding hooks;
//   - outputs go safe at start-up, on STOP and on a PLC error;
//   - the SDK function blocks (sdk/js/fb) are registered before any compile;
//   - the device configuration (device-config.json, sdk/js/settings.js) is
//     loaded at start-up and edited by the IDE (cfgGet, cfgSet, cfgReset).

const fb = require("./fb/index");
const periphLib = require("./periph");
const settingsLib = require("./settings");

const DEFAULTS = {
  cycleTimeMs: 100,
  budget: 2000,
  statsIntervalMs: 500
};

function need(cq, path) {
  let value = cq;
  for (const part of path.split(".")) {
    value = value ? value[part] : undefined;
  }
  if (typeof value !== "function") throw new Error("cq." + path + "() is missing");
}

// engine: the STEngine object (the bundle global, or engine-js/index.js in Node).
// cq: the platform object above.
// options: Runtime options to override DEFAULTS (cycleTimeMs, budget, ...),
//          plus `send` to replace cq.send (tests).
function createPlatform(engine, cq, options) {
  const opts = options || {};
  if (!engine || !engine.Runtime || !engine.Protocol) throw new Error("createPlatform needs the STEngine object");
  if (!cq) throw new Error("createPlatform needs the cq object");
  need(cq, "millis");
  if (!opts.send) need(cq, "send");
  const io = cq.io || null;
  if (io) {
    need(cq, "io.scanIn");
    need(cq, "io.scanOut");
    need(cq, "io.safe");
  }

  const send = opts.send || cq.send;
  const log = (msg, level) => send(JSON.stringify({ evt: "log", level: level || "ok", msg: String(msg) }));
  let runtime = null;
  const settings = settingsLib.createSettings(cq, cq.board || null, event => send(JSON.stringify(event)), log);
  const periph = cq.periph ? periphLib.createPeriph(cq.periph, {
    vm: () => (runtime ? runtime.vm : null),
    serial: opts.serial || settings.serial,
    unavailable: settings.unavailable,
    log
  }) : null;
  fb.install(engine.stdlib, { cq, log, periph });
  periphLib.setActive(periph);

  // Hardware I/O around every scan. sample() runs after the queued image
  // writes of the IDE / Modbus and before the program; the empty object is
  // the scheduler's named-I/O map, unused on the SDK targets.
  // Peripheral leases end with the cycle (periph.js, the scan lease).
  const binding = io || periph ? {
    sample() {
      if (periph) periph.beginCycle();
      if (io) io.scanIn(runtime.image.bytes.I);
      return {};
    },
    commit() {
      if (io) io.scanOut(runtime.image.bytes.Q);
      if (periph) periph.endCycle();
    }
  } : null;

  const runtimeOptions = {
    clock: cq.millis,
    storage: cq.fs || null,
    binding,
    // The "info" command: what this device is and its hardware model, so the
    // IDE selects the model by itself (20.Hardware Models Plan.md, M3).
    info: () => {
      const i = typeof cq.info === "function" ? cq.info() : {};
      return {
        device: { abi: cq.abi, port: i.port, chip: i.chip, chipId: i.chipId, emulator: Boolean(i.emulator),
          resetReason: i.resetReason || "" },
        board: cq.board || null,
        // Name, location and state of the device configuration.
        config: settings.info(),
        // The peripherals a program can use, and why not (19.PLC SDK Plan.md, D5).
        peripherals: periph ? periph.list() : []
      };
    }
  };
  for (const key of Object.keys(DEFAULTS)) runtimeOptions[key] = DEFAULTS[key];
  for (const key of Object.keys(opts)) if (key !== "send" && key !== "info" && key !== "serial") runtimeOptions[key] = opts[key];

  runtime = new engine.Runtime(runtimeOptions);
  const protocol = new engine.Protocol(runtime, send);

  if (io) io.safe();                                    // power-up
  if (io || periph) {
    runtime.on(event => {
      const off = event.evt === "stopped" || event.evt === "error";
      if (off && io) io.safe();
      if (periph && (off || (event.evt === "compiled" && event.ok))) periph.releaseAll();
    });
  }

  settings.load();

  return {
    runtime,
    protocol,
    periph,
    settings,
    handle(text) {
      let msg = null;
      try {
        msg = JSON.parse(text);
      } catch (_error) {
        // the protocol answers bad JSON itself
      }
      if (msg && typeof msg === "object" && settings.handle(msg)) return;
      protocol.handle(text);
    },
    // What the C task should do next (same contract as the firmware's host.js):
    //   0 idle (stopped, paused, no program): wait for a command
    //   1 running, between scan cycles: call again in about 1 ms
    //   2 a scan cycle is in progress: call again at once
    tick() {
      settings.tick();
      if (runtime.tick() !== "running") return 0;
      return runtime.scheduler.cycleActive ? 2 : 1;
    }
  };
}

module.exports = { createPlatform, DEFAULTS };
