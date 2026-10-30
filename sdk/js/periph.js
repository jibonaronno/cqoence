// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Peripherals for the SDK's function blocks (FB_ADC_READ, FB_UART_PORT), on
// top of the native `cq.periph` object the CQ core builds (sdk/core), or of a
// simulated one (createSimulated, for the IDE's simulator and tests).
//
// The native object (ABI 1):
//   cq.periph.list()                      [{ name, kind: "uart" | "adc", available, reason }]
//   cq.periph.adcRead(ch)                 raw value of analog input AIch from the last scan,
//                                         or a negative error code (sdk/js/errors.js)
//   cq.periph.uartOpen(name, baud, dataBits, parity, stopBits)   error code; parity "N" | "E" | "O"
//   cq.periph.uartClose(name)             error code
//   cq.periph.uartWrite(name, text)       error code; queues the bytes, never waits
//   cq.periph.uartRead(name, max)         received text ("" when none); one character per byte
//   cq.periph.uartStatus(name)            { open, txPending, err }: err is the last receive
//                                         error (0 = none), cleared by reading it
//   cq.periph.rgbWrite(name, r, g, b)     every LED of an RGB LED line to this colour; error code
//                                         (4 = still sending the previous one)
//
// The scan lease (19.PLC SDK Plan.md, section 9, D4): a UART (or an RGB LED) belongs to one
// block instance only while that instance runs (EN = TRUE) in every cycle of
// its task. The platform calls beginCycle() before and endCycle() after every
// scan cycle; endCycle() releases each port whose owner ran in no stub of
// this cycle although its task did (vm.stub / vm.cycleStubs). Releasing stops
// sending, drops the queue and closes the port (the C side puts an RS-485
// driver in receive and gives a shared console back); a released RGB LED is
// switched off. STOP, a PLC error and a new program release every port
// (releaseAll).

const ERR = require("./errors");

const DEFAULT_SERIAL = { baud: 115200, dataBits: 8, parity: "N", stopBits: 1 };

function parityCode(text) {
  const p = String(text || "N").toUpperCase();
  if (p === "E" || p === "EVEN") return "E";
  if (p === "O" || p === "ODD") return "O";
  return "N";
}

// native: the cq.periph object; options.vm() gives the running VM (for the
// lease), options.serial(name) the configured settings of a port and
// options.unavailable(name) why the configuration keeps it (both from the
// device configuration), options.log(msg, level) a line to the IDE.
function createPeriph(native, options) {
  const opts = options || {};
  const vmOf = opts.vm || (() => null);
  const leases = new Map();          // port name -> { owner, stub, cycle, key }
  const warned = new Set();          // ports already reported as unavailable
  let cycle = 0;

  function log(msg, level) {
    if (opts.log) opts.log(msg, level);
  }

  // The native list, with the ports the device configuration keeps (D5).
  function list() {
    let items;
    try {
      items = native.list();
    } catch (_error) {
      items = [];
    }
    return (Array.isArray(items) ? items : []).map(item => {
      const kept = item.available !== false && opts.unavailable ? opts.unavailable(item.name) : "";
      return kept ? Object.assign({}, item, { available: false, reason: kept }) : item;
    });
  }

  // { available, reason, kind } of a peripheral name; unknown names are not available.
  function lookup(name) {
    const key = String(name || "").toUpperCase();
    const item = list().find(p => String(p.name).toUpperCase() === key);
    if (!item) return { available: false, reason: "this device has no " + (key || "port name"), kind: null };
    return { available: item.available !== false, reason: item.reason || "", kind: item.kind || null, name: item.name };
  }

  function settingsFor(name, baud) {
    const configured = (opts.serial && opts.serial(name)) || {};
    const s = Object.assign({}, DEFAULT_SERIAL, configured);
    if (baud > 0) s.baud = baud;
    return { baud: s.baud | 0, dataBits: s.dataBits | 0, parity: parityCode(s.parity), stopBits: s.stopBits | 0 };
  }

  // RGB LEDs to switch off that were busy when released: tried again each cycle.
  const pendingOff = new Set();

  function rgbOff(name) {
    let err;
    try { err = Number(native.rgbWrite(name, 0, 0, 0)) | 0; } catch (_error) { err = ERR.EIO; }
    if (err === ERR.EBUSY) pendingOff.add(name);
    else pendingOff.delete(name);
  }

  // Ends a lease: a UART is closed, an RGB LED switched off.
  function release(name) {
    const lease = leases.get(name);
    if (!lease) return;
    leases.delete(name);
    if (lease.kind === "rgbled") rgbOff(name);
    else {
      try { native.uartClose(name); } catch (_error) { /* closing never stops the scan */ }
    }
    if (lease.owner && typeof lease.owner._released === "function") lease.owner._released();
  }

  function renew(lease) {
    const vm = vmOf();
    lease.cycle = cycle;
    lease.stub = vm ? vm.stub : null;
  }

  // The block `owner` sets RGB LED line `name` ("" = the device's first) to
  // r, g, b in this cycle. The LED is the block's while it runs; released
  // (switched off) like a UART. Sends only when the colour changes.
  function rgbSet(owner, name, r, g, b) {
    if (!String(name || "")) {
      const first = list().find(x => x.kind === "rgbled");
      name = first ? first.name : "";
    }
    const led = lookup(name);
    if (!led.available || led.kind !== "rgbled") {
      const reason = led.kind && led.kind !== "rgbled" ? `${name} is not an RGB LED` : led.reason;
      const key = `rgb:${name}`;
      if (!warned.has(key)) {
        warned.add(key);
        log(`FB_RGB_LED: ${name || "(no LED)"} is not available on this device: ${reason}`, "warn");
      }
      return String(name || "") ? ERR.ENOTSUP : ERR.EINVAL;
    }
    name = led.name;
    const lease = leases.get(name);
    if (lease && lease.owner !== owner) return ERR.EBUSY;
    const clamp = v => Math.max(0, Math.min(255, Number(v) | 0));
    const colour = [clamp(r), clamp(g), clamp(b)].join(",");
    if (!lease) leases.set(name, { owner, kind: "rgbled", stub: null, cycle, colour: null });
    const held = leases.get(name);
    renew(held);
    pendingOff.delete(name);
    if (held.colour === colour) return ERR.OK;
    const [cr, cg, cb] = colour.split(",").map(Number);
    const err = Number(native.rgbWrite(name, cr, cg, cb)) | 0;
    if (err === ERR.OK) held.colour = colour;
    return err === ERR.EBUSY ? ERR.OK : err;       // busy: sent again next scan
  }

  // The block `owner` wants port `name` with `baud` (0 = configured) in this
  // cycle. Returns an error code; 0 means the port is open and leased to owner.
  function uartClaim(owner, name, baud) {
    const port = lookup(name);
    if (!port.available || port.kind !== "uart") {
      const reason = port.kind && port.kind !== "uart" ? `${name} is not a serial port` : port.reason;
      if (!warned.has(name)) {
        warned.add(name);
        log(`FB_UART_PORT: ${name || "(no PORT)"} is not available on this device: ${reason}`, "warn");
      }
      return String(name || "") ? ERR.ENOTSUP : ERR.EINVAL;
    }
    name = port.name;
    const settings = settingsFor(name, baud);
    const key = `${settings.baud}/${settings.dataBits}${settings.parity}${settings.stopBits}`;
    const lease = leases.get(name);
    if (lease && lease.owner !== owner) return ERR.EBUSY;    // until endCycle() releases it
    const current = leases.get(name);
    if (current && current.key !== key) release(name);       // new settings: open again
    if (!leases.has(name)) {
      const err = native.uartOpen(name, settings.baud, settings.dataBits, settings.parity, settings.stopBits) | 0;
      if (err !== ERR.OK) return err;
      leases.set(name, { owner, kind: "uart", stub: null, cycle, key });
    }
    renew(leases.get(name));
    return ERR.OK;
  }

  function owns(owner, name) {
    const lease = leases.get(name);
    return Boolean(lease && lease.owner === owner);
  }

  return {
    list,
    lookup,
    adcRead(ch) {
      const raw = Number(native.adcRead(ch | 0));
      return raw < 0 ? { err: -raw, raw: 0 } : { err: ERR.OK, raw };
    },
    uartClaim,
    rgbSet,
    uartWrite(owner, name, text) {
      return owns(owner, name) ? native.uartWrite(name, String(text)) | 0 : ERR.ENOTCONN;
    },
    uartRead(owner, name, max) {
      return owns(owner, name) ? String(native.uartRead(name, max | 0) || "") : "";
    },
    uartStatus(owner, name) {
      if (!owns(owner, name)) return { open: false, txPending: 0, err: ERR.ENOTCONN };
      const s = native.uartStatus(name) || {};
      return { open: Boolean(s.open), txPending: Number(s.txPending) || 0, err: Number(s.err) || 0 };
    },
    beginCycle() {
      cycle++;
      for (const name of Array.from(pendingOff)) rgbOff(name);
    },
    // After a cycle: release the ports whose owner's task ran but the owner did not.
    endCycle() {
      const vm = vmOf();
      for (const [name, lease] of Array.from(leases)) {
        if (lease.cycle === cycle) continue;
        if (!vm || lease.stub === null || vm.cycleStubs.indexOf(lease.stub) >= 0) release(name);
      }
    },
    releaseAll() {
      for (const name of Array.from(leases.keys())) release(name);
      warned.clear();
    },
    leased: () => Array.from(leases.keys())
  };
}

// A cq.periph for the IDE's simulator and tests: analog inputs from a
// function (e.g. the simulator's process image), UARTs that log what is sent
// and receive what feed(name, text) gives them.
function createSimulated(options) {
  const opts = options || {};
  const ports = opts.uarts || ["UART0"];
  const adc = opts.adc || (() => 0);
  const state = new Map();
  const rgb = new Map();
  return {
    list() {
      return ports.map(name => ({ name, kind: "uart", available: true, reason: "" }))
        .concat((opts.rgbLeds || []).map(name => ({ name, kind: "rgbled", available: true, reason: "" })))
        .concat((opts.adcChannels || []).map(name => ({ name, kind: "adc", available: true, reason: "" })));
    },
    adcRead(ch) {
      const v = adc(ch);
      return v === null || v === undefined ? -ERR.EINVAL : v;
    },
    uartOpen(name, baud, dataBits, parity, stopBits) {
      if (ports.indexOf(name) < 0) return ERR.EINVAL;
      state.set(name, { rx: "", settings: { baud, dataBits, parity, stopBits } });
      return ERR.OK;
    },
    uartClose(name) {
      state.delete(name);
      return ERR.OK;
    },
    uartWrite(name, text) {
      if (!state.has(name)) return ERR.ENOTCONN;
      if (opts.onSend) opts.onSend(name, text);
      if (opts.loopback) state.get(name).rx += text;
      return ERR.OK;
    },
    uartRead(name, max) {
      const s = state.get(name);
      if (!s) return "";
      const n = max > 0 ? max : s.rx.length;
      const out = s.rx.slice(0, n);
      s.rx = s.rx.slice(n);
      return out;
    },
    uartStatus(name) {
      return { open: state.has(name), txPending: 0, err: 0 };
    },
    rgbWrite(name, r, g, b) {
      if ((opts.rgbLeds || []).indexOf(name) < 0) return ERR.EINVAL;
      rgb.set(name, [r, g, b]);
      if (opts.onRgb) opts.onRgb(name, [r, g, b]);
      return ERR.OK;
    },
    rgb: name => rgb.get(name) || null,
    feed(name, text) {
      const s = state.get(name);
      if (s) s.rx += String(text);
    },
    isOpen: name => state.has(name),
    settings: name => (state.has(name) ? state.get(name).settings : null)
  };
}

// The manager the blocks use when the platform has not given them one: the
// platform (device) or the IDE sets it.
let active = null;
function setActive(manager) {
  active = manager || null;
}
function getActive() {
  return active;
}

// The UART ports a program uses that the connected device cannot give it
// (19.PLC SDK Plan.md, D5: the IDE warns before running). usages:
// [{ name, at }] (at: a line number or a ladder path); peripherals: the
// device's list from the `info` answer. Returns [{ at, name, message }].
function uartWarnings(usages, peripherals) {
  const list = peripherals || [];
  const out = [];
  for (const u of usages) {
    const key = String(u.name || "").toUpperCase();
    const p = list.find(x => String(x.name).toUpperCase() === key);
    let reason = "";
    if (!p) reason = `this device has no ${u.name || "port"}`;
    else if (p.kind !== "uart") reason = `${p.name} is not a serial port`;
    else if (p.available === false) reason = p.reason || "not available";
    if (reason) {
      out.push({ at: u.at, name: u.name, message: `FB_UART_PORT: ${u.name} is not available on this device: ${reason}. ` +
        "The block will answer ERR = 2." });
    }
  }
  return out;
}

// FB_UART_PORT ports named in ST text: [{ name, at: line }] for every
// PORT := '<name>' of a program that uses the block.
function stUartUsages(text) {
  const src = String(text || "");
  if (!/\bFB_UART_PORT\b/i.test(src)) return [];
  const out = [];
  src.split("\n").forEach((line, i) => {
    const re = /\bPORT\s*:=\s*'([^']*)'/gi;
    let m;
    while ((m = re.exec(line)) !== null) out.push({ name: m[1], at: i + 1 });
  });
  return out;
}

module.exports = { createPeriph, createSimulated, setActive, getActive, DEFAULT_SERIAL, uartWarnings, stUartUsages };
