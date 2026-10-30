// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The SDK's function block library. install() registers every block with the
// engine's stdlib (engine-js/stdlib.js register()), so the compiler, the VM,
// the IDE's ladder palette and the debugger all know them. The IDE and the
// device install the same list, so a program compiles the same on both.
//
// A block module exports { NAME, DEF, factory(env), palette, help }:
//   DEF      { inputs: { FIELD: "TYPE" }, outputs: { ... } }
//   factory  (env) => () => instance with the DEF fields and execute(now)
//   palette  false hides it from the ladder palette (test blocks)
//   help     one line for the ladder help panel
//
// env gives the blocks the platform without global lookups in their code:
//   env.cq()          the cq object of the platform, or null (IDE simulator)
//   env.global(name)  another global, e.g. the older firmware's `hal`
//   env.log(msg, lvl) a log line to the IDE ("ok" | "warn" | "error")
//   env.periph()      the peripheral manager (sdk/js/periph.js), or null

const periph = require("../periph");

const BLOCKS = [
  require("./chip-id"),
  require("./adc-read"),
  require("./uart-port"),
  require("./rgb-led")
];

function globalObject() {
  return typeof globalThis !== "undefined" ? globalThis : {};
}

function defaultLog(msg, level) {
  const root = globalObject();
  const text = String(msg);
  const line = JSON.stringify({ evt: "log", level: level || "ok", msg: text });
  const cq = root.cq;
  const net = root.net;
  try {
    if (cq && typeof cq.send === "function") { cq.send(line); return; }
    if (net && typeof net.send === "function") { net.send(line); return; }
  } catch (_error) {
    // fall back to print
  }
  if (typeof root.print === "function") root.print(text);
}

function makeEnv(options) {
  const opts = options || {};
  return {
    cq: () => (opts.cq !== undefined ? opts.cq : (globalObject().cq || null)),
    global: name => globalObject()[name],
    log: opts.log || defaultLog,
    periph: () => (opts.periph !== undefined ? opts.periph : periph.getActive())
  };
}

// stdlib: the engine's stdlib module (STEngine.stdlib in a bundle).
// options: { cq, log, periph } to override the globals (tests, the IDE simulator).
function install(stdlib, options) {
  const env = makeEnv(options);
  for (const block of BLOCKS) stdlib.register(block.NAME, block.DEF, block.factory(env));
  return BLOCKS.map(b => b.NAME);
}

// Names hidden from the ladder palette, and one-line help texts.
function paletteHidden() {
  return BLOCKS.filter(b => b.palette === false).map(b => b.NAME);
}

function helpTexts() {
  const out = {};
  for (const b of BLOCKS) out[b.NAME] = b.help;
  return out;
}

module.exports = { install, paletteHidden, helpTexts, BLOCKS };
