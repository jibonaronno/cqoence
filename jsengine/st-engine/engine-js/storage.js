// Runtime storage helpers shared by the VM and the debugger: cloning values,
// assignment coercion by runtime type, references for VAR_IN_OUT, RETAIN
// handling and resolution of variable paths such as "Main.Motor.Speed".

const types = require("./types");
const stdlib = require("./stdlib");
const values = require("./values");

function isRef(v) {
  return v !== null && typeof v === "object" && v.$ref === true;
}

function makeRef(c, k) {
  return { $ref: true, c, k };
}

// Deep copy; turns template markers { $fb } into live standard FB instances.
function clone(v) {
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = clone(v[i]);
    return out;
  }
  if (v !== null && typeof v === "object") {
    if (v.$fb) {
      const instance = stdlib.instantiate(v.$fb);
      if (v.init) Object.assign(instance, v.init);
      return instance;
    }
    if (v.$ref) return v;
    if (typeof v.execute === "function") {
      const copy = stdlib.instantiate(v.kind);
      for (const key of Object.keys(v)) if (typeof v[key] !== "function") copy[key] = v[key];
      return copy;
    }
  }
  return v;
}

function coerceTo(value, desc) {
  switch (desc.k) {
    case "e": return types.coerce(value, desc.n, desc.len);
    case "en": {
      const n = Math.trunc(Number(value));
      if (desc.nums.indexOf(n) === -1) throw new Error(`${value} is not a valid ${desc.d}`);
      return n;
    }
    case "sr": {
      const n = types.coerce(value, desc.n);
      if (n < desc.lo || n > desc.hi) throw new Error(`Value ${n} is outside the subrange ${desc.d}`);
      return n;
    }
    case "a":
      if (!Array.isArray(value)) throw new Error(`Cannot assign this value to ${desc.d}`);
      if (value.length !== desc.size) throw new Error(`Array value does not match ${desc.d}`);
      return clone(value);
    case "st":
      if (!Array.isArray(value)) throw new Error(`Cannot assign this value to ${desc.d}`);
      if (value.length !== desc.f.length) throw new Error(`Structure value does not match ${desc.d}`);
      return clone(value);
  }
  throw new Error(`Cannot assign to function block ${desc.d}`);
}

function isScalarDesc(desc) {
  return desc.k === "e" || desc.k === "en" || desc.k === "sr";
}

function format(value, desc) {
  if (desc.k === "en") {
    const i = desc.nums.indexOf(value);
    return i === -1 ? String(value) : desc.names[i];
  }
  return values.formatElementary(value, desc.n);
}

// Accepts ST literal text (or a JS primitive) for a scalar runtime type.
function parseFor(input, desc) {
  if (!isScalarDesc(desc)) throw new Error(`Cannot force structured value of type ${desc.d}`);
  if (typeof input !== "string") return coerceTo(input, desc);
  if (desc.k === "en") {
    const text = input.trim().replace(/^\w+#/, "").toUpperCase();
    const i = desc.names.map(n => n.toUpperCase()).indexOf(text);
    return coerceTo(i === -1 ? Number(text) : desc.nums[i], desc);
  }
  return coerceTo(values.parseElementary(input, desc.n), desc);
}

// ---------------------------------------------------------- RETAIN data

function kept(flags, mode) {
  return flags.persistent || (mode === "warm" && flags.retain);
}

function carryInside(program, oldValue, newValue, desc, mode) {
  if (desc.k === "fb") {
    program.pous[desc.pou].vars.forEach((v, slot) => {
      if (v.ref) return;
      if (kept(v, mode)) newValue[slot] = clone(oldValue[slot]);
      else carryInside(program, oldValue[slot], newValue[slot], program.types[v.t], mode);
    });
  } else if (desc.k === "a") {
    const element = program.types[desc.e];
    if (element.k !== "fb" && element.k !== "a") return;
    for (let i = 0; i < newValue.length; i++) carryInside(program, oldValue[i], newValue[i], element, mode);
  }
}

// Copies RETAIN (warm restart) and PERSISTENT (warm and cold) values.
function carryOver(program, oldGlobals, newGlobals, mode) {
  program.globals.forEach((g, slot) => {
    if (kept(g, mode)) newGlobals[slot] = clone(oldGlobals[slot]);
    else carryInside(program, oldGlobals[slot], newGlobals[slot], program.types[g.t], mode);
  });
}

// --------------------------------------------------------------- paths

function parsePath(text) {
  const source = String(text).trim();
  let match = /^(%[IQM][XBWDL]\d+(?:\.\d+)*|[A-Za-z_]\w*)/i.exec(source);
  if (!match) throw new Error(`Invalid variable path ${text}`);
  const segments = [{ name: match[1] }];
  let rest = source.slice(match[0].length);
  while (rest.length > 0) {
    if ((match = /^\.([A-Za-z_]\w*)/.exec(rest))) {
      segments.push({ name: match[1] });
    } else if ((match = /^\[\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\]/.exec(rest))) {
      segments.push({ index: match[1].split(",").map(Number) });
    } else {
      throw new Error(`Invalid variable path ${text}`);
    }
    rest = rest.slice(match[0].length);
  }
  return segments;
}

// Returns { c, k, desc } for a path. With a single program instance, its
// variables can be named without the instance prefix.
function locate(program, globals, text) {
  const segments = parsePath(text);
  const first = segments[0].name.toUpperCase();
  let slot = program.globalIndex[first];
  let i = 1;
  if (slot === undefined) {
    if (program.instances.length !== 1) throw new Error(`Unknown variable ${segments[0].name}`);
    slot = program.instances[0].slot;
    i = 0;
  }
  let c = globals;
  let k = slot;
  let desc = program.types[program.globals[slot].t];

  for (; i < segments.length; i++) {
    const seg = segments[i];
    const value = c[k];
    if (seg.name !== undefined) {
      const upper = seg.name.toUpperCase();
      if (desc.k === "st") {
        const f = desc.f.map(x => x.n.toUpperCase()).indexOf(upper);
        if (f === -1) throw new Error(`${desc.d} has no field ${seg.name}`);
        c = value;
        k = f;
        desc = program.types[desc.f[f].t];
      } else if (desc.k === "fb") {
        const pou = program.pous[desc.pou];
        const s = pou.index[upper];
        if (s === undefined) throw new Error(`Unknown variable ${seg.name}`);
        c = value;
        k = s;
        desc = program.types[pou.vars[s].t];
        if (pou.vars[s].ref) {
          const r = c[k];
          if (!isRef(r)) throw new Error(`${seg.name} is not connected`);
          c = r.c;
          k = r.k;
        }
      } else if (desc.k === "sfb") {
        const ft = stdlib.fieldType(desc.n, upper);
        if (!ft) throw new Error(`${desc.n} has no field ${seg.name}`);
        c = value;
        k = upper;
        desc = { k: "e", n: ft, d: ft };
      } else {
        throw new Error(`${text}: ${seg.name} is not a member`);
      }
    } else {
      if (desc.k !== "a" || seg.index.length !== desc.dims.length) throw new Error(`${text}: invalid index`);
      let offset = 0;
      desc.dims.forEach((d, j) => {
        const n = seg.index[j];
        if (n < d[0] || n >= d[0] + d[1]) throw new Error(`Index ${n} out of bounds [${d[0]}..${d[0] + d[1] - 1}]`);
        offset = offset * d[1] + (n - d[0]);
      });
      c = value;
      k = offset;
      desc = program.types[desc.e];
    }
  }
  return { c, k, desc };
}

module.exports = {
  isRef, makeRef, clone, coerceTo, isScalarDesc, format, parseFor, carryOver, parsePath, locate
};
