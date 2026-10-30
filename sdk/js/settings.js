// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The device configuration on the device (sdk/config/FORMAT.md): loads
// device-config.json from the PLC file store at start-up, keeps the NVRAM
// copy of the network settings equal to it, and answers the IDE's Device
// settings page:
//
//   { cmd: "cfgGet" }                      -> { evt: "config", config, source, errors, restartNeeded }
//   { cmd: "cfgSet", config, restart }     -> { evt: "configSaved", restartNeeded, restarting }
//                                             or { evt: "error", cmd: "cfgSet", msg, errors }
//   { cmd: "cfgReset", restart }           -> { evt: "configSaved", ... }: back to factory settings
//
// source: "file", "defaults" (no file) or "nvram" (the file is missing or
// broken, the network settings come from the NVRAM copy). Network settings
// apply at power-up and on "Apply and restart" (restart: true); serial
// settings and a port's role apply the next time a program opens the port.

const configLib = require("./config");

const RESTART_DELAY_MS = 300;          // let the answer reach the IDE first

function errorCode(err) {
  return err && (err.code || err.message) ? String(err.code || err.message) : "";
}

// cq: the platform object (cq.fs, cq.netcfg, cq.restart are optional);
// profile: cq.board; send(event) one answer to the IDE; log(msg, level).
function createSettings(cq, profile, send, log) {
  const fs = cq.fs || null;
  const netcfg = cq.netcfg || null;
  let state = { config: configLib.defaults(profile), source: "defaults", errors: [] };
  let restartAt = null;
  let restartNeeded = false;

  function storedRecord() {
    try {
      return netcfg ? String(netcfg.load() || "") : "";
    } catch (_error) {
      return "";
    }
  }

  // Writes the NVRAM copy when it differs; true when the network settings
  // differ from those in use (the copy, or the board's defaults without one).
  function syncRecord(config) {
    if (!netcfg) return false;
    const record = configLib.netRecord(config);
    const stored = storedRecord();
    if (stored === record) return false;
    const err = Number(netcfg.save(record)) || 0;
    if (err) log(`device configuration: the NVRAM copy of the network settings was not saved (error ${err})`, "warn");
    return (stored || configLib.netRecord(configLib.defaults(profile))) !== record;
  }

  // The defaults, with the interfaces of the NVRAM copy (file missing or broken).
  function fromRecord() {
    const config = configLib.defaults(profile);
    const saved = configLib.parseNetRecord(storedRecord());
    if (!saved) return null;
    for (const i of saved) {
      const target = config.interfaces.find(x => x.name === i.name);
      if (!target) continue;
      Object.assign(target, { enabled: i.enabled, mode: i.mode || target.mode });
      for (const key of ["ip", "gateway", "role", "ssid", "password"]) if (i[key] !== undefined) target[key] = i[key];
      if (i.prefix !== undefined) target.prefix = i.prefix;
      const dns = [i.dns1, i.dns2].filter(Boolean);
      if (dns.length) target.dns = dns;
    }
    return config;
  }

  function useFallback(errors) {
    const saved = fromRecord();
    state = { config: saved || configLib.defaults(profile), source: saved ? "nvram" : "defaults", errors };
  }

  function load() {
    if (!fs) return;
    fs.read(configLib.FILE, (err, text) => {
      if (err) {
        if (errorCode(err) !== "ENOENT") log(`device configuration: ${configLib.FILE} cannot be read (${errorCode(err)})`, "warn");
        useFallback(errorCode(err) === "ENOENT" ? [] : [{ path: "", msg: `cannot be read (${errorCode(err)})` }]);
        return;
      }
      let doc;
      try {
        doc = JSON.parse(text);
      } catch (error) {
        useFallback([{ path: "", msg: `not valid JSON: ${error.message}` }]);
        log(`device configuration: ${configLib.FILE} is not valid JSON; the last good network settings are used`, "warn");
        return;
      }
      const r = configLib.check(doc, profile);
      if (!r.ok) {
        useFallback(r.errors);
        log(`device configuration: ${configLib.FILE} has ${r.errors.length} error(s) and is not applied: ` +
          r.errors.map(e => `${e.path}: ${e.msg}`).join("; "), "warn");
        return;
      }
      state = { config: r.config, source: "file", errors: [] };
      if (syncRecord(r.config)) {
        restartNeeded = true;
        log("device configuration: the network settings in the file are new; they apply after a restart", "warn");
      }
    });
  }

  function save(doc, done) {
    const text = JSON.stringify(doc, null, 2) + "\n";
    const tmp = configLib.FILE + ".tmp";
    fs.write(tmp, text, err => {
      if (err) { done(err); return; }
      fs.rename(tmp, configLib.FILE, done);
    });
  }

  function finish(cmd, changed, restart) {
    if (changed) restartNeeded = true;
    const restarting = Boolean(restart) && typeof cq.restart === "function";
    send({ evt: "configSaved", cmd, restartNeeded, restarting, restartSupported: typeof cq.restart === "function" });
    if (restarting) restartAt = cq.millis() + RESTART_DELAY_MS;
  }

  function fail(cmd, msg, errors) {
    send({ evt: "error", cmd, msg, errors: errors || [] });
  }

  return {
    load,
    config: () => state.config,
    // Serial settings of a port for FB_UART_PORT (periph.js).
    serial(name) {
      const s = (state.config.serial || []).find(p => p.name === name);
      return s ? { baud: s.baud, dataBits: s.dataBits, parity: s.parity, stopBits: s.stopBits } : null;
    },
    // Why the configuration keeps a port from programs, or "".
    unavailable(name) {
      const s = (state.config.serial || []).find(p => p.name === name);
      return s && s.role === "console" ? "role console in the device configuration" : "";
    },
    // A Device settings command: true when it was one.
    handle(msg) {
      if (msg.cmd === "cfgGet") {
        send({ evt: "config", config: state.config, source: state.source, errors: state.errors, restartNeeded,
          version: configLib.VERSION, restartSupported: typeof cq.restart === "function" });
        return true;
      }
      if (msg.cmd === "cfgSet") {
        if (!fs) { fail("cfgSet", "this device has no file store for its configuration"); return true; }
        const r = configLib.check(msg.config, profile);
        if (!r.ok) { fail("cfgSet", `the configuration has ${r.errors.length} error(s)`, r.errors); return true; }
        save(msg.config, err => {
          if (err) { fail("cfgSet", `not saved: ${errorCode(err)}`); return; }
          state = { config: r.config, source: "file", errors: [] };
          finish("cfgSet", syncRecord(r.config), msg.restart);
        });
        return true;
      }
      if (msg.cmd === "cfgReset") {
        const reset = () => {
          state = { config: configLib.defaults(profile), source: "defaults", errors: [] };
          let changed = false;
          if (netcfg && storedRecord() !== "") {
            netcfg.save("");
            changed = true;
          }
          finish("cfgReset", changed, msg.restart);
        };
        if (fs) fs.remove(configLib.FILE, () => reset());
        else reset();
        return true;
      }
      return false;
    },
    // Called from the platform's tick(): a restart asked for by the IDE.
    tick() {
      if (restartAt !== null && cq.millis() >= restartAt) {
        restartAt = null;
        cq.restart();
      }
    },
    info() {
      const d = state.config.device || {};
      return { name: d.name || "", location: d.location || "", configSource: state.source, restartNeeded };
    }
  };
}

module.exports = { createSettings };
