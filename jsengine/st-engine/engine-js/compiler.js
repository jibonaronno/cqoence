// Compiles an IEC 61131-3 Structured Text unit to flat bytecode.
//
// Storage model: every value lives in a JS array slot. Globals, program and
// function block instances, function locals, structs and arrays are arrays;
// standard FB instances are objects keyed by field name. A storage location
// is therefore (container, key), which is what ADDR / FIELD / INDEX build on
// the stack and LOADX / STOREX consume. VAR_IN_OUT parameters hold a
// reference { $ref, c, k } to the caller's location.
//
// Each instruction carries the source `line`; `stmt: true` marks the first
// instruction of a statement (line stepping and breakpoints stop there).

const { parse } = require("./parser");
const types = require("./types");
const stdlib = require("./stdlib");
const functions = require("./functions");
const LIMITS = require("./limits");
const image = require("./image");

const ARITHMETIC = { "+": "ADD", "-": "SUB", "*": "MUL", "/": "DIV", MOD: "MOD", "**": "POW" };
const COMPARISON = { "=": "EQ", "<>": "NE", "<": "LT", "<=": "LE", ">": "GT", ">=": "GE" };
const LOGICAL = { AND: true, OR: true, XOR: true };
const PARAM_SECTIONS = { VAR_INPUT: true, VAR_IN_OUT: true, VAR_OUTPUT: true };
const EN_ENO = { EN: true, ENO: true };
const ADDRESS_TYPES = { X: "BOOL", B: "BYTE", W: "WORD", D: "DWORD", L: "LWORD" };

const ANY_INT = { kind: "elem", name: "ANY_INT" };
const ANY_REAL = { kind: "elem", name: "ANY_REAL" };
const ELEM_CACHE = {};

function elem(name, length) {
  if (name === "ANY_INT") return ANY_INT;
  if (name === "ANY_REAL") return ANY_REAL;
  if (name === "STRING" || name === "WSTRING") {
    return { kind: "elem", name, length: length === undefined ? LIMITS.STRING_DEFAULT_LENGTH : length };
  }
  if (!ELEM_CACHE[name]) ELEM_CACHE[name] = { kind: "elem", name };
  return ELEM_CACHE[name];
}

function elemName(t) {
  if (!t) return null;
  if (t.kind === "elem" || t.kind === "subrange") return t.name;
  return null;
}

function isScalar(t) {
  return t.kind === "elem" || t.kind === "enum" || t.kind === "subrange";
}

function typeName(t) {
  if (t.alias) return t.alias;
  switch (t.kind) {
    case "elem":
      return t.length !== undefined && t.length !== LIMITS.STRING_DEFAULT_LENGTH ? `${t.name}[${t.length}]` : t.name;
    case "subrange": return `${t.name}(${t.lo}..${t.hi})`;
    case "array": return `ARRAY[${t.dims.map(d => d.lo + ".." + d.hi).join(",")}] OF ${typeName(t.elem)}`;
    default: return t.name;
  }
}

function located(message, line) {
  const error = new Error(line ? `${message} (line ${line})` : message);
  if (line) error.line = line;
  return error;
}

function compile(input) {
  const unit = typeof input === "string" ? parse(input) : input;

  const code = [];
  const rtTypes = [];
  const typeIds = new Map();
  const templates = [];
  const typeDecls = new Map();     // UPPER -> { decl, type, resolving }
  const enumValues = new Map();    // UPPER value name -> [{ type, number }]
  const stdfbTypes = {};
  const pous = [];
  const pouIndex = new Map();      // UPPER -> POU record
  const globals = { vars: [], index: new Map() };
  const addresses = new Map();
  const instances = [];
  const tasks = [];

  let ctx = null;                  // { pou, loops, returns } while compiling a POU body
  let currentLine = null;
  let pendingStatement = false;

  // ------------------------------------------------------------- emitting

  function emit(op, arg) {
    const instruction = arg === undefined ? { op } : { op, arg };
    instruction.line = currentLine;
    if (pendingStatement) {
      instruction.stmt = true;
      pendingStatement = false;
    }
    code.push(instruction);
    return code.length - 1;
  }

  function markStatement(line) {
    currentLine = line;
    pendingStatement = true;
  }

  function withLine(line, body) {
    try {
      return body();
    } catch (error) {
      if (error.line === undefined && line) {
        error.line = line;
        error.message += ` (line ${line})`;
      }
      throw error;
    }
  }

  function addTemplate(value) {
    templates.push(value);
    return templates.length - 1;
  }

  function typeId(t) {
    if (typeIds.has(t)) return typeIds.get(t);
    const id = rtTypes.length;
    typeIds.set(t, id);
    rtTypes.push(null);
    let desc;
    switch (t.kind) {
      case "elem":
        desc = { k: "e", n: t.name };
        if (t.length !== undefined) desc.len = t.length;
        break;
      case "enum": desc = { k: "en", n: t.name, names: t.values, nums: t.numbers }; break;
      case "subrange": desc = { k: "sr", n: t.name, lo: t.lo, hi: t.hi }; break;
      case "array": desc = { k: "a", dims: t.dims.map(d => [d.lo, d.size]), e: typeId(t.elem), size: t.size }; break;
      case "struct": desc = { k: "st", n: t.name, f: t.fields.map(f => ({ n: f.name, t: typeId(f.type) })) }; break;
      case "fb": desc = { k: "fb", n: t.name, pou: t.pou.index }; break;
      case "stdfb": desc = { k: "sfb", n: t.name }; break;
      default: throw new Error(`Internal: no runtime type for ${t.kind}`);
    }
    desc.d = typeName(t);
    rtTypes[id] = desc;
    return id;
  }

  // ---------------------------------------------------------------- types

  function constInt(node, what) {
    const c = constEval(node);
    if (!c || typeof c.value !== "number" || !Number.isInteger(c.value)) {
      throw located(`${what} must be a constant integer`, node.line);
    }
    return c.value;
  }

  function resolveTypeRef(ref) {
    switch (ref.kind) {
      case "named": return namedType(ref);
      case "array": {
        if (ref.dims.length > LIMITS.ARRAY_MAX_DIMENSIONS) throw located("Too many array dimensions", ref.line);
        const dims = ref.dims.map(d => {
          const lo = constInt(d.lo, "Array bound");
          const hi = constInt(d.hi, "Array bound");
          if (hi < lo) throw located(`Invalid array bounds [${lo}..${hi}]`, ref.line);
          return { lo, hi, size: hi - lo + 1 };
        });
        const size = dims.reduce((n, d) => n * d.size, 1);
        if (size > LIMITS.ARRAY_MAX_ELEMENTS) throw located(`Array exceeds ${LIMITS.ARRAY_MAX_ELEMENTS} elements`, ref.line);
        return { kind: "array", dims, elem: resolveTypeRef(ref.of), size };
      }
      case "struct": {
        const t = { kind: "struct", name: "STRUCT", fields: [], index: new Map() };
        for (const decl of ref.fields) {
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            if (t.index.has(upper)) throw located(`Duplicate field ${name}`, decl.line);
            const type = resolveTypeRef(decl.typeRef);
            if (type.kind === "fb" || type.kind === "stdfb") {
              throw located("Function block instances are not supported in STRUCT", decl.line);
            }
            t.index.set(upper, t.fields.length);
            t.fields.push({ name, type, init: decl.init, line: decl.line });
          }
        }
        return t;
      }
      case "enum": {
        const t = { kind: "enum", name: "ENUM", values: [], numbers: [] };
        let next = 0;
        for (const v of ref.values) {
          const number = v.value ? constInt(v.value, "Enumeration value") : next;
          if (t.values.indexOf(v.name) !== -1) throw located(`Duplicate enumeration value ${v.name}`, ref.line);
          t.values.push(v.name);
          t.numbers.push(number);
          next = number + 1;
          const upper = v.name.toUpperCase();
          if (!enumValues.has(upper)) enumValues.set(upper, []);
          enumValues.get(upper).push({ type: t, number });
        }
        t.init = t.numbers[0];
        return t;
      }
      case "subrange": {
        const base = types.canonicalType(ref.name);
        if (!types.isInteger(base)) throw located(`Subrange base must be an integer type, not ${ref.name}`, ref.line);
        const lo = constInt(ref.lo, "Subrange limit");
        const hi = constInt(ref.hi, "Subrange limit");
        if (hi < lo) throw located(`Invalid subrange ${lo}..${hi}`, ref.line);
        return { kind: "subrange", name: base, lo, hi, init: lo };
      }
    }
    throw located(`Unsupported type form ${ref.kind}`, ref.line);
  }

  function namedType(ref) {
    const name = types.canonicalType(ref.name);
    if (name === "STRING" || name === "WSTRING") {
      const length = ref.length ? constInt(ref.length, "String length") : undefined;
      if (length !== undefined && (length < 1 || length > LIMITS.STRING_MAX_LENGTH)) {
        throw located(`String length must be 1..${LIMITS.STRING_MAX_LENGTH}`, ref.line);
      }
      return elem(name, length);
    }
    if (types.isElementaryType(name)) return elem(name);
    if (typeDecls.has(name)) return resolveDeclaredType(name);
    if (stdlib.isFunctionBlock(name)) {
      if (!stdfbTypes[name]) stdfbTypes[name] = { kind: "stdfb", name };
      return stdfbTypes[name];
    }
    const pou = pouIndex.get(name);
    if (pou && pou.kind === "FUNCTION_BLOCK") return pou.fbType;
    if (pou) throw located(`${pou.kind} ${pou.name} cannot be used as a data type`, ref.line);
    throw located(`Unknown type: ${ref.name}`, ref.line);
  }

  function resolveDeclaredType(upper) {
    const entry = typeDecls.get(upper);
    if (entry.type) return entry.type;
    if (entry.resolving) throw located(`Recursive type definition ${entry.decl.name}`, entry.decl.line);
    entry.resolving = true;
    const decl = entry.decl;
    let t = withLine(decl.line, () => resolveTypeRef(decl.typeRef));
    if (decl.typeRef.kind === "struct" || decl.typeRef.kind === "enum") t.name = decl.name;
    else t = Object.assign({}, t, { alias: decl.name });
    entry.type = t;
    if (decl.init) t.init = withLine(decl.line, () => initValue(decl.init, t));
    entry.resolving = false;
    return t;
  }

  // ------------------------------------------------------- initial values

  function defaultTemplate(t) {
    if (t.init !== undefined) return t.init;
    switch (t.kind) {
      case "elem": return types.defaultValue(t.name);
      case "enum": return t.numbers[0];
      case "subrange": return t.lo;
      case "array": {
        const element = defaultTemplate(t.elem);
        const items = new Array(t.size);
        for (let i = 0; i < t.size; i++) items[i] = element;
        return items;
      }
      case "struct":
        return t.fields.map(f => (f.init ? withLine(f.line, () => initValue(f.init, f.type)) : defaultTemplate(f.type)));
      case "fb": return pouTemplate(t.pou);
      case "stdfb": return { $fb: t.name };
    }
    throw new Error(`Internal: no default for ${t.kind}`);
  }

  function initValue(init, t) {
    if (init.type === "ArrayInit") {
      if (t.kind !== "array") throw located(`Array initializer used for ${typeName(t)}`, init.line);
      const items = defaultTemplate(t).slice();
      let i = 0;
      for (const item of init.items) {
        const value = item.value ? initValue(item.value, t.elem) : defaultTemplate(t.elem);
        for (let n = 0; n < item.count; n++) {
          if (i >= t.size) throw located("Too many initial values for array", init.line);
          items[i++] = value;
        }
      }
      return items;
    }
    if (init.type === "StructInit") {
      if (t.kind === "struct") {
        const fields = defaultTemplate(t).slice();
        for (const f of init.fields) {
          const i = t.index.get(f.name.toUpperCase());
          if (i === undefined) throw located(`${typeName(t)} has no field ${f.name}`, init.line);
          fields[i] = initValue(f.value, t.fields[i].type);
        }
        return fields;
      }
      if (t.kind === "fb") {
        const vars = pouTemplate(t.pou).slice();
        for (const f of init.fields) {
          const v = t.pou.varIndex.get(f.name.toUpperCase());
          if (!v || v.alias || v.ref) throw located(`${t.name} has no initializable member ${f.name}`, init.line);
          vars[v.slot] = initValue(f.value, v.type);
        }
        return vars;
      }
      if (t.kind === "stdfb") {
        const marker = { $fb: t.name, init: {} };
        for (const f of init.fields) {
          const upper = f.name.toUpperCase();
          const ft = stdlib.fieldType(t.name, upper, "inputs");
          if (!ft) throw located(`${t.name} has no input ${f.name}`, init.line);
          marker.init[upper] = initValue(f.value, elem(ft));
        }
        return marker;
      }
      throw located(`Structure initializer used for ${typeName(t)}`, init.line);
    }
    const c = constEval(boolLiteral(t, init));
    if (!c) throw located("Initial value must be a constant expression", init.line);
    return constTo(c, t, init.line);
  }

  function constTo(c, t, line) {
    if (t.kind === "enum") {
      if (c.type !== t) throw located(`Value is not of enumeration ${typeName(t)}`, line);
      return c.value;
    }
    if (t.kind === "elem" || t.kind === "subrange") {
      const source = elemName(c.type);
      if (types.isStringType(t.name) !== (source !== null && types.isStringType(source))) {
        throw located(`Cannot initialize ${typeName(t)} with this value`, line);
      }
      if (t.name === "BOOL" && source !== "BOOL") {
        throw located(`Cannot initialize BOOL with ${typeName(c.type)} (use TRUE, FALSE, 0 or 1)`, line);
      }
      const value = types.coerce(c.value, t.name, t.length);
      if (t.kind === "subrange" && (value < t.lo || value > t.hi)) {
        throw located(`Value ${value} outside subrange ${t.lo}..${t.hi}`, line);
      }
      return value;
    }
    throw located(`Cannot initialize ${typeName(t)} with a single value`, line);
  }

  // Compile-time evaluation; returns { value, type } or null.
  function constEval(node) {
    switch (node.type) {
      case "Literal": {
        const t = literalType(node);
        return { value: literalValue(node, t), type: t };
      }
      case "EnumLiteral": {
        const r = enumLiteral(node);
        return { value: r.number, type: r.type };
      }
      case "Identifier": {
        const d = lookup(node.name);
        if (!d) return null;
        if (d.enumValue) return { value: d.enumValue.number, type: d.enumValue.type };
        if (d.constValue !== undefined && isScalar(d.type)) return { value: d.constValue, type: d.type };
        return null;
      }
      case "Unary": {
        const a = constEval(node.argument);
        if (!a) return null;
        if (node.operator === "+") return a;
        if (node.operator === "-") return { value: -a.value, type: a.type };
        const n = elemName(a.type);
        if (n === "BOOL") return { value: !a.value, type: a.type };
        if (n && (types.isInteger(n) || n === "ANY_INT")) {
          return { value: types.bitNot(a.value, functions.concrete(n)), type: a.type };
        }
        return null;
      }
      case "Binary": {
        const l = constEval(node.left);
        const r = constEval(node.right);
        if (!l || !r) return null;
        const ln = elemName(l.type);
        const rn = elemName(r.type);
        const op = node.operator;
        if (COMPARISON[op]) {
          const map = { EQ: l.value === r.value, NE: l.value !== r.value, LT: l.value < r.value,
            LE: l.value <= r.value, GT: l.value > r.value, GE: l.value >= r.value };
          return { value: map[COMPARISON[op]], type: elem("BOOL") };
        }
        if (!ln || !rn) return null;
        if (LOGICAL[op]) {
          if (ln === "BOOL" && rn === "BOOL") return { value: types.bitwise(op, l.value, r.value, "BOOL"), type: elem("BOOL") };
          const t = functions.commonType(ln, rn);
          return { value: types.bitwise(op, l.value, r.value, functions.concrete(t)), type: elem(t) };
        }
        if (!ARITHMETIC[op] || !functions.isNumLike(ln) || !functions.isNumLike(rn)) return null;
        const t = op === "**" ? "LREAL" : functions.commonType(ln, rn);
        let value;
        switch (op) {
          case "+": value = l.value + r.value; break;
          case "-": value = l.value - r.value; break;
          case "*": value = l.value * r.value; break;
          case "**": value = Math.pow(l.value, r.value); break;
          default:
            if (r.value === 0) throw located("Division by zero in constant expression", node.line);
            value = op === "MOD" ? l.value % r.value
              : functions.isIntLike(t) ? Math.trunc(l.value / r.value) : l.value / r.value;
        }
        return { value, type: elem(t) };
      }
    }
    return null;
  }

  function literalType(node) {
    if (!node.typed) return elem(node.litType);
    const name = types.canonicalType(node.litType);
    if (!types.isElementaryType(name)) throw located(`Invalid typed literal ${node.litType}#`, node.line);
    if (types.isStringType(name) !== (typeof node.value === "string")) {
      throw located(`Invalid ${name} literal`, node.line);
    }
    if (typeof node.value === "number" && !Number.isInteger(node.value) && !types.isReal(name)) {
      throw located(`${name} literal must be an integer`, node.line);
    }
    return elem(name);
  }

  function literalValue(node, t) {
    return node.typed ? types.coerce(node.value, t.name, t.length) : node.value;
  }

  function enumLiteral(node) {
    const upper = node.typeName.toUpperCase();
    const t = typeDecls.has(upper) ? resolveDeclaredType(upper) : null;
    if (!t || t.kind !== "enum") throw located(`${node.typeName} is not an enumeration type`, node.line);
    const i = t.values.map(v => v.toUpperCase()).indexOf(node.name.toUpperCase());
    if (i === -1) throw located(`${node.typeName} has no value ${node.name}`, node.line);
    return { type: t, number: t.numbers[i] };
  }

  // ------------------------------------------------------------ variables

  function lookup(name) {
    const upper = name.toUpperCase();
    if (ctx && ctx.pou) {
      const v = ctx.pou.varIndex.get(upper);
      if (v) return v.alias ? globalDesc(v.alias, v.constant) : localDesc(v);
    }
    const g = globals.index.get(upper);
    if (g) return globalDesc(g, false);
    const values = enumValues.get(upper);
    if (values) {
      if (values.length > 1) throw new Error(`Enumeration value ${name} is ambiguous; write Type#${name}`);
      return { enumValue: values[0] };
    }
    return null;
  }

  function localDesc(v) {
    return { scope: "S", slot: v.slot, type: v.type, ref: Boolean(v.ref), constant: Boolean(v.constant),
      constValue: v.constValue, name: v.name };
  }

  function globalDesc(g, constant) {
    return { scope: "G", slot: g.slot, type: g.type, ref: false, constant: Boolean(g.constant || constant),
      constValue: g.constValue, name: g.name };
  }

  function addressVar(address, declaredType, line) {
    const existing = addresses.get(address);
    if (existing) {
      if (declaredType && typeName(declaredType) !== typeName(existing.type)) {
        throw located(`${address} expects ${typeName(existing.type)}, got ${typeName(declaredType)}`, line);
      }
      return existing;
    }
    const t = declaredType || elem(ADDRESS_TYPES[address[2]]);
    if (t.kind !== "elem") throw located(`${address} must have an elementary type`, line);
    let info;
    try {
      info = image.parseAddress(address);
    } catch (error) {
      throw located(error.message, line);
    }
    if (!image.fits(info.size, t.name)) throw located(`${address} cannot hold ${typeName(t)}`, line);
    const g = { name: address, type: t, slot: globals.vars.length, section: "ADDRESS", address, line, template: defaultTemplate(t) };
    globals.vars.push(g);
    globals.index.set(address, g);
    addresses.set(address, g);
    return g;
  }

  function declareGlobal(name, t, qualifiers, init, line) {
    const upper = name.toUpperCase();
    if (globals.index.has(upper)) throw located(`Duplicate global ${name}`, line);
    const g = {
      name, type: t, slot: globals.vars.length, section: "VAR_GLOBAL", line,
      constant: qualifiers.constant, retain: qualifiers.retain, persistent: qualifiers.persistent
    };
    g.template = init ? withLine(line, () => initValue(init, t)) : defaultTemplate(t);
    if (g.constant && isScalar(t)) g.constValue = g.template;
    globals.vars.push(g);
    globals.index.set(upper, g);
    return g;
  }

  function declareGlobalBlock(block) {
    for (const decl of block.decls) {
      for (const name of decl.names) {
        withLine(decl.line, () => {
          const t = resolveTypeRef(decl.typeRef);
          if (decl.location) {
            if (globals.index.has(name.toUpperCase())) throw new Error(`Duplicate global ${name}`);
            globals.index.set(name.toUpperCase(), addressVar(decl.location, t, decl.line));
          } else {
            declareGlobal(name, t, block.qualifiers, decl.init, decl.line);
          }
        });
      }
    }
  }

  // ---------------------------------------------------------------- POUs

  function registerPou(node) {
    const upper = node.name.toUpperCase();
    if (pouIndex.has(upper) || typeDecls.has(upper) || types.isElementaryType(upper) ||
        stdlib.isFunctionBlock(upper) || functions.isStandardFunction(upper)) {
      throw located(`Name ${node.name} is already defined`, node.line);
    }
    const rec = {
      name: node.name, kind: node.kind, node, index: pous.length,
      vars: [], varIndex: new Map(), positional: [], slotCount: 0,
      state: "new", templateArr: null, templateId: -1, entry: -1, returnType: null
    };
    if (node.kind !== "FUNCTION") rec.fbType = { kind: "fb", name: node.name, pou: rec };
    pous.push(rec);
    pouIndex.set(upper, rec);
  }

  function addVar(rec, v) {
    const upper = v.name.toUpperCase();
    if (rec.varIndex.has(upper)) throw new Error(`Duplicate declaration of ${v.name}`);
    if (!v.alias) v.slot = rec.slotCount++;
    rec.vars.push(v);
    rec.varIndex.set(upper, v);
    return v;
  }

  function addHidden(rec, t) {
    const v = addVar(rec, { name: `$tmp${rec.slotCount}`, type: t, section: "VAR", hidden: true });
    rec.templateArr.push(defaultTemplate(t));
    return localDesc(v);
  }

  function layout(rec) {
    if (rec.state === "done") return;
    if (rec.state === "busy") throw located(`${rec.name} contains an instance of itself`, rec.node.line);
    rec.state = "busy";
    const saved = ctx;
    ctx = { pou: rec };
    const node = rec.node;

    if (rec.kind === "FUNCTION" && node.returnType) {
      rec.returnType = withLine(node.line, () => resolveTypeRef(node.returnType));
      if (!isScalar(rec.returnType) && rec.returnType.kind !== "array" && rec.returnType.kind !== "struct") {
        throw located("A FUNCTION cannot return a function block", node.line);
      }
      addVar(rec, { name: rec.name, type: rec.returnType, section: "RETURN", template: defaultTemplate(rec.returnType) });
    }

    for (const block of node.varBlocks) {
      const section = block.section;
      const q = block.qualifiers;
      if (section === "VAR_GLOBAL" && rec.kind !== "PROGRAM") {
        throw located(`VAR_GLOBAL is not allowed in a ${rec.kind}`, block.line);
      }
      if (rec.kind === "FUNCTION" && (q.retain || q.persistent)) {
        throw located("RETAIN / PERSISTENT are not allowed in a FUNCTION", block.line);
      }
      if (section === "VAR_GLOBAL") {
        declareGlobalBlock(block);
        continue;
      }
      for (const decl of block.decls) {
        for (const name of decl.names) withLine(decl.line, () => declareVar(rec, section, q, decl, name));
      }
    }
    if (rec.kind !== "PROGRAM") {
      enableVar(rec, "EN", "VAR_INPUT");
      enableVar(rec, "ENO", "VAR_OUTPUT");
    }

    rec.templateArr = rec.vars.filter(v => !v.alias).map(v => v.template);
    rec.templateId = addTemplate(rec.templateArr);
    rec.positional = rec.vars.filter(v => (v.section === "VAR_INPUT" || v.section === "VAR_IN_OUT") && !EN_ENO[v.name.toUpperCase()]);
    ctx = saved;
    rec.state = "done";
  }

  function declareVar(rec, section, q, decl, name) {
    if (section === "VAR_EXTERNAL") {
      const g = globals.index.get(name.toUpperCase());
      if (!g) throw new Error(`VAR_EXTERNAL ${name} has no matching VAR_GLOBAL`);
      const t = resolveTypeRef(decl.typeRef);
      if (typeName(t) !== typeName(g.type)) {
        throw new Error(`VAR_EXTERNAL ${name} expects ${typeName(g.type)}, got ${typeName(t)}`);
      }
      addVar(rec, { name, type: g.type, section, alias: g, constant: q.constant });
      return;
    }
    const t = resolveTypeRef(decl.typeRef);
    if (decl.location) {
      if (rec.kind !== "PROGRAM") throw new Error(`AT is not allowed in a ${rec.kind}`);
      addVar(rec, { name, type: t, section, alias: addressVar(decl.location, t, decl.line) });
      return;
    }
    if (t.kind === "fb" && t.pou.kind === "PROGRAM") throw new Error("A PROGRAM cannot be instantiated inside a POU");
    if (rec.kind === "FUNCTION" && (t.kind === "fb" || t.kind === "stdfb")) {
      throw new Error("Function block instances are not allowed in a FUNCTION");
    }
    const ref = section === "VAR_IN_OUT" && rec.kind !== "PROGRAM";
    const v = {
      name, type: t, section, ref, constant: q.constant, retain: q.retain, persistent: q.persistent, line: decl.line
    };
    if (ref && decl.init) throw new Error("VAR_IN_OUT cannot have an initial value");
    v.template = ref ? null : decl.init ? initValue(decl.init, t) : defaultTemplate(t);
    if (q.constant && isScalar(t)) v.constValue = v.template;
    addVar(rec, v);
  }

  // EN / ENO of a FUNCTION or FUNCTION_BLOCK: implicit unless declared. Both
  // start TRUE; the body only runs with EN = TRUE, and a call with EN = FALSE
  // skips the body and sets ENO = FALSE at the call site.
  function enableVar(rec, name, section) {
    const v = rec.varIndex.get(name);
    if (!v) {
      addVar(rec, { name, type: elem("BOOL"), section, implicit: true, template: true });
      return;
    }
    if (v.section !== section || elemName(v.type) !== "BOOL" || v.constant) {
      throw located(`${name} must be declared as ${section} ${name} : BOOL`, v.line || rec.node.line);
    }
    v.template = true;
  }

  function pouTemplate(rec) {
    layout(rec);
    return rec.templateArr;
  }

  // ------------------------------------------------------- code: values

  function emitLoad(d) {
    if (d.scope === "G") emit("LOAD_G", d.slot);
    else emit(d.ref ? "LOAD_REF" : "LOAD", d.slot);
  }

  function emitStore(d) {
    const t = typeId(d.type);
    if (d.scope === "G") emit("STORE_G", { s: d.slot, t });
    else emit(d.ref ? "STORE_REF" : "STORE", { s: d.slot, t });
  }

  function variable(name, line) {
    const d = lookup(name);
    if (d) return d;
    if (pouIndex.has(name.toUpperCase()) || functions.isStandardFunction(name)) {
      throw located(`${name} is a POU, not a variable`, line);
    }
    throw located(`Undeclared variable: ${name}`, line);
  }

  function checkWritable(constant, name, line) {
    if (constant) throw located(`Cannot assign to constant ${name}`, line);
  }

  function checkAssignable(t, line) {
    if (t.kind === "fb" || t.kind === "stdfb") throw located("Cannot assign to a function block instance", line);
  }

  function sameDims(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].lo !== b[i].lo || a[i].hi !== b[i].hi) return false;
    }
    return true;
  }

  function canAssignType(target, source) {
    if (target === source) return true;

    if (target.kind === "enum") return source.kind === "enum" && source === target;

    if (target.kind === "elem" || target.kind === "subrange") {
      const to = target.name;
      const from = elemName(source);
      return from !== null && types.canAssignImplicit(to, from);
    }

    if (target.kind === "array") {
      return source.kind === "array" && sameDims(target.dims, source.dims) && canAssignType(target.elem, source.elem);
    }

    if (target.kind === "struct") {
      if (source.kind !== "struct" || target.fields.length !== source.fields.length) return false;
      for (let i = 0; i < target.fields.length; i++) {
        if (target.fields[i].name.toUpperCase() !== source.fields[i].name.toUpperCase()) return false;
        if (!canAssignType(target.fields[i].type, source.fields[i].type)) return false;
      }
      return true;
    }

    return false;
  }

  function checkTypeAssignable(target, source, line, where) {
    if (canAssignType(target, source)) return;
    const prefix = where ? `${where}: ` : "";
    throw located(`${prefix}cannot assign ${typeName(source)} to ${typeName(target)}`, line);
  }

  function checkCallTypeAssignable(target, source, line, where) {
    if (canAssignType(target, source)) return;
    throw located(`${where} expects ${typeName(target)}, got ${typeName(source)}`, line);
  }

  // IEC 61131-3 Ed.2 2.2.1: the integer literals 0 and 1 also represent Boolean
  // data. Where a BOOL is expected (assignment, argument, initial value) an untyped
  // 0 or 1 becomes FALSE or TRUE; anywhere else it stays an integer.
  function boolLiteral(targetType, node) {
    if (elemName(targetType) !== "BOOL" || !node || node.type !== "Literal" || node.typed ||
        node.litType !== "ANY_INT" || (node.value !== 0 && node.value !== 1)) return node;
    return Object.assign({}, node, { value: node.value === 1, litType: "BOOL" });
  }

  function compileValueFor(targetType, valueNode, line, where) {
    valueNode = boolLiteral(targetType, valueNode);
    const sourceType = compileExpr(valueNode);
    checkTypeAssignable(targetType, sourceType, line, where);
    return sourceType;
  }

  function compileValueForCall(targetType, valueNode, line, where) {
    valueNode = boolLiteral(targetType, valueNode);
    const sourceType = compileExpr(valueNode);
    checkCallTypeAssignable(targetType, sourceType, line, where);
    return sourceType;
  }

  function compileExpr(node) {
    switch (node.type) {
      case "Literal": {
        const t = literalType(node);
        emit("PUSH", literalValue(node, t));
        return t;
      }
      case "EnumLiteral": {
        const r = enumLiteral(node);
        emit("PUSH", r.number);
        return r.type;
      }
      case "Identifier": {
        const d = variable(node.name, node.line);
        if (d.enumValue) {
          emit("PUSH", d.enumValue.number);
          return d.enumValue.type;
        }
        if (d.type.kind === "fb" || d.type.kind === "stdfb") {
          throw located(`Function block instance ${node.name} cannot be used as a value`, node.line);
        }
        if (d.constValue !== undefined && isScalar(d.type)) emit("PUSH", d.constValue);
        else emitLoad(d);
        return d.type;
      }
      case "Address": {
        const g = addressVar(node.address, null, node.line);
        emit("LOAD_G", g.slot);
        return g.type;
      }
      case "Member": case "Index": {
        const a = compileAddress(node);
        if (a.type.kind === "fb" || a.type.kind === "stdfb") {
          throw located(`Function block instance ${a.name} cannot be used as a value`, node.line);
        }
        emit("LOADX");
        return a.type;
      }
      case "Call": return compileCall(node, true);
      case "Unary": return compileUnary(node);
      case "Binary": return compileBinary(node);
    }
    throw located(`Cannot compile expression ${node.type}`, node.line);
  }

  function compileUnary(node) {
    const t = compileExpr(node.argument);
    const n = elemName(t);
    if (node.operator === "+") return t;
    if (node.operator === "-") {
      if (!n || !(functions.isNumLike(n) || n === "TIME")) {
        throw located(`Unary - is not defined for ${typeName(t)}`, node.line);
      }
      emit("NEG");
      return t;
    }
    if (n === "BOOL") {
      emit("NOT");
      return t;
    }
    if (n && functions.isIntLike(n)) {
      emit("BNOT", functions.concrete(n));
      return t;
    }
    throw located(`NOT is not defined for ${typeName(t)}`, node.line);
  }

  function compileBinary(node) {
    const op = node.operator;
    const lt = compileExpr(node.left);
    const rt = compileExpr(node.right);
    const ln = elemName(lt);
    const rn = elemName(rt);
    if (COMPARISON[op]) {
      emit(COMPARISON[op]);
      return elem("BOOL");
    }
    if (LOGICAL[op]) {
      if (ln === "BOOL" && rn === "BOOL") {
        emit(op);
        return elem("BOOL");
      }
      if (ln && rn && functions.isIntLike(ln) && functions.isIntLike(rn)) {
        const t = functions.commonType(ln, rn);
        emit("BIT", { op, t: functions.concrete(t) });
        return elem(t);
      }
      throw located(`${op} is not defined for ${typeName(lt)} and ${typeName(rt)}`, node.line);
    }
    const result = arithmeticType(op, lt, rt, node.line);
    let opcode = ARITHMETIC[op];
    if (op === "/" && (functions.isIntLike(result) || result === "TIME")) opcode = "IDIV";
    emit(opcode);
    return elem(result);
  }

  const TIME_LIKE = { TIME: true, TOD: true, DT: true, DATE: true };

  function arithmeticType(op, lt, rt, line) {
    const a = elemName(lt);
    const b = elemName(rt);
    const fail = () => located(`Operator ${op} is not defined for ${typeName(lt)} and ${typeName(rt)}`, line);
    if (!a || !b) throw fail();
    if (TIME_LIKE[a] || TIME_LIKE[b]) {
      if (op === "+") {
        if (a === "TIME" && b === "TIME") return "TIME";
        if ((a === "TOD" || a === "DT") && b === "TIME") return a;
        if (a === "TIME" && (b === "TOD" || b === "DT")) return b;
      } else if (op === "-") {
        if (a === b) return "TIME";
        if (b === "TIME" && (a === "TOD" || a === "DT")) return a;
      } else if (op === "*") {
        if (a === "TIME" && functions.isNumLike(b)) return "TIME";
        if (b === "TIME" && functions.isNumLike(a)) return "TIME";
      } else if (op === "/" && a === "TIME" && functions.isNumLike(b)) {
        return "TIME";
      }
      throw fail();
    }
    if (!functions.isNumLike(a) || !functions.isNumLike(b)) throw fail();
    if (op === "**") return types.isReal(a) ? a : "LREAL";
    if (op === "MOD" && (!functions.isIntLike(a) || !functions.isIntLike(b))) throw fail();
    return functions.commonType(a, b);
  }

  // Pushes (container, key) for a variable reference.
  function compileAddress(node) {
    switch (node.type) {
      case "Identifier": {
        const d = variable(node.name, node.line);
        if (d.enumValue) throw located(`${node.name} is not a variable`, node.line);
        if (d.scope === "G") emit("ADDR_G", d.slot);
        else emit(d.ref ? "ADDR_REF" : "ADDR", d.slot);
        return { type: d.type, constant: d.constant, name: d.name };
      }
      case "Address": {
        const g = addressVar(node.address, null, node.line);
        emit("ADDR_G", g.slot);
        return { type: g.type, constant: false, name: node.address };
      }
      case "Member": {
        const base = compileAddress(node.object);
        const t = base.type;
        const upper = node.property.toUpperCase();
        const name = `${base.name}.${node.property}`;
        if (t.kind === "struct") {
          const i = t.index.get(upper);
          if (i === undefined) throw located(`${typeName(t)} has no field ${node.property}`, node.line);
          emit("FIELD", i);
          return { type: t.fields[i].type, constant: base.constant, name };
        }
        if (t.kind === "fb") {
          layout(t.pou);
          const v = t.pou.varIndex.get(upper);
          if (!v || v.hidden || v.alias) throw located(`${t.name} has no member ${node.property}`, node.line);
          if (v.section !== "VAR_INPUT" && v.section !== "VAR_OUTPUT") {
            throw located(`${t.name}.${v.name} is not accessible from outside`, node.line);
          }
          emit("FIELD", v.slot);
          return { type: v.type, constant: base.constant, name };
        }
        if (t.kind === "stdfb") {
          const ft = stdlib.fieldType(t.name, upper);
          if (!ft) throw located(`${t.name} has no member ${node.property}`, node.line);
          emit("FIELD", upper);
          return { type: elem(ft), constant: base.constant, name };
        }
        throw located(`${base.name} is not a structure or function block`, node.line);
      }
      case "Index": {
        const base = compileAddress(node.object);
        const t = base.type;
        if (t.kind !== "array") throw located(`${base.name} is not an array`, node.line);
        if (node.indices.length !== t.dims.length) {
          throw located(`${base.name} needs ${t.dims.length} index value(s)`, node.line);
        }
        for (const index of node.indices) {
          const n = elemName(compileExpr(index));
          if (!n || !functions.isIntLike(n)) throw located("Array index must be an integer", node.line);
        }
        emit("INDEX", t.dims.map(d => [d.lo, d.size]));
        return { type: t.elem, constant: base.constant, name: `${base.name}[]` };
      }
    }
    throw located("Expression is not a variable", node.line);
  }

  // ------------------------------------------------------- code: calls

  function compileCall(call, wantValue) {
    const callee = call.callee;
    if (callee.type === "Identifier") {
      const upper = callee.name.toUpperCase();
      const d = lookup(callee.name);
      const instance = d && !d.enumValue && (d.type.kind === "fb" || d.type.kind === "stdfb");
      if (!instance) {
        const rec = pouIndex.get(upper);
        if (rec && rec.kind === "FUNCTION") return compileUserFunction(rec, call, wantValue);
        if (!rec && functions.isStandardFunction(upper)) {
          const t = compileStdFunction(upper, call);
          if (!wantValue) emit("POP");
          return wantValue ? t : null;
        }
        if (rec || stdlib.isFunctionBlock(upper)) {
          throw located(`${callee.name} is a type; declare an instance and call that`, call.line);
        }
        throw located(d ? `${callee.name} is not callable` : `Unknown function ${callee.name}`, call.line);
      }
    }
    if (wantValue) throw located("A function block call cannot be used as a value", call.line);
    compileFbCall(call);
    return null;
  }

  function parameterList(vars) {
    return vars.map(v => v.name).join(", ");
  }

  function calleeName(node) {
    switch (node.type) {
      case "Identifier": return node.name;
      case "Member": return `${calleeName(node.object)}.${node.property}`;
      case "Index": return `${calleeName(node.object)}[]`;
    }
    return "?";
  }

  // Takes EN (and, for standard functions, ENO) out of the argument list.
  // User POUs and standard FBs keep ENO as an ordinary output.
  function takeEnEno(call, owner, withEno) {
    // Table 19a: EN / ENO need the formal invocation (every argument named).
    if (call.args.some(a => a.name !== null && EN_ENO[a.name.toUpperCase()]) && call.args.some(a => a.name === null)) {
      throw located(`EN / ENO need a formal call to ${owner}: name every argument (name := value)`, call.line);
    }
    let en = null;
    let eno = null;
    const args = [];
    for (const arg of call.args) {
      const upper = arg.name === null ? null : arg.name.toUpperCase();
      if (upper === "EN") {
        if (en) throw located(`Parameter EN is assigned more than once in call to ${owner}`, call.line);
        if (arg.output) throw located(`${owner}.EN is input; use := instead of =>`, call.line);
        en = arg;
      } else if (upper === "ENO" && withEno) {
        if (eno) throw located(`Parameter ENO is assigned more than once in call to ${owner}`, call.line);
        if (!arg.output) throw located(`Output ${owner}.ENO must be connected with =>`, call.line);
        eno = arg;
      } else {
        args.push(arg);
      }
    }
    return { en, eno, call: args.length === call.args.length ? call : Object.assign({}, call, { args }) };
  }

  function enoArgument(call) {
    return call.args.find(a => a.output && a.name.toUpperCase() === "ENO") || null;
  }

  // Evaluates EN; returns the JUMP_IF_FALSE to patch with the EN = FALSE path.
  function compileEnable(en, owner, line) {
    compileValueForCall(elem("BOOL"), en.value, line, `input ${owner}.EN`);
    return emit("JUMP_IF_FALSE", -1);
  }

  function storeEnoFalse(target, owner, line) {
    const a = compileAddress(target);
    checkWritable(a.constant, a.name, line);
    checkCallTypeAssignable(a.type, elem("BOOL"), line, `output ${owner}.ENO`);
    emit("PUSH", false);
    emit("STOREX", typeId(a.type));
  }

  // Leaves the callee's storage on the stack; stores one argument into it.
  function passArgument(v, valueNode, line, ownerName, role) {
    emit("DUP");
    emit("PUSH", v.slot);
    if (v.ref) {
      const a = compileAddress(valueNode);
      checkWritable(a.constant, a.name, line);
      checkCallTypeAssignable(v.type, a.type, line, `VAR_IN_OUT ${ownerName}.${v.name}`);
      emit("MKREF");
      emit("STORE_RAW");
    } else {
      compileValueForCall(v.type, valueNode, line, `${role} ${ownerName}.${v.name}`);
      emit("STOREX", typeId(v.type));
    }
  }

  // EN = FALSE: the body is not run, outputs are not copied, a connected ENO
  // gets FALSE and the result is the default value of the result type.
  function compileUserFunction(rec, call, wantValue) {
    layout(rec);
    if (wantValue && !rec.returnType) throw located(`FUNCTION ${rec.name} returns no value`, call.line);
    const split = takeEnEno(call, rec.name, false);
    if (!split.en) return compileUserFunctionCall(rec, call, wantValue);
    const skip = compileEnable(split.en, rec.name, call.line);
    const result = compileUserFunctionCall(rec, split.call, wantValue);
    const join = emit("JUMP", -1);
    code[skip].arg = code.length;
    const eno = enoArgument(split.call);
    if (eno) storeEnoFalse(eno.target, rec.name, call.line);
    if (wantValue) {
      emit("ALLOC", rec.index);
      emit("PUSH", 0);
      emit("LOADX");
    }
    code[join].arg = code.length;
    return result;
  }

  function compileUserFunctionCall(rec, call, wantValue) {
    const formal = call.args.some(a => a.name !== null);
    if (formal && call.args.some(a => a.name === null)) {
      throw located(`Cannot mix formal and positional arguments in call to ${rec.name}`, call.line);
    }
    emit("ALLOC", rec.index);
    const assigned = new Set();
    const outputs = [];
    call.args.forEach((arg, i) => {
      const v = arg.name === null ? rec.positional[i] : rec.varIndex.get(arg.name.toUpperCase());
      if (!v) {
        if (arg.name === null) {
          throw located(`Too many positional arguments for ${rec.name}; expected at most ${rec.positional.length}`, call.line);
        }
        throw located(`${rec.name} has no parameter ${arg.name}; expected one of: ${parameterList(rec.positional)}`, call.line);
      }
      if (!PARAM_SECTIONS[v.section]) throw located(`${rec.name} has no parameter ${arg.name}`, call.line);
      if (assigned.has(v)) throw located(`Parameter ${v.name} is assigned more than once in call to ${rec.name}`, call.line);
      assigned.add(v);
      if (arg.output) {
        if (v.section !== "VAR_OUTPUT") {
          const role = v.section === "VAR_IN_OUT" ? "VAR_IN_OUT" : "input";
          throw located(`${rec.name}.${v.name} is ${role}; use := instead of =>`, call.line);
        }
        outputs.push({ v, target: arg.target });
      } else if (v.section === "VAR_OUTPUT") {
        throw located(`Output ${rec.name}.${v.name} must be connected with =>`, call.line);
      } else {
        passArgument(v, arg.value, call.line, rec.name, "argument");
      }
    });
    for (const v of rec.vars) {
      if (v.section === "VAR_IN_OUT" && !assigned.has(v)) {
        throw located(`VAR_IN_OUT ${rec.name}.${v.name} must be connected with :=`, call.line);
      }
    }
    emit("CALL_FN", rec.index);
    if (outputs.length) {
      emit("TO_AUX");
      for (const o of outputs) {
        const a = compileAddress(o.target);
        checkWritable(a.constant, a.name, call.line);
        checkCallTypeAssignable(a.type, o.v.type, call.line, `output ${rec.name}.${o.v.name}`);
        emit("AUX");
        emit("PUSH", o.v.slot);
        emit("LOADX");
        emit("STOREX", typeId(a.type));
      }
      emit("FROM_AUX");
    }
    if (!wantValue) {
      emit("POP");
      return null;
    }
    emit("PUSH", 0);
    emit("LOADX");
    return rec.returnType;
  }

  // With ENO connected, a runtime error in the function (BCD of a negative
  // number, invalid BCD digit, ...) gives ENO = FALSE and the default result
  // instead of stopping the PLC. EN = FALSE skips the call the same way.
  function compileStdFunction(upper, original) {
    const split = takeEnEno(original, upper, true);
    const call = split.call;
    if (call.args.some(a => a.output)) throw located(`${upper} has no outputs`, call.line);
    const skip = split.en ? compileEnable(split.en, upper, call.line) : -1;
    let ordered = call.args;
    if (call.args.some(a => a.name !== null)) {
      if (call.args.some(a => a.name === null)) {
        throw located(`Cannot mix formal and positional arguments in call to ${upper}`, call.line);
      }
      const params = functions.formalParams(upper, call.args.length);
      ordered = new Array(call.args.length);
      for (const arg of call.args) {
        const i = params.indexOf(arg.name.toUpperCase());
        if (i === -1) throw located(`${upper} has no parameter ${arg.name}; expected one of: ${params.join(", ")}`, call.line);
        if (ordered[i]) throw located(`Parameter ${arg.name} is assigned more than once in call to ${upper}`, call.line);
        ordered[i] = arg;
      }
    }
    const argTypes = ordered.map((arg, i) => {
      // SEL's G is the only standard function parameter fixed to BOOL (0 / 1 literals, Ed.2 2.2.1).
      const t = compileExpr(upper === "SEL" && i === 0 ? boolLiteral(elem("BOOL"), arg.value) : arg.value);
      const n = elemName(t) || (t.kind === "enum" ? "INT" : null);
      if (!n) {
        const p = arg.name || "IN";
        throw located(`${upper} argument ${p} must be elementary, got ${typeName(t)}`, call.line);
      }
      return n;
    });
    let r;
    try {
      r = functions.resolve(upper, argTypes);
    } catch (error) {
      throw located(error.message, call.line);
    }
    const fallback = split.en || split.eno ? types.defaultValue(functions.concrete(r.result)) : undefined;
    const arg = r.kind === "conv"
      ? { from: r.from, to: r.to, mode: r.mode }
      : { name: r.name, argc: argTypes.length, t: r.typeKey };
    if (split.eno) {
      arg.eno = true;
      arg.d = fallback;
    }
    emit(r.kind === "conv" ? "CONV" : "CALL_STDFN", arg);
    if (split.eno) {
      emit("TO_AUX");
      const a = compileAddress(split.eno.target);
      checkWritable(a.constant, a.name, call.line);
      checkCallTypeAssignable(a.type, elem("BOOL"), call.line, `output ${upper}.ENO`);
      emit("FROM_AUX");
      emit("STOREX", typeId(a.type));
    }
    if (skip >= 0) {
      const join = emit("JUMP", -1);
      code[skip].arg = code.length;
      if (split.eno) storeEnoFalse(split.eno.target, upper, call.line);
      emit("PUSH", fallback);
      code[join].arg = code.length;
    }
    return elem(r.result);
  }

  // EN = FALSE: inputs are not assigned, the body is not run, outputs are not
  // copied, and both instance.ENO and a connected ENO get FALSE.
  function compileFbCall(call) {
    const owner = calleeName(call.callee);
    const split = takeEnEno(call, owner, false);
    if (!split.en) {
      compileFbCallBody(call);
      return;
    }
    const skip = compileEnable(split.en, owner, call.line);
    const t = compileFbCallBody(split.call);
    const join = emit("JUMP", -1);
    code[skip].arg = code.length;
    compileAddress(call.callee);
    emit("FIELD", t.kind === "stdfb" ? "ENO" : t.pou.varIndex.get("ENO").slot);
    emit("PUSH", false);
    emit("STOREX", typeId(elem("BOOL")));
    const eno = enoArgument(split.call);
    if (eno) storeEnoFalse(eno.target, owner, call.line);
    code[join].arg = code.length;
  }

  function compileFbCallBody(call) {
    const base = compileAddress(call.callee);
    const t = base.type;
    if (t.kind !== "fb" && t.kind !== "stdfb") throw located(`${base.name} is not a function block instance`, call.line);
    emit("LOADX");
    const assigned = new Set();
    const outputs = [];
    for (const arg of call.args) {
      if (arg.name === null) throw located("Function block calls need formal arguments (name := value)", call.line);
      const upper = arg.name.toUpperCase();
      if (assigned.has(upper)) throw located(`Parameter ${arg.name} is assigned more than once in call to ${base.name}`, call.line);
      assigned.add(upper);
      if (t.kind === "stdfb") {
        const ft = stdlib.fieldType(t.name, upper, arg.output ? "outputs" : "inputs");
        if (!ft) throw located(`${t.name} has no ${arg.output ? "output" : "input"} ${arg.name}`, call.line);
        if (arg.output) {
          outputs.push({ key: upper, label: arg.name, target: arg.target });
        } else {
          emit("DUP");
          emit("PUSH", upper);
          const inputType = elem(ft);
          compileValueForCall(inputType, arg.value, call.line, `input ${base.name}.${arg.name}`);
          emit("STOREX", typeId(inputType));
        }
        continue;
      }
      const v = t.pou.varIndex.get(upper);
      if (!v || !PARAM_SECTIONS[v.section]) throw located(`${t.name} has no parameter ${arg.name}`, call.line);
      if (arg.output) {
        if (v.section !== "VAR_OUTPUT") {
          const role = v.section === "VAR_IN_OUT" ? "VAR_IN_OUT" : "input";
          throw located(`${base.name}.${v.name} is ${role}; use := instead of =>`, call.line);
        }
        outputs.push({ key: v.slot, label: v.name, target: arg.target });
      } else if (v.section === "VAR_OUTPUT") {
        throw located(`Output ${base.name}.${v.name} must be connected with =>`, call.line);
      } else {
        passArgument(v, arg.value, call.line, base.name, "input");
      }
    }
    if (t.kind === "fb") {
      for (const v of t.pou.vars) {
        if (v.section === "VAR_IN_OUT" && !assigned.has(v.name.toUpperCase())) {
          throw located(`VAR_IN_OUT ${base.name}.${v.name} must be connected with :=`, call.line);
        }
      }
      emit("CALL_FB", t.pou.index);
    } else {
      emit("CALL_STD");
    }
    for (const o of outputs) {
      const a = compileAddress(o.target);
      checkWritable(a.constant, a.name, call.line);
      const sourceType = t.kind === "stdfb" ? elem(stdlib.fieldType(t.name, o.key, "outputs")) : t.pou.vars[o.key].type;
      checkCallTypeAssignable(a.type, sourceType, call.line, `output ${base.name}.${o.label || String(o.key)}`);
      compileAddress(call.callee);
      emit("FIELD", o.key);
      emit("LOADX");
      emit("STOREX", typeId(a.type));
    }
    return t;
  }

  // --------------------------------------------------- code: statements

  function compileBody(statements, line) {
    statements.forEach(compileStatement);
    currentLine = line;
  }

  function compileStatement(node) {
    withLine(node.line, () => {
      if (node.type !== "ForStatement") markStatement(node.line);
      else currentLine = node.line;
      compileStatementNode(node);
    });
  }

  function innermostLoop(keyword, line) {
    if (ctx.loops.length === 0) throw located(`${keyword} outside of a loop`, line);
    return ctx.loops[ctx.loops.length - 1];
  }

  function closeLoop(loop, exitAddress, continueAddress) {
    loop.exits.forEach(a => { code[a].arg = exitAddress; });
    loop.continues.forEach(a => { code[a].arg = continueAddress; });
  }

  function compileStatementNode(node) {
    switch (node.type) {
      case "Assignment": return compileAssignment(node);
      case "CallStatement": compileCall(node.call, false); return;
      case "IfStatement": {
        const exits = [];
        node.branches.forEach((branch, n) => {
          if (n > 0) markStatement(branch.line);
          withLine(branch.line, () => compileExpr(branch.condition));
          const skip = emit("JUMP_IF_FALSE", -1);
          compileBody(branch.body, branch.line);
          exits.push(emit("JUMP", -1));
          code[skip].arg = code.length;
        });
        compileBody(node.elseBody, node.line);
        exits.forEach(a => { code[a].arg = code.length; });
        return;
      }
      case "WhileStatement": {
        const top = code.length;
        compileExpr(node.condition);
        const exit = emit("JUMP_IF_FALSE", -1);
        const loop = { exits: [], continues: [] };
        ctx.loops.push(loop);
        compileBody(node.body, node.line);
        ctx.loops.pop();
        emit("JUMP", top);
        code[exit].arg = code.length;
        closeLoop(loop, code.length, top);
        return;
      }
      case "RepeatStatement": {
        const top = code.length;
        const loop = { exits: [], continues: [] };
        ctx.loops.push(loop);
        node.body.forEach(compileStatement);
        ctx.loops.pop();
        markStatement(node.untilLine);
        const condition = code.length;
        compileExpr(node.condition);
        emit("JUMP_IF_FALSE", top);
        closeLoop(loop, code.length, condition);
        return;
      }
      case "ForStatement": return compileFor(node);
      case "CaseStatement": return compileCase(node);
      case "ExitStatement": innermostLoop("EXIT", node.line).exits.push(emit("JUMP", -1)); return;
      case "ContinueStatement": innermostLoop("CONTINUE", node.line).continues.push(emit("JUMP", -1)); return;
      case "ReturnStatement": ctx.returns.push(emit("JUMP", -1)); return;
    }
    throw located(`Cannot compile statement ${node.type}`, node.line);
  }

  function compileAssignment(node) {
    const target = node.target;
    if (target.type === "Identifier") {
      const d = variable(target.name, node.line);
      if (d.enumValue) throw located(`Cannot assign to enumeration value ${target.name}`, node.line);
      checkWritable(d.constant, d.name, node.line);
      checkAssignable(d.type, node.line);
      compileValueFor(d.type, node.value, node.line, `assignment to ${d.name}`);
      emitStore(d);
      return;
    }
    const a = compileAddress(target);
    checkWritable(a.constant, a.name, node.line);
    checkAssignable(a.type, node.line);
    compileValueFor(a.type, node.value, node.line, `assignment to ${a.name}`);
    emit("STOREX", typeId(a.type));
  }

  function compileFor(node) {
    const d = variable(node.variable, node.line);
    if (d.enumValue || !isScalar(d.type)) throw located("FOR control variable must be a scalar variable", node.line);
    checkWritable(d.constant, d.name, node.line);
    compileValueFor(d.type, node.from, node.line, `FOR start ${d.name}`);
    emitStore(d);

    let step = 1;
    let stepVar = null;
    if (node.by) {
      const c = constEval(node.by);
      if (c) {
        step = c.value;
        if (step === 0) throw located("FOR step must not be zero", node.line);
      } else {
        stepVar = addHidden(ctx.pou, d.type);
        compileValueFor(stepVar.type, node.by, node.line, `FOR step ${d.name}`);
        emitStore(stepVar);
      }
    }

    const top = code.length;
    markStatement(node.line);
    if (stepVar) {
      emitLoad(stepVar);
      emit("PUSH", 0);
      emit("GE");
      const negative = emit("JUMP_IF_FALSE", -1);
      emitLoad(d);
      compileExpr(node.to);
      emit("LE");
      const join = emit("JUMP", -1);
      code[negative].arg = code.length;
      emitLoad(d);
      compileExpr(node.to);
      emit("GE");
      code[join].arg = code.length;
    } else {
      emitLoad(d);
      compileExpr(node.to);
      emit(step > 0 ? "LE" : "GE");
    }
    const exit = emit("JUMP_IF_FALSE", -1);

    const loop = { exits: [], continues: [] };
    ctx.loops.push(loop);
    compileBody(node.body, node.line);
    ctx.loops.pop();

    const increment = code.length;
    emitLoad(d);
    if (stepVar) emitLoad(stepVar);
    else emit("PUSH", step);
    emit("ADD");
    emitStore(d);
    emit("JUMP", top);
    code[exit].arg = code.length;
    closeLoop(loop, code.length, increment);
  }

  function caseLabel(expr, t) {
    const c = constEval(expr);
    if (!c) throw located("CASE label must be a constant", expr.line);
    if (t.kind === "enum" && c.type !== t) throw located(`CASE label is not a value of ${typeName(t)}`, expr.line);
    return c.value;
  }

  function compileCase(node) {
    const t = compileExpr(node.selector);
    const n = elemName(t);
    if (t.kind !== "enum" && !(n && functions.isIntLike(n))) {
      throw located("CASE selector must be an integer or enumeration", node.line);
    }
    const selector = addHidden(ctx.pou, n === "ANY_INT" ? elem("DINT") : t);
    emitStore(selector);
    const exits = [];
    for (const branch of node.cases) {
      branch.labels.forEach((label, i) => {
        emitLoad(selector);
        if (label.kind === "single") {
          emit("PUSH", caseLabel(label.value, t));
          emit("EQ");
        } else {
          emit("PUSH", caseLabel(label.from, t));
          emit("GE");
          emitLoad(selector);
          emit("PUSH", caseLabel(label.to, t));
          emit("LE");
          emit("AND");
        }
        if (i > 0) emit("OR");
      });
      const skip = emit("JUMP_IF_FALSE", -1);
      compileBody(branch.body, node.line);
      exits.push(emit("JUMP", -1));
      code[skip].arg = code.length;
    }
    compileBody(node.elseBody, node.line);
    exits.forEach(a => { code[a].arg = code.length; });
  }

  function generatePou(rec) {
    ctx = { pou: rec, loops: [], returns: [] };
    currentLine = rec.node.line;
    rec.entry = code.length;
    if (rec.kind !== "FUNCTION") {
      for (const v of rec.vars) {
        if (v.section === "VAR_TEMP" && !v.alias) emit("INIT", { s: v.slot, tpl: addTemplate(v.template) });
      }
    }
    let saved = [];
    let eno = null;
    if (rec.kind === "FUNCTION_BLOCK") {
      // A FUNCTION frame is fresh (ENO = TRUE); an FB instance keeps ENO
      // from the previous call, so it is set again on every run of the body.
      eno = localDesc(rec.varIndex.get("ENO"));
      emit("PUSH", true);
      emitStore(eno);
      // IEC 61131-3 2.5.2.1a rule 3: when the body leaves ENO = FALSE, the
      // outputs keep their values from the previous call. Only bodies that
      // mention ENO can do that, so only they save and restore the outputs.
      if (mentionsEno(rec.node.body)) {
        saved = rec.vars
          .filter(v => v.section === "VAR_OUTPUT" && v !== rec.varIndex.get("ENO") && !v.alias &&
            v.type.kind !== "fb" && v.type.kind !== "stdfb")
          .map(v => ({ out: localDesc(v), copy: addHidden(rec, v.type) }));
        saved.forEach(x => { emitLoad(x.out); emitStore(x.copy); });
      }
    }
    rec.node.body.forEach(compileStatement);
    ctx.returns.forEach(a => { code[a].arg = code.length; });
    currentLine = rec.node.endLine;
    if (saved.length) {
      emitLoad(eno);
      const keep = emit("JUMP_IF_FALSE", -1);
      const done = emit("JUMP", -1);
      code[keep].arg = code.length;
      saved.forEach(x => { emitLoad(x.copy); emitStore(x.out); });
      code[done].arg = code.length;
    }
    emit("RET");
    ctx = null;
  }

  // True when any identifier in the statements is ENO (read, write, => or
  // VAR_IN_OUT argument).
  function mentionsEno(node) {
    if (Array.isArray(node)) return node.some(mentionsEno);
    if (node === null || typeof node !== "object") return false;
    if (node.type === "Identifier" && node.name.toUpperCase() === "ENO") return true;
    return Object.keys(node).some(key => mentionsEno(node[key]));
  }

  // ------------------------------------------------- configuration, tasks

  function declareInstance(name, rec, line) {
    if (rec.kind !== "PROGRAM") throw located(`${rec.name} is not a PROGRAM`, line);
    layout(rec);
    const upper = name.toUpperCase();
    if (globals.index.has(upper)) throw located(`Duplicate name ${name}`, line);
    const g = { name, type: rec.fbType, slot: globals.vars.length, section: "INSTANCE", template: rec.templateArr };
    globals.vars.push(g);
    globals.index.set(upper, g);
    const inst = { name, pou: rec, slot: g.slot, args: [], line, task: null };
    instances.push(inst);
    return inst;
  }

  function buildTasks(config) {
    let fallback = null;
    const byName = new Map();
    const defaultTask = priority => {
      if (!fallback) {
        fallback = { name: "DEFAULT", interval: null, priority, single: null, stubs: [] };
        tasks.push(fallback);
      }
      return fallback;
    };
    if (!config) {
      for (const rec of pous) {
        if (rec.kind === "PROGRAM") declareInstance(rec.name, rec, rec.node.line).task = defaultTask(0);
      }
      return;
    }
    for (const t of config.tasks) {
      withLine(t.line, () => {
        const upper = t.name.toUpperCase();
        if (byName.has(upper)) throw new Error(`Duplicate TASK ${t.name}`);
        const task = { name: t.name, interval: null, priority: 0, single: null, stubs: [] };
        for (const key of Object.keys(t.props)) {
          const expr = t.props[key];
          if (key === "INTERVAL") {
            const c = constEval(expr);
            if (!c || elemName(c.type) !== "TIME" || c.value <= 0) throw new Error("INTERVAL must be a positive TIME constant");
            task.interval = c.value;
          } else if (key === "PRIORITY") {
            task.priority = constInt(expr, "PRIORITY");
          } else if (key === "SINGLE") {
            const g = expr.type === "Identifier" ? globals.index.get(expr.name.toUpperCase()) : null;
            if (!g || elemName(g.type) !== "BOOL") throw new Error("SINGLE must name a BOOL global variable");
            task.single = g.slot;
          } else {
            throw new Error(`Unknown TASK property ${key}`);
          }
        }
        tasks.push(task);
        byName.set(upper, task);
      });
    }
    const lowest = tasks.reduce((max, task) => Math.max(max, task.priority), 0) + 1;
    for (const p of config.programs) {
      withLine(p.line, () => {
        const rec = pouIndex.get(p.pou.toUpperCase());
        if (!rec) throw new Error(`Unknown PROGRAM ${p.pou}`);
        const inst = declareInstance(p.instance, rec, p.line);
        inst.args = p.args;
        inst.task = p.task ? byName.get(p.task.toUpperCase()) : defaultTask(lowest);
        if (!inst.task) throw new Error(`Unknown TASK ${p.task}`);
      });
    }
  }

  // Calls one program instance, applying configuration bindings (VAR_IN_OUT
  // of a program is copied in before and out after the call).
  function generateStub(inst) {
    ctx = null;
    currentLine = inst.line;
    const entry = code.length;
    const rec = inst.pou;
    const outputs = [];
    for (const arg of inst.args) {
      withLine(arg.line, () => {
        if (arg.name === null) throw new Error("Program bindings need formal names");
        const v = rec.varIndex.get(arg.name.toUpperCase());
        if (!v || v.alias || !PARAM_SECTIONS[v.section]) throw new Error(`${rec.name} has no parameter ${arg.name}`);
        if (arg.output) {
          if (v.section === "VAR_INPUT") throw new Error(`${v.name} is an input; use :=`);
          outputs.push({ v, target: arg.target, line: arg.line });
          return;
        }
        if (v.section === "VAR_OUTPUT") throw new Error(`Output ${v.name} must be connected with =>`);
        emit("ADDR_G", inst.slot);
        emit("FIELD", v.slot);
        compileValueForCall(v.type, arg.value, arg.line, `PROGRAM binding ${rec.name}.${v.name}`);
        emit("STOREX", typeId(v.type));
        if (v.section === "VAR_IN_OUT") outputs.push({ v, target: arg.value, line: arg.line });
      });
    }
    emit("LOAD_G", inst.slot);
    emit("CALL_FB", rec.index);
    for (const o of outputs) {
      withLine(o.line, () => {
        const a = compileAddress(o.target);
        checkWritable(a.constant, a.name);
        checkCallTypeAssignable(a.type, o.v.type, o.line, `PROGRAM output ${rec.name}.${o.v.name}`);
        emit("ADDR_G", inst.slot);
        emit("FIELD", o.v.slot);
        emit("LOADX");
        emit("STOREX", typeId(a.type));
      });
    }
    emit("END");
    return entry;
  }

  function buildIo(config) {
    const io = { inputs: [], outputs: [] };
    for (const g of globals.vars) {
      if (g.section !== "ADDRESS") continue;
      const entry = { key: g.address, slot: g.slot, field: -1, t: typeId(g.type) };
      if (g.address[1] === "I") io.inputs.push(entry);
      else if (g.address[1] === "Q") io.outputs.push(entry);
    }
    if (config) return io;
    // Without a configuration, program parameters are exchanged by name.
    const single = instances.length === 1;
    for (const inst of instances) {
      for (const v of inst.pou.vars) {
        if (v.alias || v.hidden) continue;
        const entry = { key: single ? v.name : `${inst.name}.${v.name}`, slot: inst.slot, field: v.slot, t: typeId(v.type) };
        const input = v.section === "VAR_INPUT" || v.section === "VAR_IN_OUT";
        const output = v.section === "VAR_OUTPUT" || v.section === "VAR_IN_OUT";
        if (input && isScalar(v.type)) io.inputs.push(entry);
        if (output && (isScalar(v.type) || v.type.kind === "array")) io.outputs.push(entry);
      }
    }
    return io;
  }

  // ------------------------------------------------------------ driver

  for (const decl of unit.types) {
    const upper = decl.name.toUpperCase();
    if (typeDecls.has(upper) || types.isElementaryType(types.canonicalType(upper)) || stdlib.isFunctionBlock(upper)) {
      throw located(`Type ${decl.name} is already defined`, decl.line);
    }
    typeDecls.set(upper, { decl, type: null, resolving: false });
  }
  unit.pous.forEach(registerPou);
  for (const upper of Array.from(typeDecls.keys())) resolveDeclaredType(upper);

  if (unit.configurations.length > 1) throw located("Only one CONFIGURATION is supported", unit.configurations[1].line);
  const config = unit.configurations[0] || null;
  unit.globals.forEach(declareGlobalBlock);
  if (config) config.globals.forEach(declareGlobalBlock);

  pous.filter(rec => rec.kind === "PROGRAM").forEach(layout);
  pous.forEach(layout);
  buildTasks(config);
  pous.forEach(generatePou);
  for (const inst of instances) inst.task.stubs.push(generateStub(inst));
  tasks.sort((a, b) => a.priority - b.priority);
  const io = buildIo(config);

  const globalIndex = {};
  globals.index.forEach((g, upper) => { globalIndex[upper] = g.slot; });

  return {
    code,
    types: rtTypes,
    templates,
    pous: pous.map(rec => {
      const vars = rec.vars.filter(v => !v.alias);
      const index = {};
      vars.forEach(v => { if (!v.hidden) index[v.name.toUpperCase()] = v.slot; });
      return {
        name: rec.name, kind: rec.kind, entry: rec.entry, template: rec.templateId, index,
        vars: vars.map(v => ({
          n: v.name, t: typeId(v.type), s: v.section, ref: Boolean(v.ref), hidden: Boolean(v.hidden || v.implicit),
          retain: Boolean(v.retain), persistent: Boolean(v.persistent), constant: Boolean(v.constant)
        }))
      };
    }),
    globals: globals.vars.map(g => ({
      n: g.name, t: typeId(g.type), s: g.section, address: g.address || null, line: g.line,
      retain: Boolean(g.retain), persistent: Boolean(g.persistent), constant: Boolean(g.constant)
    })),
    globalIndex,
    globalTemplate: addTemplate(globals.vars.map(g => g.template)),
    instances: instances.map(i => ({ name: i.name, pou: i.pou.index, slot: i.slot })),
    tasks: tasks.map(t => ({ name: t.name, interval: t.interval, priority: t.priority, single: t.single, stubs: t.stubs })),
    io,
    configured: Boolean(config)
  };
}

module.exports = { compile };
