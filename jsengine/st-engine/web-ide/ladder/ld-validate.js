// Meaning check of a ladder file whose shape passed ld-schema.js
// (FORMAT-v2.md §7 stage 4): names, keywords, LD_ prefix, duplicates,
// declared variables, BOOL contacts and coils, block pins and their types,
// EN/ENO power pins, function boxes, addresses, one placement per instance,
// POU name vs. source.
// Type questions are answered by the engine itself (types.canAssignImplicit,
// or a compile of a one-line test program) so the rules match the compiler.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../../engine-js/index"), require("./ld-catalog"));
  } else {
    root.LD = root.LD || {};
    root.LD.validate = factory(root.STEngine, root.LD.catalog);
  }
})(typeof self !== "undefined" ? self : this, function (E, catalog) {
  const { upper, has } = catalog;

  const DECLARATION_TOKENS = new Set([
    "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_TEMP", "VAR_GLOBAL", "VAR_EXTERNAL", "END_VAR",
    "PROGRAM", "END_PROGRAM", "FUNCTION", "END_FUNCTION", "FUNCTION_BLOCK", "END_FUNCTION_BLOCK",
    "TYPE", "END_TYPE", "STRUCT", "END_STRUCT", "CONFIGURATION", "END_CONFIGURATION",
    "RESOURCE", "END_RESOURCE", "TASK"
  ]);
  const LOOP_OPEN = new Set(["FOR", "WHILE", "REPEAT"]);
  const LOOP_CLOSE = new Set(["END_FOR", "END_WHILE", "END_REPEAT"]);

  // Message of an engine error without its "(line n)" / "at l:c" position.
  const bare = error => String(error.message).replace(/\s*\(line \d+\)$/, "").replace(/ at \d+:\d+$/, "");

  // Compiles a tiny program; returns the error message or null.
  const checkCache = new Map();
  function testCompile(decls, statement) {
    const lines = ["PROGRAM LD_CHECK", "VAR"];
    for (const [name, type] of decls) lines.push(`  ${name} : ${type};`);
    lines.push("END_VAR", statement, "END_PROGRAM");
    const text = lines.join("\n");
    if (checkCache.has(text)) return checkCache.get(text);
    let result = null;
    try {
      E.compile(text);
    } catch (error) {
      result = bare(error);
    }
    if (checkCache.size > 500) checkCache.clear();
    checkCache.set(text, result);
    return result;
  }

  // §4.1 operand: a variable name or an ST literal, decided by the ST parser.
  function classifyOperand(text) {
    if (typeof text !== "string" || text.trim() === "" || /[;\n\r]|\(\*/.test(text)) {
      return { kind: "bad", message: `${JSON.stringify(text)} is not a variable name or a literal` };
    }
    // `@id`: the result of the function box `id` earlier in the rung (FORMAT-v2 §4.1).
    if (text.trim().startsWith("@")) {
      const id = text.trim().slice(1);
      if (id === "") return { kind: "bad", message: '"@" needs the id of a function box' };
      return { kind: "wire", id };
    }
    let value;
    try {
      const unit = E.parse(`PROGRAM LDOP\nLDOP_X := ${text};\nEND_PROGRAM`);
      const body = unit.pous[0].body;
      if (body.length !== 1) throw new Error("not one operand");
      value = body[0].value;
    } catch (_error) {
      return { kind: "bad", message: `"${text}" is not a variable name or a literal` };
    }
    if (value.type === "Identifier") return { kind: "var", name: value.name };
    // `instance.output`: an output of a block instance, read only (§4.1).
    if (value.type === "Member" && value.object.type === "Identifier") {
      return { kind: "member", name: `${value.object.name}.${value.property}`, instance: value.object.name, pin: value.property };
    }
    // `name[s1, s2]`: an array element; each subscript is an integer literal or a
    // variable name (FORMAT-v2 §4.1).
    if (value.type === "Index" && value.object.type === "Identifier") {
      const subs = [];
      for (const ix of value.indices) {
        const neg = ix.type === "Unary" && ix.operator === "-" ? ix.argument : null;
        const lit = neg || ix;
        if (ix.type === "Identifier") subs.push({ name: ix.name });
        else if (lit.type === "Literal" && !lit.typed && lit.litType === "ANY_INT") subs.push({ value: neg ? -lit.value : lit.value });
        else return { kind: "bad", message: `"${text}": an array subscript must be an integer literal or a variable` };
      }
      const name = `${value.object.name}[${subs.map(x => (has(x, "name") ? x.name : x.value)).join(", ")}]`;
      return { kind: "element", name, array: value.object.name, subs };
    }
    let lit = value;
    if (value.type === "Unary" && (value.operator === "-" || value.operator === "+") &&
        value.argument.type === "Literal" && typeof value.argument.value === "number") {
      lit = value.argument;
    }
    if (lit.type === "Literal") {
      return { kind: "literal", text: text.trim(), type: lit.typed ? catalog.canonicalType(lit.litType) : lit.litType };
    }
    return {
      kind: "bad",
      message: `"${text}" is not a variable name or a literal (put expressions in an expr or execute box)`
    };
  }

  // checkCall's answer for a box whose FUNCTION does not parse: wires from it
  // report nothing more (the compile reports the POU).
  const BROKEN = { broken: true };

  function compareClass(type) {
    return type === "ANY_INT" || type === "ANY_REAL" || E.types.isNumeric(type) ? "number" : type;
  }

  function validate(project) {
    const errors = [];
    const add = (path, message) => errors.push({ path, message });

    const pous = catalog.pouTable(project);
    const names = new Map();        // UPPER -> path of the first declaration
    // The scope being checked: the PROGRAM, or one LD FUNCTION (FORMAT-v2 §2).
    let vars = new Map();           // UPPER -> { v, type, kind: "elem" | "fb" | "bad" }
    let callable = pous;            // POUs this scope may call
    let inFunction = null;          // name of the LD FUNCTION being checked
    let wires = new Map();          // call box id -> { type } of the current rung
    const ids = new Map();          // id -> path
    const placed = new Map();       // instance UPPER -> path
    const addressTypes = new Map(); // "IX0.0" key -> type

    function claimName(name, path) {
      const key = upper(name);
      if (names.has(key)) {
        add(path, `"${name}" is already used by ${names.get(key)}`);
        return false;
      }
      names.set(key, path);
      return true;
    }

    function claimId(id, path) {
      if (id === "") return add(`${path}.id`, "id must not be empty");
      if (ids.has(id)) return add(`${path}.id`, `duplicate id "${id}" (also at ${ids.get(id)})`);
      ids.set(id, path);
    }

    // ------------------------------------------------------------ program

    const programError = catalog.checkName(project.program);
    if (programError) add("program", programError);
    else claimName(project.program, "program");

    // --------------------------------------------------------------- POUs

    (project.pous || []).forEach((pou, i) => {
      const path = `pous[${i}]`;
      claimId(pou.id, path);
      const nameError = catalog.checkName(pou.name);
      if (nameError) return add(`${path}.name`, nameError);
      if (catalog.standardBlock(pou.name)) add(`${path}.name`, `"${pou.name}" is a standard function block`);
      else if (catalog.isStandardFunction(pou.name)) add(`${path}.name`, `"${pou.name}" is a standard function`);
      else claimName(pou.name, path);

      if (catalog.isLadderPou(pou)) {
        if (pou.kind !== "FUNCTION") return add(`${path}.kind`, "ladder bodies are supported for FUNCTIONs only (FUNCTION_BLOCKs come later)");
        if (has(pou, "returnType") && !catalog.isElementaryType(pou.returnType)) {
          add(`${path}.returnType`, `must be an elementary type, got "${pou.returnType}"`);
        }
        return;                                    // body: checkFunctionBody()
      }
      const info = pouInterface(pou);
      if (info.error) return;                      // does not parse: reported by the compile (stage 5)
      if (info.pous.length !== 1 || info.extra > 0) {
        return add(`${path}.source`, `must hold exactly one ${pou.kind} and nothing else (found ${info.pous.length} POUs)`);
      }
      if (info.kind !== pou.kind) add(`${path}.source`, `holds a ${info.kind}, but kind is ${pou.kind}`);
      if (upper(info.name) !== upper(pou.name)) add(`${path}.source`, `declares "${info.name}", but name is "${pou.name}"`);
    });

    function pouInterface(pou) {
      const entry = pous.get(upper(pou.name));
      return entry && entry.pou === pou ? entry.info : catalog.pouInterface(pou);
    }

    // ---------------------------------------------------------- variables

    project.variables.forEach((v, i) => {
      const path = `variables[${i}]`;
      const nameError = catalog.checkName(v.name);
      if (nameError) add(`${path}.name`, nameError);
      else if (catalog.standardBlock(v.name)) add(`${path}.name`, `"${v.name}" is a standard function block`);
      else claimName(v.name, path);

      let entry;
      const userPou = pous.get(upper(v.type));
      const array = catalog.parseArrayType(v.type);
      if (catalog.isElementaryType(v.type)) {
        entry = { v, type: catalog.canonicalType(v.type), kind: "elem" };
      } else if (array) {
        entry = arrayEntry(`${path}.type`, v, array);
      } else if (catalog.standardBlock(v.type)) {
        entry = { v, type: upper(v.type), kind: "fb" };
      } else if (userPou && userPou.pou.kind === "FUNCTION_BLOCK") {
        entry = { v, type: upper(v.type), kind: "fb" };
      } else if (userPou) {
        add(`${path}.type`, `"${v.type}" is a FUNCTION, not a type`);
        entry = { v, type: upper(v.type), kind: "bad" };
      } else {
        add(`${path}.type`, `unknown type "${v.type}"`);
        entry = { v, type: upper(v.type), kind: "bad" };
      }
      if (!nameError && !vars.has(upper(v.name))) vars.set(upper(v.name), entry);

      if (has(v, "address")) {
        if (entry.kind === "fb") add(`${path}.address`, "a block instance cannot have an address");
        else if (entry.kind === "array") add(`${path}.address`, "an array cannot have an address");
        else if (entry.kind === "elem") checkAddress(`${path}.address`, v.address, entry.type);
      }
      if (has(v, "init")) {
        if (entry.kind === "fb") add(`${path}.init`, "a block instance cannot have an initial value");
        else if (entry.kind === "array") checkArrayInit(`${path}.init`, v.init, entry);
        else if (entry.kind === "elem") {
          const op = classifyOperand(v.init);
          if (op.kind !== "literal") add(`${path}.init`, `must be a ${entry.type} literal, got "${v.init}"`);
          else checkLiteral(`${path}.init`, op, entry.type);
        }
      }
    });

    // An ARRAY variable (FORMAT-v2 §3); the engine checks its size in a test compile.
    function arrayEntry(path, v, array) {
      if (array.error) {
        add(path, array.error);
        return { v, type: upper(v.type), kind: "bad" };
      }
      const message = has(v, "init") ? null : testCompile([["LD_V", array.text]], "");
      if (message) add(path, message);
      return { v, type: array.text, kind: "array", array };
    }

    // ST array initialiser: [1, 2, 3], [128(0)].
    function checkArrayInit(path, init, entry) {
      if (typeof init !== "string" || /[;\n\r]|\(\*/.test(init)) return add(path, `must be an array initialiser such as [1, 2, 3], got ${JSON.stringify(init)}`);
      const message = testCompile([["LD_V", `${entry.type} := ${init}`]], "");
      if (message) add(path, `"${init}" is not a valid ${entry.type} initial value (${message})`);
    }

    function checkAddress(path, address, type) {
      let info;
      try {
        info = E.parseAddress(address);
      } catch (error) {
        return add(path, bare(error));
      }
      if (!E.fits(info.size, type)) return add(path, `${address} cannot hold ${type}`);
      const key = `${info.area}${info.size}${info.byte}.${info.bit}`;
      if (addressTypes.has(key) && addressTypes.get(key) !== type) {
        return add(path, `${address} is also used with type ${addressTypes.get(key)}`);
      }
      addressTypes.set(key, type);
    }

    // ----------------------------------------------------------- operands

    // Declared variable entry, or null after reporting the problem.
    // access "read" / "write" also accepts `instance.output` (§4.1), which
    // may only be read; without access only plain names are looked up.
    function lookup(path, name, access) {
      if (access && catalog.splitMember(name)) return memberRef(path, name, access === "write");
      if (access && typeof name === "string" && name.includes("[")) {
        const op = classifyOperand(name);
        if (op.kind === "element") return elementRef(path, op);
        add(path, op.kind === "bad" ? op.message : `"${name}" is not a variable`);
        return null;
      }
      const entry = vars.get(upper(name));
      if (!entry) add(path, `undeclared variable "${name}"`);
      return entry || null;
    }

    // `instance.pin`: { v: { name }, type, kind: "member" } for an output of a
    // block instance (IEC 61131-3 Table 32: outside the block, outputs may be
    // read, never written, and inputs are not accessible).
    function memberRef(path, text, write) {
      const fail = message => { add(path, message); return null; };
      const m = catalog.splitMember(text);
      const entry = vars.get(upper(m.instance));
      if (!entry) return fail(`undeclared variable "${m.instance}"`);
      if (entry.kind === "bad") return null;
      if (entry.kind !== "fb") return fail(`"${m.instance}" is not a function block instance, so "${text}" has no meaning`);
      const def = catalog.blockDef(entry.v.type, pous);
      if (!def) return null;                         // a FUNCTION_BLOCK that does not parse: reported by the compile
      const out = catalog.blockOutput(entry.v.type, m.pin, pous);
      if (!out) {
        if (catalog.findPin(def.inputs, m.pin) || upper(m.pin) === catalog.EN) {
          return fail(write
            ? `"${text}" is an input of ${def.name}; inputs are set only by the block call (IEC 61131-3 Table 32)`
            : `"${text}" is an input of ${def.name}; only outputs can be read outside the block (IEC 61131-3 Table 32)`);
        }
        return fail(`${def.name} has no output "${m.pin}"`);
      }
      const name = `${entry.v.name}.${out.pin}`;
      if (write) return fail(`"${name}" is an output of ${entry.v.name} and can only be read (IEC 61131-3 Table 32)`);
      if (!catalog.isElementaryType(out.type)) return fail(`${name} is ${out.type} and cannot be used here`);
      return { v: { name }, type: out.type, kind: "member" };
    }

    // `array[s1, s2]`: { v: { name }, type: element type, kind: "element" }. Subscripts
    // are integer variables or literals; literals must lie within the bounds.
    function elementRef(path, op) {
      const fail = message => { add(path, message); return null; };
      const entry = vars.get(upper(op.array));
      if (!entry) return fail(`undeclared variable "${op.array}"`);
      if (entry.kind === "bad") return null;
      if (entry.kind !== "array") return fail(`"${op.array}" is not an array, so "${op.name}" has no meaning`);
      const dims = entry.array.dims;
      if (op.subs.length !== dims.length) {
        return fail(`${entry.v.name} has ${dims.length} dimension(s), "${op.name}" gives ${op.subs.length} subscript(s)`);
      }
      for (let i = 0; i < dims.length; i++) {
        const sub = op.subs[i];
        if (has(sub, "value")) {
          if (sub.value < dims[i][0] || sub.value > dims[i][1]) {
            return fail(`"${op.name}": subscript ${sub.value} is outside ${dims[i][0]}..${dims[i][1]}`);
          }
          continue;
        }
        const index = vars.get(upper(sub.name));
        if (!index) return fail(`undeclared variable "${sub.name}"`);
        if (index.kind === "bad") return null;
        if (index.kind !== "elem" || !E.types.isInteger(index.type)) {
          return fail(`"${op.name}": subscript "${sub.name}" must be an integer variable, not ${index.type}`);
        }
      }
      return { v: { name: op.name }, type: entry.array.elem, kind: "element" };
    }

    // A whole array is a value only where that array type is expected (allowArray).
    function valueVar(path, name, access, allowArray) {
      const entry = lookup(path, name, access);
      if (!entry || entry.kind === "bad") return null;
      if (entry.kind === "fb") {
        add(path, `"${name}" is a ${entry.type} instance, not a value`);
        return null;
      }
      if (entry.kind === "array" && !allowArray) {
        add(path, `"${name}" is an array (${entry.type}); use an element such as ${entry.v.name}[${entry.array.dims.map(d => d[0]).join(", ")}]`);
        return null;
      }
      return entry;
    }

    function checkLiteral(path, op, type) {
      const message = testCompile([["LD_V", type]], `LD_V := ${op.text};`);
      if (message) add(path, `"${op.text}" is not a valid ${type} value (${message})`);
    }

    // Operand that must fit `type`. Returns the classified operand.
    // Result type of the wired box, or null after reporting the problem
    // (a box that has errors of its own reports nothing more here).
    function wireType(path, id) {
      const w = wires.get(id);
      if (!w) {
        add(path, `"@${id}" is not a function box earlier in this rung`);
        return null;
      }
      if (w.broken) return null;
      if (!w.type) add(path, `function box "${id}" returns no value`);
      return w.type || null;
    }

    function checkOperand(path, text, type) {
      const op = classifyOperand(text);
      const array = catalog.parseArrayType(type);
      if (array && !array.error) {
        // An array input takes a whole array of exactly that type.
        if (op.kind !== "var") {
          add(path, `needs an array variable of type ${array.text}`);
          return op;
        }
        const entry = valueVar(path, op.name, "read", true);
        if (entry && entry.type !== array.text) add(path, `needs ${array.text}, "${op.name}" is ${entry.type}`);
        return op;
      }
      if (op.kind === "bad") add(path, op.message);
      else if (op.kind === "wire") {
        const w = wireType(path, op.id);
        if (w && type && !E.types.canAssignImplicit(type, w)) add(path, `needs ${type}, box "${op.id}" gives ${w}`);
      } else if (op.kind === "var" || op.kind === "member" || op.kind === "element") {
        const entry = valueVar(path, op.name, "read");
        if (entry && type && !E.types.canAssignImplicit(type, entry.type)) {
          add(path, `needs ${type}, "${op.name}" is ${entry.type}`);
        }
      } else if (type) checkLiteral(path, op, type);
      return op;
    }

    // Declarations and ST text of operands for a test compile; null if any is bad.
    function testOperands(path, texts) {
      const decls = new Map();
      const out = [];
      const types = [];
      let ok = true;
      texts.forEach((text, i) => {
        const p = Array.isArray(path) ? path[i] : path;
        const op = classifyOperand(text);
        if (op.kind === "bad") { add(p, op.message); ok = false; return; }
        if (op.kind === "wire") {
          const w = wireType(p, op.id);
          if (!w) { ok = false; return; }
          const name = `LD_W${decls.size}`;
          decls.set(`@${op.id}`, [name, w]);
          out.push(name);
          types.push(w);
          return;
        }
        if (op.kind === "var") {
          const entry = valueVar(p, op.name, "read");
          if (!entry) { ok = false; return; }
          decls.set(upper(op.name), [entry.v.name, entry.type]);
          out.push(entry.v.name);
          types.push(entry.type);
        } else if (op.kind === "member" || op.kind === "element") {
          // Stands in as a plain variable of its type in the test compile.
          const entry = valueVar(p, op.name, "read");
          if (!entry) { ok = false; return; }
          const key = upper(op.name);
          if (!decls.has(key)) decls.set(key, [`LD_W${decls.size}`, entry.type]);
          out.push(decls.get(key)[0]);
          types.push(entry.type);
        } else {
          out.push(op.text);
          types.push(op.type);
        }
      });
      return ok ? { decls, out, types } : null;
    }

    function checkTarget(path, name, type) {
      const array = catalog.parseArrayType(type);
      if (array && !array.error) {
        const target = valueVar(path, name, "write", true);
        if (target && target.type !== array.text) add(path, `cannot store ${array.text} in "${name}" (${target.type})`);
        return target;
      }
      const entry = valueVar(path, name, "write");
      if (entry && type && !E.types.canAssignImplicit(entry.type, type)) {
        add(path, `cannot store ${type} in "${name}" (${entry.type})`);
      }
      return entry;
    }

    function checkBool(path, name, what, access) {
      const entry = lookup(path, name, access);
      if (entry && entry.kind !== "bad" && entry.type !== "BOOL") add(path, `${what} needs BOOL, "${name}" is ${entry.type}`);
    }

    // ------------------------------------------------------- inline ST text

    function tokens(text) {
      try {
        return E.tokenize(text);
      } catch (_error) {
        return null;                                // reported by the compile (stage 5)
      }
    }

    function checkHiddenNames(path, list) {
      for (const t of list) {
        if (t.type === "IDENT" && upper(t.value).startsWith(catalog.HIDDEN_PREFIX)) {
          return add(path, `"${t.value}" is a generated name and cannot be used`);
        }
      }
    }

    function checkExprText(path, text) {
      if (text.trim() === "") return add(path, "must not be empty");
      const list = tokens(text);
      if (!list) return;
      if (list.some(t => t.type === ";")) return add(path, "must be one condition, not statements (no ';')");
      const decl = list.find(t => DECLARATION_TOKENS.has(t.type));
      if (decl) return add(path, `"${decl.type}" is not allowed in an expr`);
      checkHiddenNames(path, list);
    }

    function checkExecuteText(path, text) {
      if (text.trim() === "") return add(path, "must not be empty");
      const list = tokens(text);
      if (!list) return;
      let loops = 0;
      for (const t of list) {
        if (DECLARATION_TOKENS.has(t.type)) return add(path, `"${t.type}" is not allowed in an execute box`);
        if (t.type === "RETURN") return add(path, "RETURN is not allowed in an execute box");
        if (LOOP_OPEN.has(t.type)) loops++;
        if (LOOP_CLOSE.has(t.type)) loops--;
        if ((t.type === "EXIT" || t.type === "CONTINUE") && loops <= 0) {
          return add(path, `${t.type} is only allowed inside a loop`);
        }
      }
      checkHiddenNames(path, list);
    }

    // -------------------------------------------------------------- rungs

    function checkBlock(path, node) {
      const def = catalog.blockDef(node.block, pous);
      const userPou = pous.get(upper(node.block));
      if (!def) {
        if (userPou && userPou.pou.kind === "FUNCTION") add(`${path}.block`, `"${node.block}" is a FUNCTION; use a call box or a func output`);
        else if (!userPou) add(`${path}.block`, `unknown block "${node.block}"`);
        // A user FUNCTION_BLOCK that does not parse is reported by the compile.
        checkInstance(path, node, null);
        return;
      }

      checkInstance(path, node, def);

      // EN / ENO are valid power pins on every block; without a BOOL input or
      // output the defaults are EN / ENO themselves (catalog.powerPin).
      const powerIn = catalog.powerPin(def, node, "in");
      if (!powerIn) add(`${path}.powerIn`, `${def.name} has no input "${node.powerIn}"`);
      else if (has(def.inputs, powerIn) && def.inputs[powerIn] !== "BOOL") {
        add(`${path}.powerIn`, `${def.name}.${powerIn} is ${def.inputs[powerIn]}, power needs BOOL`);
      }

      const powerOut = catalog.powerPin(def, node, "out");
      if (!powerOut) add(`${path}.powerOut`, `${def.name} has no output "${node.powerOut}"`);
      else if (has(def.outputs, powerOut) && def.outputs[powerOut] !== "BOOL") {
        add(`${path}.powerOut`, `${def.name}.${powerOut} is ${def.outputs[powerOut]}, power needs BOOL`);
      }

      const seenPins = new Set();
      for (const key of Object.keys(node.pins || {})) {
        const p = `${path}.pins.${key}`;
        const pin = catalog.findPin(def.inputs, key);
        if (!pin && upper(key) === catalog.EN) { add(p, "EN only takes rung power: set powerIn to EN"); continue; }
        if (!pin) { add(p, `${def.name} has no input "${key}"`); continue; }
        if (seenPins.has(pin)) { add(p, `input ${pin} is wired twice`); continue; }
        seenPins.add(pin);
        if (pin === powerIn) { add(p, `${pin} is the power input and takes rung power`); continue; }
        if (!catalog.isElementaryType(def.inputs[pin]) && !catalog.isArrayType(def.inputs[pin])) { add(p, `${def.name}.${pin} is ${def.inputs[pin]} and cannot be wired`); continue; }
        checkOperand(p, node.pins[key], def.inputs[pin]);
      }

      const seenOuts = new Set();
      for (const key of Object.keys(node.outs || {})) {
        const p = `${path}.outs.${key}`;
        const pin = catalog.findPin(def.outputs, key);
        if (!pin && upper(key) === catalog.ENO) { add(p, "ENO only carries rung power: set powerOut to ENO"); continue; }
        if (!pin) { add(p, `${def.name} has no output "${key}"`); continue; }
        if (seenOuts.has(pin)) { add(p, `output ${pin} is copied twice`); continue; }
        seenOuts.add(pin);
        if (pin === powerOut) { add(p, `${pin} is the power output and carries rung power`); continue; }
        if (!catalog.isElementaryType(def.outputs[pin]) && !catalog.isArrayType(def.outputs[pin])) { add(p, `${def.name}.${pin} is ${def.outputs[pin]} and cannot be copied`); continue; }
        checkTarget(p, node.outs[key], def.outputs[pin]);
      }
    }

    function checkInstance(path, node, def) {
      const p = `${path}.instance`;
      const entry = lookup(p, node.instance);
      if (!entry) return;
      if (upper(entry.type) !== upper(node.block)) {
        add(p, `"${node.instance}" is ${entry.type}, the block is ${def ? def.name : node.block}`);
      }
      const key = upper(node.instance);
      if (placed.has(key)) add(p, `instance "${node.instance}" is already placed at ${placed.get(key)}`);
      else placed.set(key, path);
    }

    function checkLogic(path, node) {
      claimId(node.id, path);
      if (has(node, "series") || has(node, "parallel")) {
        const key = has(node, "series") ? "series" : "parallel";
        node[key].forEach((child, i) => checkLogic(`${path}.${key}[${i}]`, child));
      } else if (has(node, "contact")) {
        if (inFunction && (node.contact === "P" || node.contact === "N")) {
          add(`${path}.contact`, `edge contacts need memory and cannot be used in FUNCTION ${inFunction}`);
        }
        checkBool(`${path}.var`, node.var, "contact", "read");
      } else if (has(node, "compare")) {
        const ops = testOperands([`${path}.left`, `${path}.right`], [node.left, node.right]);
        // The engine compiles any comparison, so the type rule is ours:
        // both sides numeric, or both of the same type.
        if (ops && compareClass(ops.types[0]) !== compareClass(ops.types[1])) {
          const op = catalog.COMPARE_OPS[node.compare];
          add(path, `cannot compare ${node.left} ${op} ${node.right} (${ops.types[0]} with ${ops.types[1]})`);
        }
      } else if (has(node, "expr")) {
        checkExprText(`${path}.expr`, node.expr);
      } else if (has(node, "block")) {
        if (inFunction) add(`${path}.block`, `function blocks cannot be used in FUNCTION ${inFunction} (a FUNCTION has no memory)`);
        else checkBlock(path, node);
      } else if (has(node, "call")) {
        const before = errors.length;
        const type = checkCall(path, node);
        wires.set(node.id, errors.length > before || type === BROKEN ? { broken: true } : { type: type || null });
      }
    }

    // §4.2 `call`: a function box on the rung. Power goes into EN and the rung
    // continues from ENO, so EN / ENO cannot be wired as ordinary pins.
    // Returns the result type of the box (null: no value or not known).
    function checkCall(path, node) {
      const keys = Object.keys(node.args);
      const fn = catalog.functionDef(node.call, keys.length, callable);
      if (!fn) {
        const entry = pous.get(upper(node.call));
        if (entry && entry.pou.kind === "FUNCTION") {
          return add(`${path}.call`, `"${node.call}" is listed after FUNCTION ${inFunction} (or is that function); a FUNCTION may only call functions above it`);
        }
        if (entry) return add(`${path}.call`, `"${node.call}" is a FUNCTION_BLOCK; place it as a block`);
        return add(`${path}.call`, `unknown function "${node.call}"`);
      }
      let wiredEnable = false;
      for (const key of keys) {
        if (upper(key) === catalog.EN || upper(key) === catalog.ENO) {
          add(`${path}.args.${key}`, `${upper(key)} carries the rung power and cannot be wired`);
          wiredEnable = true;
        }
      }
      for (const key of Object.keys(node.outs || {})) {
        if (upper(key) === catalog.EN || upper(key) === catalog.ENO) {
          add(`${path}.outs.${key}`, `${upper(key)} carries the rung power and cannot be wired`);
          wiredEnable = true;
        }
      }
      if (fn.error) return BROKEN;                  // a FUNCTION that does not parse is reported by the compile
      if (wiredEnable) return null;
      if (fn.user) return checkUserCall(path, node, fn, keys);

      if (has(node, "outs")) add(`${path}.outs`, `${fn.name} has no outputs besides its result`);
      // Standard functions are overloaded and extensible: every parameter must
      // be named, and the engine decides types and names in a test compile.
      const missing = fn.params.filter(p => !keys.some(k => upper(k) === p.name)).map(p => p.name);
      if (missing.length) {
        return add(`${path}.args`, `${fn.name} needs ${missing.join(", ")} (a function box names every argument)`);
      }
      const ops = testOperands(keys.map(k => `${path}.args.${k}`), keys.map(k => node.args[k]));
      if (!ops) return null;
      const parts = keys.map((k, i) => `${k} := ${ops.out[i]}`);
      const ordered = fn.params.map(p => ops.types[keys.findIndex(k => upper(k) === p.name)]);
      const result = catalog.callResultType(fn.name, ordered, callable);
      // `out` is optional: the result may only be wired on to another box.
      let statement = `LD_X := ${fn.name}(${parts.join(", ")});`;
      const decls = [...ops.decls.values()].concat([["LD_X", result || "DINT"]]);
      if (has(node, "out")) {
        const target = valueVar(`${path}.out`, node.out, "write");
        if (!target) return null;
        // The target may also be an input (PTR := SUB(PTR, 1) in IEC 61131-3 Annex F.4);
        // an array element stands in as a plain variable of its type.
        const name = target.kind === "element" ? "LD_T" : target.v.name;
        if (target.kind === "element" || !ops.decls.has(upper(node.out))) decls.push([name, target.type]);
        statement += ` ${name} := LD_X;`;
      }
      const message = testCompile(decls, statement);
      if (message) add(path, message.replace(/LD_X/g, has(node, "out") ? node.out : "the result"));
      return result;
    }

    // User FUNCTION: inputs not wired keep their declared default (as in ST).
    function checkUserCall(path, node, fn, keys) {
      if (fn.inOuts.length) {
        return add(`${path}.call`, `${fn.name} has VAR_IN_OUT ${fn.inOuts.join(", ")} and cannot be a function box`);
      }
      const seen = new Set();
      for (const key of keys) {
        const p = `${path}.args.${key}`;
        const param = fn.params.find(x => upper(x.name) === upper(key));
        if (!param) { add(p, `${fn.name} has no input "${key}"`); continue; }
        if (seen.has(param.name)) { add(p, `input ${param.name} is wired twice`); continue; }
        seen.add(param.name);
        checkOperand(p, node.args[key], param.type);
      }
      for (const key of Object.keys(node.outs || {})) {
        const p = `${path}.outs.${key}`;
        const pin = catalog.findPin(fn.outputs, key);
        if (!pin) { add(p, `${fn.name} has no output "${key}"`); continue; }
        checkTarget(p, node.outs[key], fn.outputs[pin]);
      }
      if (has(node, "out")) {
        if (!fn.result) add(`${path}.out`, `${fn.name} returns no value`);
        else checkTarget(`${path}.out`, node.out, fn.result);
      }
      return fn.result;
    }

    function checkFunc(path, out) {
      const userPou = pous.get(upper(out.func));
      if (userPou && userPou.pou.kind === "FUNCTION") {
        const info = userPou.info;
        const target = checkTarget(`${path}.out`, out.out, null);
        if (info.error) return;                    // reported by the compile
        if (info.params.length !== out.args.length) {
          return add(`${path}.args`, `${out.func} takes ${info.params.length} argument(s), got ${out.args.length}`);
        }
        out.args.forEach((a, i) => checkOperand(`${path}.args[${i}]`, a, info.params[i].type));
        if (target && info.returnType && !E.types.canAssignImplicit(target.type, info.returnType)) {
          add(`${path}.out`, `cannot store ${info.returnType} in "${out.out}" (${target.type})`);
        }
        return;
      }
      if (userPou) return add(`${path}.func`, `"${out.func}" is a FUNCTION_BLOCK; place it as a block`);
      if (!catalog.isStandardFunction(out.func)) return add(`${path}.func`, `unknown function "${out.func}"`);

      const target = valueVar(`${path}.out`, out.out, "write");
      const ops = testOperands(out.args.map((_, i) => `${path}.args[${i}]`), out.args);
      if (!target || !ops) return;
      const name = target.kind === "element" ? "LD_T" : target.v.name;
      ops.decls.set(target.kind === "element" ? "LD_T" : upper(out.out), [name, target.type]);
      const message = testCompile([...ops.decls.values()], `${name} := ${out.func}(${ops.out.join(", ")});`);
      if (message) add(path, message);
    }

    function checkOutput(path, out) {
      claimId(out.id, path);
      if (has(out, "coil")) {
        checkBool(`${path}.var`, out.var, "coil", "write");
      } else if (has(out, "move")) {
        const target = valueVar(`${path}.to`, out.to, "write");
        if (target) checkOperand(`${path}.move`, out.move, target.type);
        else checkOperand(`${path}.move`, out.move, null);
      } else if (has(out, "func")) {
        checkFunc(path, out);
      } else if (has(out, "execute")) {
        checkExecuteText(`${path}.execute`, out.execute);
      }
    }

    function checkRungs(rungs, prefix) {
      rungs.forEach((rung, i) => {
        const path = `${prefix}rungs[${i}]`;
        claimId(rung.id, path);
        wires = new Map();
        if (rung.logic !== null) checkLogic(`${path}.logic`, rung.logic);
        rung.outputs.forEach((out, j) => checkOutput(`${path}.outputs[${j}]`, out));
      });
    }

    checkRungs(project.rungs, "");

    // ---------------------------------------------- LD FUNCTION bodies

    (project.pous || []).forEach((pou, i) => {
      if (catalog.isLadderPou(pou) && pou.kind === "FUNCTION") checkFunctionBody(pou, i);
    });

    // A FUNCTION body is its own scope: its variables, its result (the
    // function name) and ENO. It may only call POUs listed above it.
    function checkFunctionBody(pou, index) {
      const prefix = `pous[${index}].`;
      vars = new Map();
      callable = catalog.pousBefore(pous, index);
      inFunction = pou.name;
      if (has(pou, "returnType") && catalog.isElementaryType(pou.returnType)) {
        vars.set(upper(pou.name), { v: { name: pou.name }, type: catalog.canonicalType(pou.returnType), kind: "elem" });
      }
      vars.set(catalog.ENO, { v: { name: catalog.ENO }, type: "BOOL", kind: "elem" });

      pou.variables.forEach((v, j) => {
        const path = `${prefix}variables[${j}]`;
        const nameError = catalog.checkName(v.name);
        if (nameError) add(`${path}.name`, nameError);
        else if (upper(v.name) === catalog.EN || upper(v.name) === catalog.ENO) add(`${path}.name`, `"${v.name}" is the implicit ${upper(v.name)} of every FUNCTION`);
        else if (upper(v.name) === upper(pou.name)) add(`${path}.name`, `"${v.name}" is the function's own name (its result)`);
        else if (pous.has(upper(v.name)) || catalog.standardBlock(v.name)) add(`${path}.name`, `"${v.name}" is the name of a POU`);
        else if (vars.has(upper(v.name))) add(`${path}.name`, `"${v.name}" is declared twice in FUNCTION ${pou.name}`);
        if (!catalog.FUNCTION_SECTIONS.includes(v.section)) {
          add(`${path}.section`, `must be one of ${catalog.FUNCTION_SECTIONS.join(", ")} in a FUNCTION, got "${v.section}"`);
        }
        if (has(v, "address")) add(`${path}.address`, "a FUNCTION variable cannot have an address");
        let entry;
        const array = catalog.parseArrayType(v.type);
        if (catalog.isElementaryType(v.type)) entry = { v, type: catalog.canonicalType(v.type), kind: "elem" };
        else if (array) entry = arrayEntry(`${path}.type`, v, array);
        else {
          const fb = catalog.standardBlock(v.type) || (pous.get(upper(v.type)) && pous.get(upper(v.type)).pou.kind === "FUNCTION_BLOCK");
          add(`${path}.type`, fb ? `a FUNCTION cannot hold function block instances ("${v.type}")` : `unknown type "${v.type}"`);
          entry = { v, type: upper(v.type), kind: "bad" };
        }
        if (!nameError && !vars.has(upper(v.name))) vars.set(upper(v.name), entry);
        if (has(v, "init") && entry.kind === "array") checkArrayInit(`${path}.init`, v.init, entry);
        if (has(v, "init") && entry.kind === "elem") {
          const op = classifyOperand(v.init);
          if (op.kind !== "literal") add(`${path}.init`, `must be a ${entry.type} literal, got "${v.init}"`);
          else checkLiteral(`${path}.init`, op, entry.type);
        }
      });
      checkRungs(pou.rungs, prefix);
    }

    return errors;
  }

  return { validate, classifyOperand };
});
