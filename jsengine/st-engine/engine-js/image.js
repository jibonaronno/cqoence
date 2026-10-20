// Process image: byte-addressed %I / %Q / %M memory shared by the ST program
// and hosts (I/O drivers, Modbus). Layout is little-endian and word-indexed
// like CODESYS: %MW10 = bytes 20..21 = %MB20 + %MB21, %MX20.0 = its low bit,
// %MD5 = %MW10 (low word) + %MW11 (high word).

const LIMITS = require("./limits");

const AREAS = ["I", "Q", "M"];
const SIZE_BYTES = { X: 1, B: 1, W: 2, D: 4, L: 8 };
const DEFAULT_TYPES = { X: "BOOL", B: "BYTE", W: "WORD", D: "DWORD", L: "LWORD" };
const TWO_32 = 4294967296;

// type -> [DataView accessor, bytes]
const CODECS = {
  BYTE: ["Uint8", 1], USINT: ["Uint8", 1], SINT: ["Int8", 1],
  WORD: ["Uint16", 2], UINT: ["Uint16", 2], INT: ["Int16", 2],
  DWORD: ["Uint32", 4], UDINT: ["Uint32", 4], DINT: ["Int32", 4],
  TIME: ["Int32", 4], TOD: ["Uint32", 4], REAL: ["Float32", 4],
  LWORD: ["U64", 8], ULINT: ["U64", 8], LINT: ["I64", 8],
  DATE: ["I64", 8], DT: ["I64", 8], LREAL: ["Float64", 8]
};

// "%MW10" -> { area, size, byte, bit, bytes }
function parseAddress(text) {
  const m = /^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?$/i.exec(String(text).trim());
  if (!m) throw new Error(`Invalid direct address ${text}`);
  const area = m[1].toUpperCase();
  const size = (m[2] || "X").toUpperCase();
  const n = Number(m[3]);
  if (size === "X") {
    if (m[4] === undefined) return { area, size, byte: Math.floor(n / 8), bit: n % 8, bytes: 1 };
    const bit = Number(m[4]);
    if (bit > 7) throw new Error(`${text}: bit number must be 0..7`);
    return { area, size, byte: n, bit, bytes: 1 };
  }
  if (m[4] !== undefined) throw new Error(`${text}: only X (bit) addresses take a bit number`);
  return { area, size, byte: n * SIZE_BYTES[size], bit: 0, bytes: SIZE_BYTES[size] };
}

// Whether an elementary type can be located at an address of this size.
function fits(size, typeName) {
  if (size === "X") return typeName === "BOOL";
  const codec = CODECS[typeName];
  return Boolean(codec) && codec[1] === SIZE_BYTES[size];
}

function normalizeSize(size) {
  const words = {};
  for (const area of AREAS) {
    let n = LIMITS.PROCESS_IMAGE_WORDS;
    if (typeof size === "number") n = size;
    else if (size && size[area] !== undefined) n = size[area];
    if (!(Number.isInteger(n) && n >= 0 && n <= LIMITS.PROCESS_IMAGE_MAX_WORDS)) {
      throw new Error(`Process image size for ${area} must be 0..${LIMITS.PROCESS_IMAGE_MAX_WORDS} words`);
    }
    words[area] = n;
  }
  return words;
}

class ProcessImage {
  // size: words per area (number) or { I, Q, M }; default LIMITS.PROCESS_IMAGE_WORDS.
  constructor(size) {
    this.words = normalizeSize(size);
    this.bytes = {};
    this.views = {};
    for (const area of AREAS) {
      const buffer = new ArrayBuffer(this.words[area] * 2);
      this.bytes[area] = new Uint8Array(buffer);
      this.views[area] = new DataView(buffer);
    }
  }

  clear(areas) {
    for (const area of areas || AREAS) {
      const bytes = this._area(area);
      for (let i = 0; i < bytes.length; i++) bytes[i] = 0;
    }
  }

  _area(area) {
    const bytes = this.bytes[area];
    if (!bytes) throw new Error(`Unknown process image area ${area}`);
    return bytes;
  }

  check(addr, text) {
    if (addr.byte + addr.bytes > this._area(addr.area).length) {
      throw new Error(`${text || "Address"} is outside the process image (${addr.area}: ${this.words[addr.area]} words)`);
    }
  }

  // addr from parseAddress(); type is an elementary type name.
  read(addr, type) {
    if (addr.size === "X") return ((this.bytes[addr.area][addr.byte] >> addr.bit) & 1) === 1;
    const view = this.views[addr.area];
    const kind = CODECS[type][0];
    if (kind === "U64" || kind === "I64") {
      const lo = view.getUint32(addr.byte, true);
      const hi = kind === "I64" ? view.getInt32(addr.byte + 4, true) : view.getUint32(addr.byte + 4, true);
      return hi * TWO_32 + lo;
    }
    return view["get" + kind](addr.byte, true);
  }

  write(addr, type, value) {
    if (addr.size === "X") {
      const bytes = this.bytes[addr.area];
      if (value) bytes[addr.byte] |= 1 << addr.bit;
      else bytes[addr.byte] &= ~(1 << addr.bit) & 0xFF;
      return;
    }
    const view = this.views[addr.area];
    const kind = CODECS[type][0];
    if (kind === "U64" || kind === "I64") {
      const n = Math.trunc(Number(value));
      const hi = Math.floor(n / TWO_32);
      view.setUint32(addr.byte, n - hi * TWO_32, true);
      view.setUint32(addr.byte + 4, ((hi % TWO_32) + TWO_32) % TWO_32, true);
      return;
    }
    view["set" + kind](addr.byte, Number(value), true);
  }

  // Access by address text with the address' natural type (BOOL/BYTE/WORD/DWORD/LWORD).
  get(text) {
    const addr = parseAddress(text);
    this.check(addr, text);
    return this.read(addr, DEFAULT_TYPES[addr.size]);
  }

  set(text, value) {
    const addr = parseAddress(text);
    this.check(addr, text);
    this.write(addr, DEFAULT_TYPES[addr.size], value);
  }

  // Word access, e.g. Modbus registers: readWords("M", 10, 2) = [%MW10, %MW11].
  readWords(area, start, count) {
    this._range(area, start * 2, count * 2);
    const out = [];
    for (let i = 0; i < count; i++) out.push(this.views[area].getUint16((start + i) * 2, true));
    return out;
  }

  writeWords(area, start, words) {
    this._range(area, start * 2, words.length * 2);
    words.forEach((w, i) => this.views[area].setUint16((start + i) * 2, Number(w) & 0xFFFF, true));
  }

  // Bit access, e.g. Modbus coils: bit n = %QX(n / 8).(n % 8).
  readBits(area, start, count) {
    this._range(area, Math.floor(start / 8), Math.ceil((start + count) / 8) - Math.floor(start / 8));
    const bytes = this.bytes[area];
    const out = [];
    for (let n = start; n < start + count; n++) out.push(((bytes[n >> 3] >> (n & 7)) & 1) === 1);
    return out;
  }

  writeBits(area, start, bits) {
    this._range(area, Math.floor(start / 8), Math.ceil((start + bits.length) / 8) - Math.floor(start / 8));
    bits.forEach((b, i) => this.write({ area, size: "X", byte: (start + i) >> 3, bit: (start + i) & 7 }, "BOOL", b));
  }

  _range(area, byte, length) {
    const bytes = this._area(area);
    if (!(Number.isInteger(byte) && Number.isInteger(length) && byte >= 0 && length >= 0 && byte + length <= bytes.length)) {
      throw new Error(`Range is outside the process image (${area}: ${this.words[area]} words)`);
    }
  }
}

module.exports = { ProcessImage, parseAddress, fits, AREAS };
