// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The device configuration file, device-config.json (sdk/config/FORMAT.md):
// checks, defaults from the hardware model, and the copy of the network
// settings kept in NVRAM. Shared by the device (sdk/js/platform.js) and the
// IDE's Device settings page, so both accept and refuse the same files.
//
//   check(doc, profile)     { ok, errors: [{ path, msg }], config }: config is the
//                           file with the defaults of the model filled in
//   defaults(profile)       the configuration of a device without a file
//   netRecord(config)       the text of the NVRAM copy of the IP settings
//   parseNetRecord(text)    back to [{ name, enabled, mode, ip, prefix, ... }]
//   withoutSecrets(config)  a copy without passwords ("Save to PC" without them)
//
// profile is the model's IDE profile (cq.board, io-profiles/hardware-models.js):
// its `interfaces` and `serialPorts` give the names a file may use.

const FORMAT = "cq-device-config";
const VERSION = "1.0";
const MAJOR = 1;
const FILE = "device-config.json";

const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const EXPANSION_KINDS = ["io", "sensor", "console", "hmi", "other"];
const PARITY = ["none", "even", "odd"];

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

function isIPv4(text) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(text));
  return Boolean(m) && m.slice(1).every(n => Number(n) <= 255);
}

// "192.168.20.1/24" -> { ip, prefix }
function splitCidr(text) {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(String(text || ""));
  return m ? { ip: m[1], prefix: Number(m[2]) } : null;
}

function interfacesOf(profile) {
  return (profile && profile.interfaces) || [];
}

function serialPortsOf(profile) {
  return (profile && profile.serialPorts) || [];
}

function defaults(profile) {
  return {
    format: FORMAT,
    version: VERSION,
    device: { name: (profile && profile.title) || "", location: "" },
    interfaces: interfacesOf(profile).map(i => {
      const cidr = splitCidr(i.ipv4);
      const out = { name: i.name, enabled: true, mode: cidr ? "static" : "dhcp" };
      if (cidr) Object.assign(out, cidr);
      if (i.link === "wifi") Object.assign(out, { enabled: false, role: "station", ssid: "", password: "" });
      return out;
    }),
    serial: serialPortsOf(profile).map(p => {
      const out = { name: p.name, baud: p.rate || 115200, dataBits: 8, parity: "none", stopBits: 1 };
      if (p.console) out.role = "plc";
      return out;
    }),
    modbus: { slave: { enabled: false, unitId: 1, tcp: { enabled: true, port: 502, interfaces: [] }, rtu: { enabled: false, serial: "" } } },
    expansions: []
  };
}

// Checks doc against format 1.x and the model; returns the effective configuration.
function check(doc, profile) {
  const errors = [];
  const add = (path, msg) => errors.push({ path, msg });
  if (!isObject(doc)) return { ok: false, errors: [{ path: "", msg: "must be a JSON object" }], config: null };
  if (doc.format !== FORMAT) add("format", `must be "${FORMAT}"`);
  const version = /^(\d+)\.(\d+)$/.exec(String(doc.version || ""));
  if (!version) add("version", 'must be like "1.0"');
  else if (Number(version[1]) > MAJOR) {
    add("version", `${doc.version} is a newer format than this firmware reads (${MAJOR}.x): not applied`);
  } else if (Number(version[1]) < MAJOR) add("version", `${doc.version} is not a version of this format`);
  if (errors.length) return { ok: false, errors, config: null };

  const config = defaults(profile);
  // Keys this version does not know are kept (a newer 1.x file), not used.
  for (const key of Object.keys(doc)) if (!has(config, key)) config[key] = doc[key];
  config.version = String(doc.version);

  const text = (v, path, max) => {
    if (typeof v !== "string" || v.length > max) { add(path, `must be text of at most ${max} characters`); return null; }
    return v;
  };
  const int = (v, path, lo, hi) => {
    if (!Number.isInteger(v) || v < lo || v > hi) { add(path, `must be a whole number from ${lo} to ${hi}`); return null; }
    return v;
  };
  const bool = (v, path) => {
    if (typeof v !== "boolean") { add(path, "must be true or false"); return null; }
    return v;
  };
  const ip = (v, path) => {
    if (!isIPv4(v)) { add(path, "must be an IPv4 address like 192.168.1.10"); return null; }
    return v;
  };
  const list = (v, path) => {
    if (!Array.isArray(v)) { add(path, "must be a list"); return []; }
    return v;
  };
  const named = (items, path, known, what) => {
    const seen = new Set();
    return list(items, path).map((item, i) => {
      const at = `${path}[${i}]`;
      if (!isObject(item)) { add(at, "must be an object"); return null; }
      if (!known.some(k => k === item.name)) {
        add(`${at}.name`, `${JSON.stringify(item.name)} is not ${what} of this model (${known.join(", ") || "none"})`);
        return null;
      }
      if (seen.has(item.name)) { add(`${at}.name`, `${item.name} is listed twice`); return null; }
      seen.add(item.name);
      return { item, at };
    }).filter(Boolean);
  };

  if (has(doc, "device")) {
    if (!isObject(doc.device)) add("device", "must be an object");
    else {
      for (const key of ["name", "location"]) {
        if (has(doc.device, key)) {
          const v = text(doc.device[key], `device.${key}`, 64);
          if (v !== null) config.device[key] = v;
        }
      }
    }
  }

  if (has(doc, "interfaces")) {
    const known = interfacesOf(profile);
    for (const { item, at } of named(doc.interfaces, "interfaces", known.map(i => i.name), "an interface")) {
      const target = config.interfaces.find(i => i.name === item.name);
      const wifi = known.find(i => i.name === item.name).link === "wifi";
      if (has(item, "enabled") && bool(item.enabled, `${at}.enabled`) !== null) target.enabled = item.enabled;
      if (has(item, "mode")) {
        if (item.mode !== "static" && item.mode !== "dhcp") add(`${at}.mode`, 'must be "static" or "dhcp"');
        else target.mode = item.mode;
      }
      if (has(item, "ip") && ip(item.ip, `${at}.ip`) !== null) target.ip = item.ip;
      if (has(item, "prefix") && int(item.prefix, `${at}.prefix`, 0, 32) !== null) target.prefix = item.prefix;
      if (has(item, "gateway") && ip(item.gateway, `${at}.gateway`) !== null) target.gateway = item.gateway;
      if (has(item, "dns")) {
        const dns = list(item.dns, `${at}.dns`);
        if (dns.length > 2) add(`${at}.dns`, "at most 2 servers");
        if (dns.every((d, k) => ip(d, `${at}.dns[${k}]`) !== null)) target.dns = dns.slice(0, 2);
      }
      for (const key of ["role", "ssid", "password"]) {
        if (!has(item, key)) continue;
        if (!wifi) { add(`${at}.${key}`, `only a Wi-Fi interface has a ${key}`); continue; }
        if (key === "role") {
          if (item.role !== "station" && item.role !== "access-point") add(`${at}.role`, 'must be "station" or "access-point"');
          else target.role = item.role;
        } else {
          const v = text(item[key], `${at}.${key}`, key === "ssid" ? 32 : 64);
          if (v !== null) target[key] = v;
        }
      }
      if (target.mode === "static" && !target.ip) add(`${at}.ip`, "a static interface needs its address");
      if (target.mode === "static" && target.prefix === undefined) add(`${at}.prefix`, "a static interface needs its prefix (e.g. 24)");
      for (const key of Object.keys(item)) if (!has(target, key) && key !== "name") target[key] = item[key];
    }
  }

  if (has(doc, "serial")) {
    const known = serialPortsOf(profile);
    for (const { item, at } of named(doc.serial, "serial", known.map(p => p.name), "a serial port")) {
      const target = config.serial.find(p => p.name === item.name);
      const port = known.find(p => p.name === item.name);
      if (has(item, "role")) {
        if (!port.console) add(`${at}.role`, `${item.name} is not shared with the console`);
        else if (item.role !== "plc" && item.role !== "console") add(`${at}.role`, 'must be "plc" or "console"');
        else target.role = item.role;
      }
      if (has(item, "baud") && int(item.baud, `${at}.baud`, 300, 4000000) !== null) target.baud = item.baud;
      if (has(item, "dataBits")) {
        if (item.dataBits !== 7 && item.dataBits !== 8) add(`${at}.dataBits`, "must be 7 or 8");
        else target.dataBits = item.dataBits;
      }
      if (has(item, "parity")) {
        if (PARITY.indexOf(item.parity) < 0) add(`${at}.parity`, 'must be "none", "even" or "odd"');
        else target.parity = item.parity;
      }
      if (has(item, "stopBits")) {
        if (item.stopBits !== 1 && item.stopBits !== 2) add(`${at}.stopBits`, "must be 1 or 2");
        else target.stopBits = item.stopBits;
      }
      for (const key of Object.keys(item)) if (!has(target, key) && key !== "name") target[key] = item[key];
    }
  }

  if (has(doc, "modbus")) {
    const slave = isObject(doc.modbus) ? doc.modbus.slave : undefined;
    if (!isObject(doc.modbus)) add("modbus", "must be an object");
    else if (slave !== undefined && !isObject(slave)) add("modbus.slave", "must be an object");
    else if (slave) {
      const target = config.modbus.slave;
      if (has(slave, "enabled") && bool(slave.enabled, "modbus.slave.enabled") !== null) target.enabled = slave.enabled;
      if (has(slave, "unitId") && int(slave.unitId, "modbus.slave.unitId", 1, 247) !== null) target.unitId = slave.unitId;
      if (has(slave, "tcp")) {
        if (!isObject(slave.tcp)) add("modbus.slave.tcp", "must be an object");
        else {
          const t = slave.tcp;
          if (has(t, "enabled") && bool(t.enabled, "modbus.slave.tcp.enabled") !== null) target.tcp.enabled = t.enabled;
          if (has(t, "port") && int(t.port, "modbus.slave.tcp.port", 1, 65535) !== null) target.tcp.port = t.port;
          if (has(t, "interfaces")) {
            const names = interfacesOf(profile).map(i => i.name);
            const want = list(t.interfaces, "modbus.slave.tcp.interfaces");
            want.forEach((n, k) => { if (names.indexOf(n) < 0) add(`modbus.slave.tcp.interfaces[${k}]`, `${JSON.stringify(n)} is not an interface of this model`); });
            target.tcp.interfaces = want.filter(n => names.indexOf(n) >= 0);
          }
        }
      }
      if (has(slave, "rtu")) {
        if (!isObject(slave.rtu)) add("modbus.slave.rtu", "must be an object");
        else {
          const r = slave.rtu;
          if (has(r, "enabled") && bool(r.enabled, "modbus.slave.rtu.enabled") !== null) target.rtu.enabled = r.enabled;
          if (has(r, "serial")) {
            if (r.serial !== "" && serialPortsOf(profile).every(p => p.name !== r.serial)) add("modbus.slave.rtu.serial", `${JSON.stringify(r.serial)} is not a serial port of this model`);
            else target.rtu.serial = r.serial;
          }
          if (target.rtu.enabled && !target.rtu.serial) add("modbus.slave.rtu.serial", "Modbus RTU needs its serial port");
        }
      }
    }
  }

  if (has(doc, "expansions")) {
    const seen = new Set();
    config.expansions = list(doc.expansions, "expansions").map((x, i) => {
      const at = `expansions[${i}]`;
      if (!isObject(x)) { add(at, "must be an object"); return null; }
      const out = Object.assign({}, x);
      if (typeof x.name !== "string" || !x.name || x.name.length > 32) add(`${at}.name`, "must be text of 1 to 32 characters");
      else if (seen.has(x.name)) add(`${at}.name`, `${x.name} is listed twice`);
      seen.add(x.name);
      if (EXPANSION_KINDS.indexOf(x.kind) < 0) add(`${at}.kind`, `must be one of ${EXPANSION_KINDS.join(", ")}`);
      if (has(x, "ip")) ip(x.ip, `${at}.ip`);
      if (has(x, "port")) int(x.port, `${at}.port`, 1, 65535);
      if (has(x, "unitId")) int(x.unitId, `${at}.unitId`, 1, 247);
      if (has(x, "protocol")) text(x.protocol, `${at}.protocol`, 32);
      return out;
    }).filter(Boolean);
    const ips = config.expansions.filter(x => x.ip).map(x => `${x.ip}:${x.port || ""}`);
    ips.forEach((k, i) => { if (ips.indexOf(k) !== i) add(`expansions[${i}].ip`, "the same address and port are used twice"); });
  }

  return { ok: errors.length === 0, errors, config: errors.length ? null : config };
}

// The NVRAM copy of the network settings: one line per interface,
//   name|enabled|mode|ip|prefix|gateway|dns1|dns2|role|ssid|password
// with % | and newlines percent-encoded. The port reads it at power-up
// (sdk/core/cq_netcfg.c), before the engine runs.
const RECORD_HEADER = "CQNET1";
const FIELDS = ["name", "enabled", "mode", "ip", "prefix", "gateway", "dns1", "dns2", "role", "ssid", "password"];

function encode(v) {
  return String(v === undefined || v === null ? "" : v).replace(/[%|\n\r]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
}

function decode(v) {
  return v.replace(/%([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

function netRecord(config) {
  const lines = (config.interfaces || []).map(i => [
    i.name, i.enabled === false ? 0 : 1, i.mode || "dhcp", i.ip, i.prefix, i.gateway,
    (i.dns || [])[0], (i.dns || [])[1], i.role, i.ssid, i.password
  ].map(encode).join("|"));
  return [RECORD_HEADER].concat(lines).join("\n") + "\n";
}

function parseNetRecord(text) {
  const lines = String(text || "").split("\n");
  if (lines[0] !== RECORD_HEADER) return null;
  return lines.slice(1).filter(l => l).map(line => {
    const parts = line.split("|").map(decode);
    const out = {};
    FIELDS.forEach((f, k) => { if (parts[k] !== undefined && parts[k] !== "") out[f] = parts[k]; });
    out.enabled = out.enabled !== "0";
    if (out.prefix !== undefined) out.prefix = Number(out.prefix);
    return out;
  });
}

function withoutSecrets(config) {
  const copy = JSON.parse(JSON.stringify(config));
  for (const i of copy.interfaces || []) if (has(i, "password")) i.password = "";
  return copy;
}

module.exports = { FORMAT, VERSION, FILE, check, defaults, netRecord, parseNetRecord, withoutSecrets, isIPv4 };
