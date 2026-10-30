// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// cq-board: checks the hardware models in sdk/boards/<id>/board.json and
// generates, from each one file:
//   sdk/boards/<id>/board.c      the board table compiled into the firmware (cq_types.h)
//   sdk/boards/<id>/PINOUT.md    the pinout page
//   jsengine/st-engine/web-ide/ladder/io-profiles/hardware-models.js
//                                every model for the IDE (model list, I/O view, simulator)
// Planned models (status "planned") get only their IDE entry.
//
//   node sdk/tools/cq-board.js            check every board and write the files
//   node sdk/tools/cq-board.js --check    check, and fail if a generated file is out of date
//
// The format is described in sdk/boards/README.md. sdk/js/test/board.test.js
// fails while a generated file is out of date.

"use strict";

const fs = require("fs");
const path = require("path");

const SDK = path.join(__dirname, "..");
const REPO = path.join(SDK, "..");
const BOARDS = path.join(SDK, "boards");
const PROFILES = path.join(REPO, "jsengine", "st-engine", "web-ide", "ladder", "io-profiles", "hardware-models.js");

const HEADER_C = "// SPDX-FileCopyrightText: 2026 The CQOENCE Authors\n// SPDX-License-Identifier: Apache-2.0\n";
const HEADER_MD = "<!--\nSPDX-FileCopyrightText: 2026 The CQOENCE Authors\nSPDX-License-Identifier: Apache-2.0\n-->\n";

// ------------------------------------------------------------------ ports
// How each port names its pins, which pins exist, and its on-chip units.

function range(from, to) {
  const out = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

function gpioPort(numbers) {
  const valid = new Set(numbers);
  return name => {
    const m = /^GPIO(\d+)$/.exec(name);
    return m && valid.has(Number(m[1])) ? Number(m[1]) : null;
  };
}

const PORTS = {
  esp32s3: {
    title: "ESP32-S3",
    pin: gpioPort(range(0, 21).concat(range(26, 48))),
    gpios: range(0, 21).concat(range(26, 48)),
    // ADC1_CHn is GPIO n+1, ADC2_CHn is GPIO n+11 (n = 0..9).
    adc(spec, pin) {
      const m = /^ADC([12])_CH(\d)$/.exec(spec || "");
      if (!m) return { error: "must be ADC1_CH0..ADC1_CH9 or ADC2_CH0..ADC2_CH9" };
      const unit = Number(m[1]);
      const ch = Number(m[2]);
      const expected = unit === 1 ? ch + 1 : ch + 11;
      if (pin !== expected) return { error: `${spec} is GPIO${expected}, not GPIO${pin}` };
      return { unit, ch };
    },
    units: { uart: [0, 1, 2], i2c: [0, 1], spi: [2, 3], can: [0] },
    links: ["usb-ncm", "wifi", "ethernet"]
  },
  rp2350: {
    title: "RP2350",
    pin: gpioPort(range(0, 47)),
    gpios: range(0, 47),
    adc(spec, pin) {
      const m = /^ADC(\d)$/.exec(spec || "");
      if (!m) return { error: "must be ADC0..ADC7" };
      const ch = Number(m[1]);
      const first = 40;                        // RP2350B: ADC0..7 on GPIO40..47
      if (pin !== first + ch) return { error: `${spec} is GPIO${first + ch} (RP2350B), not GPIO${pin}` };
      return { unit: 0, ch };
    },
    units: { uart: [0, 1], i2c: [0, 1], spi: [0, 1], can: [] },
    links: ["usb-ncm", "ethernet"]
  },
  stm32: {
    title: "STM32",
    pin: name => {
      const m = /^P([A-K])(\d{1,2})$/.exec(name);
      if (!m || Number(m[2]) > 15) return null;
      return ((m[1].charCodeAt(0) - 65) << 4) | Number(m[2]);
    },
    gpios: null,
    adc(spec) {
      const m = /^ADC([1-3])_IN(\d{1,2})$/.exec(spec || "");
      if (!m) return { error: "must be ADCn_INm, e.g. ADC1_IN3" };
      return { unit: Number(m[1]), ch: Number(m[2]) };
    },
    units: { uart: range(1, 10), i2c: range(1, 4), spi: range(1, 6), can: range(1, 3) },
    links: ["usb-ncm", "ethernet"]
  },
  posix: {
    title: "Linux",
    // "gpiochip0/17" -> (0 << 8) | 17; "SIM5" -> a simulated pin of the PC port.
    pin: name => {
      const chip = /^gpiochip(\d+)\/(\d+)$/.exec(name);
      if (chip && Number(chip[1]) < 64 && Number(chip[2]) < 256) return (Number(chip[1]) << 8) | Number(chip[2]);
      const sim = /^SIM(\d+)$/.exec(name);
      if (sim && Number(sim[1]) < 256) return 0xFE00 | Number(sim[1]);
      return null;
    },
    gpios: null,
    adc(spec) {
      const m = /^iio:device(\d+)\/in_voltage(\d+)_raw$/.exec(spec || "") || /^SIM(\d+)\/(\d+)$/.exec(spec || "");
      if (!m) return { error: "must be iio:deviceN/in_voltageM_raw" };
      return { unit: Number(m[1]), ch: Number(m[2]) };
    },
    units: { uart: range(0, 15), i2c: range(0, 15), spi: range(0, 15), can: range(0, 7) },
    links: ["usb-ncm", "ethernet", "wifi"]
  }
};

// ------------------------------------------------------------------ chips

function tcaPin(name) {
  const m = /^P([01])([0-7])$/.exec(name);
  return m ? Number(m[1]) * 8 + Number(m[2]) : null;
}
function mcpPin(name) {
  const m = /^GP([AB])([0-7])$/.exec(name);
  return m ? (m[1] === "B" ? 8 : 0) + Number(m[2]) : null;
}
function chainPin(name) {
  const m = /^Q(\d{1,2})$/.exec(name);
  return m && Number(m[1]) < 64 ? Number(m[1]) : null;
}

// code = cq_chip_t; bus = which bus it sits on; kinds = periph kinds it can be.
const CHIPS = {
  TCA9555:   { code: 1, c: "CQ_CHIP_TCA9555",   bus: "i2c", kinds: ["ioexp"], pin: tcaPin, pinNames: "P00..P07, P10..P17" },
  MCP23017:  { code: 2, c: "CQ_CHIP_MCP23017",  bus: "i2c", kinds: ["ioexp"], pin: mcpPin, pinNames: "GPA0..GPA7, GPB0..GPB7" },
  MCP23S17:  { code: 3, c: "CQ_CHIP_MCP23S17",  bus: "spi", kinds: ["ioexp"], pin: mcpPin, pinNames: "GPA0..GPA7, GPB0..GPB7" },
  "74HC165": { code: 4, c: "CQ_CHIP_74HC165",   bus: "spi", kinds: ["ioexp"], pin: chainPin, pinNames: "Q0..Q63", inputsOnly: true },
  "74HC595": { code: 5, c: "CQ_CHIP_74HC595",   bus: "spi", kinds: ["ioexp"], pin: chainPin, pinNames: "Q0..Q63", outputsOnly: true },
  MCP2518FD: { code: 6, c: "CQ_CHIP_MCP2518FD", bus: "spi", kinds: ["can"], fd: true },
  W5500:     { code: 7, c: "CQ_CHIP_W5500",     bus: "spi", kinds: ["net"] },
  RV3028:    { code: 8, c: "CQ_CHIP_RV3028",    bus: "i2c", kinds: ["rtc"] },
  DS3231:    { code: 9, c: "CQ_CHIP_DS3231",    bus: "i2c", kinds: ["rtc"] }
};

const KINDS = {
  uart:  { c: "CQ_PERIPH_UART",  roles: ["tx", "rx", "de", "cts"] },
  i2c:   { c: "CQ_PERIPH_I2C",   roles: ["sda", "scl"] },
  spi:   { c: "CQ_PERIPH_SPI",   roles: ["sck", "mosi", "miso"] },
  can:   { c: "CQ_PERIPH_CAN",   roles: ["tx", "rx", "stb"] },
  ioexp: { c: "CQ_PERIPH_IOEXP", roles: [] },
  rtc:   { c: "CQ_PERIPH_RTC",   roles: [] },
  rgbled: { c: "CQ_PERIPH_RGBLED", roles: ["data"] },   // WS2812-type LEDs on one data pin
  net:   { c: "CQ_PERIPH_NET",   roles: [] }
};
const DEVICE_ROLES = ["cs", "int", "rst"];        // pin slots 0..2 of a chip on a bus
const LINKS = { ethernet: "CQ_NET_ETHERNET", wifi: "CQ_NET_WIFI", "usb-ncm": "CQ_NET_USB_NCM" };

// Channel groups: board.json key -> kind, area, address size.
const GROUPS = {
  digitalInputs:  { kind: "DI", c: "CQ_CH_DI", area: "I", size: "X" },
  digitalOutputs: { kind: "DO", c: "CQ_CH_DO", area: "Q", size: "X" },
  analogInputs:   { kind: "AI", c: "CQ_CH_AI", area: "I", size: "W" },
  analogOutputs:  { kind: "AO", c: "CQ_CH_AO", area: "Q", size: "W" }
};

const TOP = ["format", "version", "board", "model", "summary", "status", "port", "processor", "carrier",
  "aliases", "notes", "reserved", "headers", "headersNote", "digitalInputs", "digitalOutputs",
  "analogInputs", "analogOutputs", "peripherals", "network"];

// "%IX0.3" / "%QW4" -> { area, size, byte, bit, bytes }
function parseAddress(text) {
  const m = /^%([IQ])([XW])(\d+)(?:\.(\d))?$/.exec(String(text));
  if (!m) return null;
  const n = Number(m[3]);
  if (m[2] === "X") {
    if (m[4] === undefined || Number(m[4]) > 7) return null;
    return { area: m[1], size: "X", byte: n, bit: Number(m[4]), bytes: 1 };
  }
  if (m[4] !== undefined) return null;
  return { area: m[1], size: "W", byte: n * 2, bit: 0, bytes: 2 };
}

// ------------------------------------------------------------------ check

// Returns { errors: [{ path, message }], model } where model is the board
// with every pin resolved (used by the generators).
function check(board) {
  const errors = [];
  const add = (p, message) => errors.push({ path: p, message });
  if (!board || typeof board !== "object") return { errors: [{ path: "", message: "must be an object" }], model: null };
  for (const key of Object.keys(board)) if (TOP.indexOf(key) < 0) add(key, `unknown key "${key}"`);
  if (board.format !== "cq-board") add("format", 'must be "cq-board"');
  if (board.version !== 1) add("version", "must be 1");
  if (typeof board.board !== "string" || !/^[a-z0-9-]+$/.test(board.board)) add("board", 'must be an id like "hlpd-v1"');
  for (const key of ["model", "summary", "processor"]) {
    if (typeof board[key] !== "string" || board[key] === "") add(key, "must be a non-empty string");
  }
  if (board.status !== "available" && board.status !== "planned") add("status", 'must be "available" or "planned"');
  const port = PORTS[board.port];
  if (!port) {
    add("port", `must be one of ${Object.keys(PORTS).join(", ")}`);
    return { errors, model: null };
  }

  const model = { board, port, channels: [], periphs: [], pinUse: new Map(), reserved: new Map() };
  const names = new Map();
  const claim = (pinName, owner, p) => {
    const number = port.pin(pinName);
    if (number === null) {
      add(p, `${JSON.stringify(pinName)} is not a ${port.title} pin`);
      return null;
    }
    if (model.reserved.has(pinName)) add(p, `${pinName} is reserved: ${model.reserved.get(pinName)}`);
    else if (model.pinUse.has(pinName)) add(p, `${pinName} is also used by ${model.pinUse.get(pinName)}`);
    else model.pinUse.set(pinName, owner);
    return number;
  };
  const uniqueName = (name, p) => {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(name)) return add(p, "must be a name like DI0 or RS485_1 (max 16 characters)");
    if (names.has(name)) add(p, `duplicate name "${name}"`);
    names.set(name, p);
  };

  for (const [i, r] of (board.reserved || []).entries()) {
    if (!r || !Array.isArray(r.pins) || typeof r.why !== "string") { add(`reserved[${i}]`, "needs pins [] and why"); continue; }
    for (const pinName of r.pins) {
      if (port.pin(pinName) === null) add(`reserved[${i}]`, `${JSON.stringify(pinName)} is not a ${port.title} pin`);
      model.reserved.set(pinName, r.why.split(":")[0]);
    }
  }

  // Peripherals first: channels refer to expanders by name. Network
  // interfaces become CQ_PERIPH_NET rows after them.
  const rows = [];
  for (const [i, p] of (board.peripherals || []).entries()) rows.push({ src: p, path: `peripherals[${i}]`, kind: p && p.kind });
  for (const [i, n] of (board.network || []).entries()) rows.push({ src: n, path: `network[${i}]`, kind: "net" });
  const rowIndex = new Map();
  rows.forEach((r, i) => { if (r.src && typeof r.src.name === "string") rowIndex.set(r.src.name, i); });
  const busAddresses = new Map();

  rows.forEach((r, index) => {
    const p = r.src;
    const at = r.path;
    if (!p || typeof p !== "object") return add(at, "must be an object");
    uniqueName(p.name, `${at}.name`);
    const kind = KINDS[r.kind];
    if (!kind) return add(`${at}.kind`, `must be one of ${Object.keys(KINDS).filter(k => k !== "net").join(", ")}`);
    const row = { index, name: p.name, kind: r.kind, src: p, chip: null, unit: 0, bus: null, pins: [null, null, null, null],
      rate: 0, flags: [], address: 0 };
    if (r.kind === "net") {
      if (!LINKS[p.link]) add(`${at}.link`, `must be one of ${Object.keys(LINKS).join(", ")}`);
      else if (port.links.indexOf(p.link) < 0) add(`${at}.link`, `${p.link} is not available on ${port.title}`);
      row.unit = p.link;
    }
    if (p.chip !== undefined) {
      const chip = CHIPS[p.chip];
      if (!chip) add(`${at}.chip`, `unknown chip; known: ${Object.keys(CHIPS).join(", ")}`);
      else if (chip.kinds.indexOf(r.kind) < 0) add(`${at}.chip`, `${p.chip} is not a ${r.kind} chip`);
      else row.chip = p.chip;
    } else if (r.kind === "ioexp" || r.kind === "rtc") {
      add(`${at}.chip`, `a ${r.kind} needs its chip`);
    }
    const onBus = p.bus !== undefined;
    if (onBus) {
      const busIndex = rowIndex.get(p.bus);
      const bus = busIndex === undefined ? null : rows[busIndex];
      if (!bus || (bus.kind !== "spi" && bus.kind !== "i2c")) add(`${at}.bus`, `${JSON.stringify(p.bus)} is not an I2C or SPI peripheral`);
      else {
        row.bus = busIndex;
        if (row.chip && CHIPS[row.chip].bus !== bus.kind) add(`${at}.bus`, `${row.chip} sits on ${CHIPS[row.chip].bus.toUpperCase()}, not on ${p.bus}`);
        if (bus.kind === "i2c") {
          if (!Number.isInteger(p.address) || p.address < 0x08 || p.address > 0x77) add(`${at}.address`, "must be a 7-bit I2C address (8..119)");
          else {
            const k = `${p.bus}:${p.address}`;
            if (busAddresses.has(k)) add(`${at}.address`, `address ${p.address} on ${p.bus} is also used by ${busAddresses.get(k)}`);
            busAddresses.set(k, p.name);
            row.address = p.address;
          }
        } else if (p.cs === undefined) add(`${at}.cs`, "a chip on SPI needs its chip select pin");
        else if (Number.isInteger(p.address)) row.address = p.address;   // chips in an SPI chain
      }
      DEVICE_ROLES.forEach((role, slot) => {
        if (p[role] !== undefined) row.pins[slot] = claim(p[role], `${p.name} ${role.toUpperCase()}`, `${at}.${role}`);
      });
    } else if (r.kind === "ioexp" || r.kind === "rtc" || row.chip) {
      add(`${at}.bus`, `${row.chip || r.kind} needs the bus it sits on`);
    } else if (r.kind !== "net") {
      const units = port.units[r.kind] || [];
      if (r.kind !== "rgbled" && !units.includes(p.unit)) add(`${at}.unit`, `${port.title} ${r.kind.toUpperCase()} units are ${units.length ? units.join(", ") : "none"}`);
      row.unit = r.kind === "rgbled" ? 0 : p.unit;
      kind.roles.forEach((role, slot) => {
        if (p[role] !== undefined) row.pins[slot] = claim(p[role], `${p.name} ${role.toUpperCase()}`, `${at}.${role}`);
      });
      const needed = { uart: ["tx", "rx"], i2c: ["sda", "scl"], spi: ["sck", "mosi"], can: ["tx", "rx"], rgbled: ["data"] }[r.kind];
      if (r.kind === "rgbled") {
        const count = p.count === undefined ? 1 : p.count;
        if (!Number.isInteger(count) || count < 1 || count > 256) add(`${at}.count`, "must be the number of LEDs on the line, 1 to 256");
        else row.address = count;            // cq_periph_t.address holds the LED count
      }
      for (const role of needed) if (p[role] === undefined) add(`${at}.${role}`, `a ${r.kind.toUpperCase()} needs its ${role.toUpperCase()} pin`);
      if (p.rs485 && p.de === undefined) add(`${at}.de`, "an RS-485 port needs its DE/RE pin");
    }
    if (p.rate !== undefined) {
      if (!Number.isInteger(p.rate) || p.rate <= 0) add(`${at}.rate`, "must be a positive integer (baud, bit rate or Hz)");
      else row.rate = p.rate;
    }
    if (p.rs485) {
      if (r.kind !== "uart") add(`${at}.rs485`, "only a UART can be RS-485");
      row.flags.push("CQ_PERIPH_RS485");
    }
    if (p.isolated) row.flags.push("CQ_PERIPH_ISOLATED");
    if (p.console) {
      if (r.kind !== "uart") add(`${at}.console`, "only a UART can be shared with the console");
      row.flags.push("CQ_PERIPH_CONSOLE");
    }
    if (p.fd) {
      if (r.kind !== "can") add(`${at}.fd`, "only a CAN channel can be CAN FD");
      else if (!(row.chip && CHIPS[row.chip].fd)) add(`${at}.fd`, `this controller does not do CAN FD`);
      row.flags.push("CQ_PERIPH_CAN_FD");
    }
    model.periphs.push(row);
  });

  // Channels.
  const used = { I: [], Q: [] };                     // { from, to, name } byte ranges, bit-exact for X
  const expanderPins = new Map();
  for (const key of Object.keys(GROUPS)) {
    const g = GROUPS[key];
    const list = board[key] === undefined ? [] : board[key];
    if (!Array.isArray(list)) { add(key, "must be an array"); continue; }
    list.forEach((ch, i) => {
      const at = `${key}[${i}]`;
      if (!ch || typeof ch !== "object") return add(at, "must be an object");
      uniqueName(ch.name, `${at}.name`);
      const addr = parseAddress(ch.address);
      if (!addr || addr.area !== g.area || addr.size !== g.size) return add(`${at}.address`, `${g.kind} channels need %${g.area}${g.size} addresses`);
      for (const other of used[addr.area]) {
        const overlap = addr.size === "X" && other.size === "X"
          ? addr.byte === other.byte && addr.bit === other.bit
          : addr.byte < other.byte + other.bytes && other.byte < addr.byte + addr.bytes;
        if (overlap) add(`${at}.address`, `${ch.address} overlaps ${other.name} (${other.address})`);
      }
      used[addr.area].push(Object.assign({ name: ch.name, address: ch.address }, addr));
      const out = { kind: g.kind, c: g.c, group: key, name: ch.name, address: ch.address, addr, pin: null, pinName: ch.pin,
        expander: 0, unit: 0, unitCh: 0, flags: [], filterMs: 0, safe: 0, raw: [0, 0], src: ch };
      if (ch.expander !== undefined) {
        const rowI = rowIndex.get(ch.expander);
        const row = rowI === undefined ? null : model.periphs[rowI];
        if (!row || row.kind !== "ioexp") add(`${at}.expander`, `${JSON.stringify(ch.expander)} is not an I/O expander`);
        else if (g.kind !== "DI" && g.kind !== "DO") add(`${at}.expander`, "only digital channels can be on an I/O expander");
        else if (row.chip) {
          const chip = CHIPS[row.chip];
          const n = chip.pin(String(ch.pin));
          if (n === null) add(`${at}.pin`, `${row.chip} pins are ${chip.pinNames}`);
          else {
            const k = `${ch.expander}:${n}`;
            if (expanderPins.has(k)) add(`${at}.pin`, `${ch.expander} ${ch.pin} is also used by ${expanderPins.get(k)}`);
            expanderPins.set(k, ch.name);
            out.pin = n;
          }
          if (chip.inputsOnly && g.kind !== "DI") add(`${at}.expander`, `${row.chip} has inputs only`);
          if (chip.outputsOnly && g.kind !== "DO") add(`${at}.expander`, `${row.chip} has outputs only`);
          out.expander = rowI + 1;
        }
      } else {
        out.pin = claim(ch.pin, `${ch.name} (${ch.address})`, `${at}.pin`);
      }
      if (ch.invert) out.flags.push("CQ_CH_INVERT");
      if (ch.filterMs !== undefined) {
        if (g.kind !== "DI" || !Number.isInteger(ch.filterMs) || ch.filterMs < 0 || ch.filterMs > 1000) add(`${at}.filterMs`, "only DI channels, 0..1000 ms");
        else out.filterMs = ch.filterMs;
      }
      if (ch.safe !== undefined) {
        if (g.kind === "DO" && typeof ch.safe !== "boolean") add(`${at}.safe`, "must be true or false");
        else if (g.kind === "AO" && !Number.isInteger(ch.safe)) add(`${at}.safe`, "must be raw counts");
        else if (g.kind === "DI" || g.kind === "AI") add(`${at}.safe`, "only outputs have a safe value");
        out.safe = ch.safe === true ? 1 : ch.safe === false ? 0 : (ch.safe | 0);
      }
      if (g.kind === "AI" || g.kind === "AO") {
        if (!(Array.isArray(ch.raw) && ch.raw.length === 2 && Number.isInteger(ch.raw[0]) && Number.isInteger(ch.raw[1]) && ch.raw[0] < ch.raw[1])) {
          add(`${at}.raw`, "must be [min, max] in raw counts");
        } else out.raw = ch.raw;
      }
      if (g.kind === "AI") {
        const adc = out.pin === null ? null : port.adc(ch.adc, out.pin);
        if (adc && adc.error) add(`${at}.adc`, adc.error);
        else if (adc) { out.unit = adc.unit; out.unitCh = adc.ch; }
      }
      model.channels.push(out);
    });
  }

  for (const key of ["aliases", "notes"]) {
    if (board[key] !== undefined && !(Array.isArray(board[key]) && board[key].every(x => typeof x === "string"))) add(key, "must be a list of strings");
  }
  if (board.headers !== undefined) {
    for (const name of Object.keys(board.headers)) {
      if (!Array.isArray(board.headers[name])) add(`headers.${name}`, "must be a list of pin names or labels");
    }
  }
  if (board.status === "available" && model.channels.length === 0 && model.periphs.length === 0) {
    add("status", "an available board needs channels or peripherals");
  }
  return { errors, model };
}

function loadBoards() {
  return fs.readdirSync(BOARDS).filter(d => fs.existsSync(path.join(BOARDS, d, "board.json"))).sort().map(dir => {
    const file = path.join(BOARDS, dir, "board.json");
    const board = JSON.parse(fs.readFileSync(file, "utf8"));
    const result = check(board);
    if (board.board !== dir) result.errors.push({ path: "board", message: `must equal its folder name "${dir}"` });
    return { dir, file, board, errors: result.errors, model: result.model };
  });
}

// ------------------------------------------------------------- generators

function rel(p) {
  return path.relative(REPO, p).replace(/\\/g, "/");
}

// C string literal of UTF-8 text (non-ASCII as octal escapes), cut in lines.
function cString(text) {
  const bytes = Buffer.from(text, "utf8");
  const parts = [];
  let line = "";
  for (const b of bytes) {
    let s;
    if (b === 0x22) s = '\\"';
    else if (b === 0x5c) s = "\\\\";
    else if (b === 0x0a) s = "\\n";
    else if (b < 0x20 || b > 0x7e) s = "\\" + b.toString(8).padStart(3, "0");
    else s = String.fromCharCode(b);
    line += s;
    if (line.length > 90) { parts.push(line); line = ""; }
  }
  if (line || parts.length === 0) parts.push(line);
  return parts.map(p => `    "${p}"`).join("\n");
}

const hex = n => "0x" + n.toString(16).toUpperCase().padStart(4, "0");

function profileOf(model) {
  const b = model.board;
  const profile = {
    profile: b.board,
    title: b.model,
    model: b.model,
    summary: b.summary,
    status: b.status,
    port: b.port,
    processor: b.processor
  };
  if (b.aliases && b.aliases.length) profile.aliases = b.aliases;
  for (const key of ["digitalInputs", "digitalOutputs", "analogInputs"]) {
    profile[key] = model.channels.filter(c => c.group === key).map(c => {
      const out = { name: c.name, address: c.address };
      if (c.expander) out.pin = `${model.periphs[c.expander - 1].name} ${c.pinName}`;
      else {
        out.pin = c.pinName;
        const gpio = /^GPIO(\d+)$/.exec(c.pinName);
        if (gpio) out.gpio = Number(gpio[1]);
      }
      if (c.src.adc) out.adc = c.src.adc;
      if (c.kind === "AI") out.raw = c.raw;
      return out;
    });
  }
  // Names the device configuration refers to (sdk/config/FORMAT.md).
  profile.interfaces = (b.network || []).map(n => {
    const out = { name: n.name, link: n.link };
    if (n.ipv4) out.ipv4 = n.ipv4;
    if (n.dhcp) out.dhcp = true;
    return out;
  });
  profile.rgbLeds = model.periphs.filter(p => p.kind === "rgbled").map(p => ({ name: p.name, pin: b.peripherals.find(x => x.name === p.name).data, count: p.address }));
  profile.serialPorts = model.periphs.filter(p => p.kind === "uart").map(p => {
    const out = { name: p.name, rate: p.rate || 115200 };
    if (p.src.rs485) out.rs485 = true;
    if (p.src.console) out.console = true;
    return out;
  });
  return profile;
}

function boardC(entry) {
  const { model, board } = entry;
  const imageBytes = area => model.channels.filter(c => c.addr.area === area)
    .reduce((m, c) => Math.max(m, c.addr.byte + c.addr.bytes), 0);
  const channelRows = model.channels.map((c, i) => [
    "    {",
    `        .kind = ${c.c}, .area = CQ_AREA_${c.addr.area}, .byte = ${c.addr.byte}, .bit = ${c.addr.bit}, .bytes = ${c.addr.bytes},`,
    `        .pin = ${c.pin === null ? "CQ_PIN_NONE" : c.pin}, .unit = ${c.unit}, .unit_ch = ${c.unitCh}, .flags = ${c.flags.length ? c.flags.join(" | ") : 0}, .filter_ms = ${c.filterMs},`,
    `        .safe = ${c.safe}, .raw_min = ${c.raw[0]}, .raw_max = ${c.raw[1]}, .index = ${i}, .expander = ${c.expander},`,
    `        .name = "${c.name}"   /* ${c.address}, ${c.expander ? model.periphs[c.expander - 1].name + " " : ""}${c.pinName} */`,
    "    },"
  ].join("\n"));
  const periphRows = model.periphs.map(p => {
    const pins = p.pins.map(n => (n === null ? "CQ_PIN_NONE" : String(n))).join(", ");
    const unit = p.kind === "net" ? LINKS[p.unit] : String(p.unit);
    return [
      "    {",
      `        .kind = ${KINDS[p.kind].c}, .unit = ${unit}, .index = ${p.index}, .pins = { ${pins} },`,
      `        .default_rate = ${p.rate}, .flags = ${p.flags.length ? p.flags.join(" | ") : 0}, .bus = ${p.bus === null ? "CQ_BUS_NONE" : p.bus},`,
      `        .chip = ${p.chip ? CHIPS[p.chip].c : "CQ_CHIP_NONE"}, .address = ${hex(p.address)},`,
      `        .name = "${p.name}"`,
      "    },"
    ].join("\n");
  });
  const nets = model.periphs.filter(p => p.kind === "net").length;
  const json = JSON.stringify(profileOf(model));
  return `${HEADER_C}// Generated by sdk/tools/cq-board.js from ${rel(entry.file)}: do not edit.
// ${board.model}: ${board.summary}.

#include <stddef.h>

#include "cq_port.h"
#include "cq_types.h"

${channelRows.length ? `static const cq_channel_t board_channels[] = {\n${channelRows.join("\n")}\n};\n` : ""}
${periphRows.length ? `static const cq_periph_t board_periphs[] = {\n${periphRows.join("\n")}\n};\n` : ""}
/* The board's IDE profile (the IDE registers it when it meets this device). */
static const char board_json[] =
${cString(json)};

const cq_board_t cq_board = {
    .abi = CQ_PORT_ABI,
    .name = "${board.board}",
    .model = "${board.model}",
    .port = "${board.port}",
    .channels = ${channelRows.length ? "board_channels" : "NULL"},
    .channel_count = ${channelRows.length},
    .periphs = ${periphRows.length ? "board_periphs" : "NULL"},
    .periph_count = ${periphRows.length},
    .net_count = ${nets},
    .image_i_bytes = ${imageBytes("I")},
    .image_q_bytes = ${imageBytes("Q")},
    .json = board_json
};
`;
}

function mdEscape(text) {
  return String(text).replace(/\|/g, "\\|");
}

function pinoutMd(entry) {
  const { model, board } = entry;
  const where = c => {
    const a = c.addr;
    const word = a.byte >> 1;
    return a.size === "X"
      ? `%${a.area} byte ${a.byte} bit ${a.bit} (word ${word} bit ${(a.byte % 2) * 8 + a.bit})`
      : `%${a.area} word ${word} (bytes ${a.byte}–${a.byte + 1})`;
  };
  const pinText = c => (c.expander ? `${model.periphs[c.expander - 1].name} ${c.pinName}` : c.pinName);
  const table = (group, extra) => {
    const list = model.channels.filter(c => c.group === group);
    if (!list.length) return "None.\n";
    const head = ["Channel", "PLC address", "Pin"].concat(extra.map(e => e[0]), ["Process image"]);
    return `| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n` +
      list.map(c => `| ${[c.name, "`" + c.address + "`", pinText(c)].concat(extra.map(e => e[1](c)), [where(c)]).join(" | ")} |`).join("\n") + "\n";
  };
  const roleText = p => {
    const src = p.src;
    const roles = (p.bus === null && p.kind !== "net" ? KINDS[p.kind].roles : DEVICE_ROLES).filter(r => src[r] !== undefined);
    return roles.map(r => `${r.toUpperCase()} ${src[r]}`).join(", ") || "–";
  };
  const periphs = model.periphs.filter(p => p.kind !== "net");
  const nets = model.periphs.filter(p => p.kind === "net");
  const details = p => {
    const d = [];
    if (p.chip) d.push(p.chip);
    if (p.bus !== null) d.push(`on ${model.periphs[p.bus].name}` + (p.address ? ` at 0x${p.address.toString(16).toUpperCase()}` : ""));
    else if (p.kind !== "net" && p.kind !== "rgbled") d.push(`unit ${p.unit}`);
    if (p.rate) {
      d.push(p.kind === "uart" ? `${p.rate} baud` : p.kind === "can" ? `${p.rate / 1000} kbit/s`
        : p.rate >= 1000000 ? `${p.rate / 1000000} MHz` : `${p.rate / 1000} kHz`);
    }
    if (p.src.rs485) d.push("RS-485");
    if (p.src.fd) d.push("CAN FD");
    if (p.src.isolated) d.push("isolated");
    if (p.src.console) d.push("shared with the console: the log stops while a program uses it");
    if (p.kind === "rgbled") d.push(`${p.address} × WS2812-type RGB LED (FB_RGB_LED)`);
    return d.join(", ");
  };
  const used = new Set(model.pinUse.keys());
  const free = model.port.gpios
    ? model.port.gpios.map(n => `GPIO${n}`).filter(n => !used.has(n) && !model.reserved.has(n))
    : null;
  const headers = board.headers ? Object.keys(board.headers).map(name => {
    const rows = board.headers[name].map((x, i) => {
      const use = model.pinUse.get(x) || (model.reserved.has(x) ? `reserved: ${model.reserved.get(x)}` :
        model.port.pin(x) !== null ? "unused" : x === "RST" ? "board reset (EN)" : "power");
      return `| ${i + 1} | ${x} | ${mdEscape(use)} |`;
    }).join("\n");
    return `### ${name}\n\n| Pin | Name | Use |\n|---|---|---|\n${rows}\n`;
  }).join("\n") : "";
  const imageRows = ["I", "Q"].map(area => {
    const list = model.channels.filter(c => c.addr.area === area);
    if (!list.length) return null;
    const bits = list.filter(c => c.addr.size === "X");
    const words = list.filter(c => c.addr.size === "W");
    const parts = [];
    const span = (what, list) => {
      const lo = Math.min(...list);
      const hi = Math.max(...list);
      return lo === hi ? `${what} ${lo}` : `${what}s ${lo}–${hi}`;
    };
    if (bits.length) parts.push(`${bits.length} ${area === "I" ? "digital inputs" : "digital outputs"} in ${span("byte", bits.map(c => c.addr.byte))}`);
    if (words.length) parts.push(`${words.length} ${area === "I" ? "analog inputs" : "analog outputs"} in ${span("word", words.map(c => c.addr.byte >> 1))}`);
    return `| %${area} | ${parts.join("; ")} |`;
  }).filter(Boolean).join("\n");

  return `${HEADER_MD}
# ${board.model}: pinout

**Generated, do not edit:** written by \`sdk/tools/cq-board.js\` from \`${rel(entry.file)}\`. To change
the pinout, edit that file and run \`node sdk/tools/cq-board.js\` (from the repository root);
\`npm test\` (in \`jsengine/st-engine\`) fails while this page is out of date.

> **For information only.** The ladder and ST programs never hold pins, only PLC addresses such as
> \`%IX0.0\`, so a new layout is a changed board file, not a change to programs.

- **Model:** ${board.model} (\`${board.board}\`): ${board.summary}.
- **Processor:** ${board.processor}${board.carrier ? `, on the ${board.carrier}` : ""}. Port: \`${board.port}\`.
- **I/O:** ${model.channels.filter(c => c.kind === "DI").length} digital inputs, ${model.channels.filter(c => c.kind === "DO").length} digital outputs, ${model.channels.filter(c => c.kind === "AI").length} analog inputs, ${model.channels.filter(c => c.kind === "AO").length} analog outputs.
${(board.notes || []).map(n => `- ${n}`).join("\n")}

## Digital inputs

${table("digitalInputs", [])}
## Digital outputs

${table("digitalOutputs", [["Safe value", c => (c.safe ? "TRUE" : "FALSE")]])}
## Analog inputs

${table("analogInputs", [["ADC channel", c => c.src.adc || "–"], ["Raw range", c => `${c.raw[0]}..${c.raw[1]}`]])}
## Process image

| Area | Holds |
|---|---|
${imageRows}

Words are 16 bits, little-endian: byte 0 is the low byte of word 0, so \`%QX1.1\` is bit 9 of \`%QW0\`.

## Peripherals

${periphs.length ? `| Name | Kind | Details | Pins |\n|---|---|---|---|\n${periphs.map(p => `| ${p.name} | ${p.kind.toUpperCase()} | ${details(p)} | ${roleText(p)} |`).join("\n")}\n` : "None.\n"}
## Network interfaces

${nets.length ? `| Name | Link | Details | Pins |\n|---|---|---|---|\n${nets.map(p => `| ${p.name} | ${p.src.link} | ${[details(p), p.src.ipv4 ? `static ${p.src.ipv4}` : "", p.src.dhcp ? "DHCP" : ""].filter(Boolean).join(", ")} | ${roleText(p)} |`).join("\n")}\n` : "None.\n"}
## Pins kept free, and why

${(board.reserved || []).length ? `| Pins | Why |\n|---|---|\n${board.reserved.map(r => `| ${r.pins.join(", ")} | ${mdEscape(r.why)} |`).join("\n")}\n` : "None.\n"}${free ? `\n**Unused pins:** ${free.length ? free.join(", ") : "none"}.\n` : ""}${headers ? `\n## Pin headers${board.carrier ? ` of the ${board.carrier}` : ""}\n\n${board.headersNote ? board.headersNote + "\n\n" : ""}${headers}` : ""}`;
}

function profilesJs(entries) {
  const profiles = entries.map(e => profileOf(e.model));
  return `// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0
// Generated by sdk/tools/cq-board.js from sdk/boards/*/board.json: do not edit.
// The hardware models for the IDE: the toolbar's model list, the I/O view, the
// variable addresses and the simulator. Planned models are listed greyed.
"use strict";

(function (root, profiles) {
  if (typeof module === "object" && module.exports) module.exports = profiles;
  else for (const profile of profiles) root.LD.ioprofile.register(profile);
})(typeof self !== "undefined" ? self : this, ${JSON.stringify(profiles, null, 2)});
`;
}

// Every generated file: { absolute path: text }.
function outputs(entries) {
  const files = {};
  for (const e of entries) {
    if (e.board.status !== "available") continue;
    files[path.join(BOARDS, e.dir, "board.c")] = boardC(e);
    files[path.join(BOARDS, e.dir, "PINOUT.md")] = pinoutMd(e);
  }
  files[PROFILES] = profilesJs(entries);
  return files;
}

function main(argv) {
  const entries = loadBoards();
  let failed = false;
  for (const e of entries) {
    for (const err of e.errors) {
      console.error(`${rel(e.file)}: ${err.path}: ${err.message}`);
      failed = true;
    }
  }
  if (failed) return 1;
  const files = outputs(entries);
  if (argv.includes("--check")) {
    const stale = Object.keys(files).filter(f => !fs.existsSync(f) || fs.readFileSync(f, "utf8") !== files[f]);
    for (const f of stale) console.error(`out of date: ${rel(f)} (run node sdk/tools/cq-board.js)`);
    return stale.length ? 1 : 0;
  }
  for (const f of Object.keys(files)) {
    fs.writeFileSync(f, files[f]);
    console.log(`wrote ${rel(f)}`);
  }
  console.log(`${entries.length} boards: ${entries.map(e => `${e.board.board} (${e.board.status})`).join(", ")}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, loadBoards, outputs, profileOf, PORTS, CHIPS, PROFILES, BOARDS };
