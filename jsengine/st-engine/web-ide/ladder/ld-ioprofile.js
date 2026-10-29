// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Hardware I/O profiles: which PLC channels exist, their addresses and pins.
// One profile per hardware model (cQoence HLPD-V1, -V2, ...). A profile is
// board data, not part of the ladder file (FORMAT-v2.md §3); a file may name
// its model in meta.hardware. The profiles are generated from the SDK's board
// files (sdk/boards/*/board.json) by sdk/tools/cq-board.js into
// io-profiles/hardware-models.js, which registers them here. A profile with
// "status": "planned" is listed (greyed) but never selected.
//
// The engine's image commands (imgRead / imgWrite) count 16-bit words with
// the low byte first: %IX0.3 is bit 3 of word 0, %IX1.0 is bit 8 of word 0,
// %IW2 is word 2. channels() works that out once for every channel.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../../engine-js/index"), require("./io-profiles/hardware-models"));
  } else {
    root.LD = root.LD || {};
    root.LD.ioprofile = factory(root.STEngine, []);
  }
})(typeof self !== "undefined" ? self : this, function (E, builtIn) {
  // group key -> { short name, process image area, address size }
  const GROUPS = {
    digitalInputs:  { kind: "DI", area: "I", size: "X", type: "BOOL" },
    digitalOutputs: { kind: "DO", area: "Q", size: "X", type: "BOOL" },
    analogInputs:   { kind: "AI", area: "I", size: "W", type: "INT" }
  };

  const registry = new Map();
  const aliases = new Map();          // older id -> model id
  let fallback = null;

  function check(profile) {
    const errors = [];
    const add = (path, message) => errors.push({ path, message });
    if (!profile || typeof profile !== "object") return [{ path: "", message: "profile must be an object" }];
    if (typeof profile.profile !== "string" || !/^[a-z0-9-]+$/.test(profile.profile)) add("profile", "must be an id like \"hlpd-v1\"");
    if (typeof profile.title !== "string") add("title", "must be a string");
    if (profile.status !== undefined && profile.status !== "available" && profile.status !== "planned") add("status", "must be \"available\" or \"planned\"");
    if (profile.aliases !== undefined && !(Array.isArray(profile.aliases) && profile.aliases.every(a => typeof a === "string"))) add("aliases", "must be a list of ids");
    const names = new Set();
    const addresses = new Map();
    const gpios = new Map();
    for (const key of Object.keys(GROUPS)) {
      const list = profile[key] === undefined ? [] : profile[key];
      if (!Array.isArray(list)) { add(key, "must be an array"); continue; }
      const g = GROUPS[key];
      list.forEach((ch, i) => {
        const path = `${key}[${i}]`;
        if (typeof ch.name !== "string" || ch.name === "") return add(`${path}.name`, "must be a string");
        if (names.has(ch.name)) add(`${path}.name`, `duplicate channel "${ch.name}"`);
        names.add(ch.name);
        let info;
        try {
          info = E.parseAddress(ch.address);
        } catch (error) {
          return add(`${path}.address`, error.message);
        }
        if (info.area !== g.area || info.size !== g.size) add(`${path}.address`, `${g.kind} channels need %${g.area}${g.size} addresses`);
        const key2 = `${info.area}${info.byte}.${info.bit}${info.size}`;
        if (addresses.has(key2)) add(`${path}.address`, `${ch.address} is also used by ${addresses.get(key2)}`);
        addresses.set(key2, ch.name);
        if (ch.gpio !== undefined) {
          if (!Number.isInteger(ch.gpio) || ch.gpio < 0) add(`${path}.gpio`, "must be a pin number");
          else if (gpios.has(ch.gpio)) add(`${path}.gpio`, `GPIO${ch.gpio} is also used by ${gpios.get(ch.gpio)}`);
          else gpios.set(ch.gpio, ch.name);
        }
        if (g.kind === "AI" && !(Array.isArray(ch.raw) && ch.raw.length === 2 && ch.raw[0] < ch.raw[1])) {
          add(`${path}.raw`, "must be [min, max]");
        }
      });
    }
    return errors;
  }

  function register(profile) {
    const errors = check(profile);
    if (errors.length) {
      throw new Error(`I/O profile ${profile && profile.profile}: ${errors.map(e => `${e.path}: ${e.message}`).join("; ")}`);
    }
    registry.set(profile.profile, profile);
    for (const alias of profile.aliases || []) aliases.set(alias, profile.profile);
    if (!fallback && isAvailable(profile)) fallback = profile.profile;
    return profile;
  }

  const isAvailable = profile => Boolean(profile) && profile.status !== "planned";

  // The profile of a model id (or an older id such as "esp32s3-devkitc-1"),
  // or null if there is none.
  function find(id) {
    if (id === null || id === undefined) return null;
    return registry.get(id) || registry.get(aliases.get(id)) || null;
  }

  // The profile to use for an id: that model if it exists and is available,
  // else the default (the first available model).
  function get(id) {
    const p = find(id);
    return isAvailable(p) ? p : registry.get(fallback) || null;
  }

  const list = () => Array.from(registry.values());

  // How a channel is wired, for labels: "GPIO8", "EXP_DI P00", or "".
  function pinLabel(ch) {
    if (ch.pin) return ch.pin;
    return ch.gpio !== undefined ? `GPIO${ch.gpio}` : "";
  }

  // Flat channel list with image positions:
  // { kind, name, address, pin, gpio, adc, raw, area, size, byte, bit, word, wordBit, type }
  function channels(profile) {
    const out = [];
    for (const key of Object.keys(GROUPS)) {
      const g = GROUPS[key];
      for (const ch of profile[key] || []) {
        const info = E.parseAddress(ch.address);
        out.push(Object.assign({}, ch, {
          kind: g.kind, area: info.area, size: info.size, byte: info.byte, bit: info.bit,
          word: Math.floor(info.byte / 2),
          wordBit: info.size === "X" ? (info.byte % 2) * 8 + info.bit : null,
          type: g.type
        }));
      }
    }
    return out;
  }

  // Channel at an address (compared after parsing, so %IX0.0 and %ix0.0 match).
  function findChannel(profile, address) {
    let info;
    try {
      info = E.parseAddress(address);
    } catch (_error) {
      return null;
    }
    return channels(profile).find(c => c.area === info.area && c.size === info.size &&
      c.byte === info.byte && c.bit === info.bit) || null;
  }

  // Channels whose address can hold a variable of this type.
  function fitting(profile, type) {
    return channels(profile).filter(c => E.fits(c.size, type));
  }

  // Words to poll per area: { I: { start, count }, Q: { start, count } }.
  function imageWindow(profile) {
    const win = {};
    for (const c of channels(profile)) {
      const w = win[c.area];
      if (!w) win[c.area] = { start: c.word, end: c.word };
      else { w.start = Math.min(w.start, c.word); w.end = Math.max(w.end, c.word); }
    }
    for (const area of Object.keys(win)) win[area] = { start: win[area].start, count: win[area].end - win[area].start + 1 };
    return win;
  }

  // Value of a channel from polled words { start, words } of its area.
  function readChannel(ch, block) {
    if (!block) return null;
    const i = ch.word - block.start;
    if (i < 0 || i >= block.words.length) return null;
    const word = block.words[i] & 0xFFFF;
    return ch.size === "X" ? Boolean(word & (1 << ch.wordBit)) : word;
  }

  // The words to write for an area, built from channel values { name: value }.
  // Words with no channel in `values` are left out. Returns [{ start, words }].
  function composeWords(profile, area, values) {
    const words = new Map();
    for (const c of channels(profile)) {
      if (c.area !== area || !Object.prototype.hasOwnProperty.call(values, c.name)) continue;
      let w = words.get(c.word) || 0;
      if (c.size === "X") w = values[c.name] ? w | (1 << c.wordBit) : w & ~(1 << c.wordBit);
      else w = Math.max(0, Math.min(0xFFFF, Math.round(Number(values[c.name]) || 0)));
      words.set(c.word, w);
    }
    // Group consecutive words into runs for imgWrite.
    const runs = [];
    for (const index of Array.from(words.keys()).sort((a, b) => a - b)) {
      const last = runs[runs.length - 1];
      if (last && last.start + last.words.length === index) last.words.push(words.get(index));
      else runs.push({ start: index, words: [words.get(index)] });
    }
    return runs;
  }

  for (const profile of builtIn) register(profile);

  return { GROUPS, check, register, get, find, isAvailable, list, channels, pinLabel, findChannel, fitting, imageWindow, readChannel, composeWords };
});
