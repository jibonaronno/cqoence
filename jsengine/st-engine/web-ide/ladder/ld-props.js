// Property panel: edits the selected rung, element or group. Every field
// commits on "change" (Enter or leaving the field; Ctrl+Enter in text areas)
// through ctx.change(), so edits are validated and undoable. Variable fields
// suggest declared variables and offer to declare a missing one.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog, edit } = LD;

  const CONTACTS = [["NO", "NO  normally open"], ["NC", "NC  normally closed"], ["P", "P  rising edge"], ["N", "N  falling edge"]];
  const COILS = [["normal", "( )  coil"], ["negated", "(/)  negated coil"], ["set", "(S)  set"], ["reset", "(R)  reset"]];
  // Variables that can hold a value (not a block instance): for value fields.
  const isValue = v => catalog.isElementaryType(v.type);
  const ABOUT_KEY = "st-ide.ladder.about";        // "What it does" open ("1") or closed ("0")
  const COMPARES = Object.keys(catalog.COMPARE_OPS).map(k => [k, `${k}  ${catalog.COMPARE_OPS[k]}`]);
  const COMMON_FUNCTIONS = ["ADD", "SUB", "MUL", "DIV", "MOD", "MIN", "MAX", "LIMIT", "SEL", "MUX", "ABS", "SQRT",
    "MOVE", "SHL", "SHR", "AND", "OR", "XOR", "NOT", "INT_TO_REAL", "REAL_TO_INT", "TRUNC", "LEN", "CONCAT"];
  // Suggestions for function boxes besides COMMON_FUNCTIONS (any engine function can be typed).
  const CONVERSIONS = ["BCD_TO_INT", "INT_TO_BCD", "INT_TO_DINT", "DINT_TO_INT", "INT_TO_WORD", "WORD_TO_INT",
    "BOOL_TO_INT", "INT_TO_BOOL", "REAL_TO_DINT", "DINT_TO_REAL", "TIME_TO_DINT", "DINT_TO_TIME"];

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "className") node.className = attrs[key];
      else if (key === "value") node.value = attrs[key];
      else if (attrs[key] !== undefined && attrs[key] !== false) node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
    }
    for (const child of children || []) node.append(child);
    return node;
  }

  // "a, 'x,y', MIN(b, c)" -> ["a", "'x,y'", "MIN(b, c)"]
  function splitArgs(text) {
    const out = [];
    let depth = 0;
    let quote = null;
    let cur = "";
    for (const ch of String(text)) {
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === "'" || ch === "\"") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim() !== "" || out.length) out.push(cur.trim());
    return out;
  }

  class PropertyPanel {
    // ctx: { project, selection, problems, change(label, fn), select(sel) }
    constructor(container, ctx) {
      this.container = container;
      this.ctx = ctx;
      this.uid = 0;
    }

    // ▾ / ▸: hides everything below the title (ctx.collapsed / ctx.toggleCollapsed).
    collapseButton() {
      const collapsed = Boolean(this.ctx.collapsed);
      const b = el("button", { type: "button", className: "ld-collapse", "aria-expanded": String(!collapsed),
        "aria-controls": this.container.id, title: collapsed ? "Show the properties" : "Hide the properties (more room for the diagram)",
        text: collapsed ? "▸" : "▾" });
      b.addEventListener("click", () => this.ctx.toggleCollapsed());
      return b;
    }

    focusFirst() {
      const field = this.container.querySelector("input:not([disabled]), select, textarea");
      if (field) {
        field.focus();
        if (field.select) field.select();
      }
    }

    render() {
      const active = document.activeElement;
      const keep = active && this.container.contains(active) ? active.dataset.key : null;
      const sel = this.ctx.selection;
      const project = this.ctx.project;
      const at = sel ? edit.where(project, sel.id) : null;

      this.container.textContent = "";
      const head = el("div", { className: "ld-propshead" });
      this.container.append(head);
      if (!at) {
        head.append(this.collapseButton(), el("h3", { text: "Properties" }));
        this.container.append(el("p", { className: "ld-help", text:
          "Select a rung or element to edit it. The palette inserts at the selection (After / Before / Branch); with nothing selected it starts a new rung." }));
        return;
      }
      this.form = el("div", { className: "ld-propform" });
      this.container.append(this.form);
      if (at.kind === "rung") this.rungForm(at.rung);
      else this.nodeForm(at.node, at);
      // The title goes into the header, next to the collapse button.
      head.append(this.collapseButton(), this.form.querySelector("h3"));

      const messages = this.problemsFor(at.id);
      if (messages.length) {
        this.container.append(el("ul", { className: "ld-propproblems" }, messages.map(m => el("li", { text: m }))));
      }
      if (keep) {
        const again = this.container.querySelector(`[data-key="${keep}"]`);
        if (again) again.focus();
      }
    }

    problemsFor(id) {
      const out = [];
      for (const p of this.ctx.problems) {
        const loc = LD.model.locatePath(this.ctx.project, p.path);
        if (loc && loc.id === id) out.push(p.path.slice(loc.path.length).replace(/^\./, "") ? `${p.path.slice(loc.path.length + 1)}: ${p.message}` : p.message);
      }
      return out;
    }

    // ------------------------------------------------------------- helpers

    field(label, control, key, hint) {
      control.dataset.key = key;
      const id = `ldp${++this.uid}`;
      control.id = id;
      const row = el("div", { className: "ld-propfield" }, [el("label", { for: id, text: label }), control]);
      if (hint) row.append(el("span", { className: "ld-help", text: hint }));
      this.form.append(row);
      return control;
    }

    select(options, value) {
      const s = el("select");
      let found = false;
      for (const [v, label] of options) {
        const o = el("option", { value: v, text: label });
        if (v === value) { o.selected = true; found = true; }
        s.append(o);
      }
      if (!found && value !== undefined) s.prepend(el("option", { value, text: `${value} (?)`, selected: true }));
      return s;
    }

    textarea(value, rows) {
      const t = el("textarea", { rows: String(Math.min(12, Math.max(rows || 3, String(value).split("\n").length + 1))), spellcheck: "false" });
      t.value = value;
      t.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.stopPropagation();                 // not the IDE's Ctrl+Enter (compile)
          t.dispatchEvent(new Event("change"));
        }
        if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey) {
          event.preventDefault();
          const s = t.selectionStart;
          t.value = `${t.value.slice(0, s)}  ${t.value.slice(t.selectionEnd)}`;
          t.selectionStart = t.selectionEnd = s + 2;
        }
      });
      return t;
    }

    // An input with suggestions of declared variables (filter(v) -> bool).
    // declare: type to offer when the typed name is not declared yet.
    // reads: also suggest block outputs `instance.output` (read only, FORMAT-v2 §4.1).
    // Arrays are offered by their first element (`STK[0]`) when the element type fits.
    varInput(value, filter, declare, reads) {
      const listId = `ldpl${++this.uid}`;
      const list = el("datalist", { id: listId });
      for (const v of this.ctx.project.variables) {
        if (filter(v)) list.append(el("option", { value: v.name, label: `${v.type}${v.address ? ` · ${v.address}` : ""}` }));
      }
      for (const v of this.ctx.project.variables) {
        const array = catalog.parseArrayType(v.type);
        if (!array || array.error || !filter({ type: array.elem })) continue;
        list.append(el("option", { value: `${v.name}[${array.dims.map(d => d[0]).join(", ")}]`, label: `${array.elem} · element of ${array.text}` }));
      }
      if (reads) {
        const pous = catalog.pouTable(this.ctx.project);
        for (const v of this.ctx.project.variables) {
          const def = catalog.blockDef(v.type, pous);
          if (!def) continue;
          for (const pin of Object.keys(def.outputs)) {
            if (filter({ type: def.outputs[pin] })) list.append(el("option", { value: `${v.name}.${pin}`, label: `${def.outputs[pin]} · output of ${def.name}` }));
          }
        }
      }
      const input = el("input", { value: value || "", list: listId, spellcheck: "false", placeholder: "variable" });
      const wrap = el("span", { className: "ld-varinput" }, [input, list]);
      if (declare && value && !LD.model.findVariable(this.ctx.project, value) && !catalog.checkName(value) &&
          LD.validate.classifyOperand(value).kind === "var") {
        const b = el("button", { type: "button", className: "small", text: `Declare ${value} : ${declare}` });
        b.addEventListener("click", () => this.ctx.change(`declare ${value}`, (p, m) => m.addVariable(p, { name: value, type: declare, section: "VAR" })));
        wrap.append(b);
      }
      input.wrapper = wrap;
      return input;
    }

    commit(control, label, fn) {
      control.addEventListener("change", () => this.ctx.change(label, fn));
    }

    update(node, label, changes) {
      this.ctx.change(label, (p, m) => m.updateNode(p, node.id, changes));
    }

    // A field bound to node[key]; empty optional values are removed.
    bind(node, key, control, label, optional) {
      control.addEventListener("change", () => {
        const value = control.value;
        this.update(node, label || `edit ${key}`, { [key]: optional && value.trim() === "" ? undefined : value });
      });
    }

    // ---------------------------------------------------------------- forms

    rungForm(rung) {
      const project = this.ctx.project;
      this.form.append(el("h3", { text: `Rung ${project.rungs.indexOf(rung) + 1}  (${rung.id})` }));
      const comment = this.field("Comment", el("input", { value: rung.comment || "" }), "comment");
      this.commit(comment, "edit rung comment", () => {
        if (comment.value.trim()) rung.comment = comment.value;
        else delete rung.comment;
      });
      const leaves = [];
      LD.model.eachNode(rung.logic, n => { if (!n.series && !n.parallel) leaves.push(n); });
      this.form.append(el("p", { className: "ld-help", text:
        `${leaves.length} logic element(s), ${rung.outputs.length} output(s). ` +
        (rung.logic ? "" : "No logic: the rung is always powered. ") +
        (rung.outputs.length ? "" : "Add a coil or box from the palette; a rung needs at least one output.") }));
    }

    nodeForm(node, at) {
      const vars = this.ctx.project.variables;
      const isBool = v => catalog.canonicalType(v.type) === "BOOL";
      const kind = Object.keys(catalog.LOGIC_KINDS).concat(Object.keys(catalog.OUTPUT_KINDS)).find(k => k in node);
      const titles = { series: "Series group", parallel: "Parallel group", contact: "Contact", compare: "Compare",
        expr: "ST condition", block: "Function block", call: "Function box", coil: "Coil", move: "Move", func: "Function",
        execute: "ST statements" };
      this.form.append(el("h3", { text: `${titles[kind] || kind}  (${node.id})` }));
      this.about(node);

      switch (kind) {
        case "series":
        case "parallel":
          this.form.append(el("p", { className: "ld-help", text: kind === "series"
            ? `${node.series.length} elements in series. Insert → Branch puts a parallel branch around this whole group.`
            : `${node.parallel.length} parallel branches. Insert → After / Before adds in series with the whole group.` }));
          break;
        case "contact":
          this.bind(node, "contact", this.field("Type", this.select(CONTACTS, node.contact), "contact"), "change contact type");
          this.varField(node, "var", "Variable", isBool, "BOOL", null, true);
          break;
        case "coil":
          this.bind(node, "coil", this.field("Type", this.select(COILS, node.coil), "coil"), "change coil type");
          this.varField(node, "var", "Variable", isBool, "BOOL");
          break;
        case "compare":
          this.varField(node, "left", "Left", isValue, null, "variable or literal", true);
          this.bind(node, "compare", this.field("Operator", this.select(COMPARES, node.compare), "compare"), "change operator");
          this.varField(node, "right", "Right", isValue, null, "variable or literal", true);
          break;
        case "expr": {
          const t = this.field("ST condition", this.textarea(node.expr, 2), "expr", "One BOOL expression, no ';'. Ctrl+Enter applies.");
          this.bind(node, "expr", t, "edit ST condition");
          break;
        }
        case "execute": {
          const t = this.field("ST statements", this.textarea(node.execute, 4), "execute", "Runs when the rung has power. Ctrl+Enter applies.");
          this.bind(node, "execute", t, "edit ST statements");
          break;
        }
        case "move":
          this.varField(node, "move", "Source", isValue, null, "variable or literal", true);
          this.varField(node, "to", "To", isValue, "INT");
          break;
        case "func": {
          const listId = `ldpf${++this.uid}`;
          const fns = COMMON_FUNCTIONS.concat((this.ctx.project.pous || []).filter(p => p.kind === "FUNCTION").map(p => p.name));
          const input = el("input", { value: node.func, list: listId, spellcheck: "false" });
          this.field("Function", input, "func");
          this.form.append(el("datalist", { id: listId }, fns.map(f => el("option", { value: f }))));
          this.bind(node, "func", input, "change function");
          const args = this.field("Arguments", el("input", { value: (node.args || []).join(", "), spellcheck: "false" }), "args", "comma separated");
          args.addEventListener("change", () => this.update(node, "edit arguments", { args: splitArgs(args.value) }));
          this.varField(node, "out", "Result to", isValue, "INT");
          break;
        }
        case "block":
          this.blockForm(node, vars);
          break;
        case "call":
          this.callForm(node, at);
          break;
        default:
      }
      if (kind) {
        const comment = this.field("Comment", el("input", { value: node.comment || "" }), "comment");
        this.bind(node, "comment", comment, "edit comment", true);
      }
      if (at.kind === "output" && at.rung.logic === null) {
        this.form.append(el("p", { className: "ld-help", text: "This rung has no logic, so the output runs every scan." }));
      }
    }

    // "What it does" (ld-help.js): the operation, and the inputs and outputs with
    // their types and connections. Collapsible; the choice is remembered.
    about(node) {
      const project = this.ctx.project;
      const d = LD.help.describe(node, { variables: project.variables, file: project.$root || project });
      const box = el("details", { className: "ld-about" });
      let open = "1";
      try { open = localStorage.getItem(ABOUT_KEY) || "1"; } catch (_error) { /* default open */ }
      box.open = open === "1";
      box.addEventListener("toggle", () => { try { localStorage.setItem(ABOUT_KEY, box.open ? "1" : "0"); } catch (_error) { /* ignore */ } });
      box.append(el("summary", { text: "What it does" }), el("p", { className: "ld-about-op", text: d.operation }));
      const table = (title, pins) => el("table", { className: "ld-pins" }, [
        el("caption", { text: title }),
        el("thead", {}, [el("tr", {}, ["Name", "Type", "Connected to", ""].map(t => el("th", { text: t })))]),
        el("tbody", {}, pins.map(p => el("tr", {}, [
          el("td", { className: "name", text: p.name }),
          el("td", { className: "type", text: p.type }),
          el("td", { className: p.connected === "rung" ? "rung" : "", text: p.connected === "rung" ? "rung power" : p.connected || "—" }),
          el("td", { className: "note", text: p.note })])))
      ]);
      const tables = [];
      if (d.inputs.length) tables.push(table("Inputs", d.inputs));
      if (d.outputs.length) tables.push(table("Outputs", d.outputs));
      if (tables.length) box.append(el("div", { className: "ld-pintables" }, tables));
      for (const n of d.notes) box.append(el("p", { className: "ld-help", text: n }));
      this.form.append(box);
    }

    varField(node, key, label, filter, declare, hint, reads) {
      const input = this.varInput(node[key], filter, declare, reads);
      input.dataset.key = key;
      const id = `ldp${++this.uid}`;
      input.id = id;
      const row = el("div", { className: "ld-propfield" }, [el("label", { for: id, text: label }), input.wrapper]);
      if (hint) row.append(el("span", { className: "ld-help", text: hint }));
      this.form.append(row);
      this.bind(node, key, input, `edit ${label.toLowerCase()}`);
    }

    blockForm(node, vars) {
      const pous = catalog.pouTable(this.ctx.project);
      const def = catalog.blockDef(node.block, pous);
      this.form.append(el("div", { className: "ld-propfield" }, [el("label", { text: "Block" }), el("code", { text: node.block })]));

      const instances = vars.filter(v => catalog.upper(v.type) === catalog.upper(node.block)).map(v => [v.name, v.name]);
      const inst = this.field("Instance", this.select(instances, node.instance), "instance");
      this.bind(node, "instance", inst, "change instance");
      const fresh = el("button", { type: "button", className: "small", text: "New instance" });
      fresh.addEventListener("click", () => this.ctx.change("new instance", (p, m) => {
        const name = edit.instanceName(p, def ? def.name : node.block);
        m.addVariable(p, { name, type: def ? def.name : node.block, section: "VAR" });
        m.updateNode(p, node.id, { instance: name });
      }));
      inst.parentNode.append(fresh);
      if (!def) {
        this.form.append(el("p", { className: "ld-help", text: "Unknown block: its pins cannot be shown." }));
        return;
      }

      // Power pins: the block's BOOL pins, or EN / ENO (IEC 61131-3 2.5.2.1a), which
      // every block has. With EN the old power input (TON's IN) becomes an ordinary pin.
      const bools = group => Object.keys(group).filter(k => group[k] === "BOOL").map(k => [k, k]);
      const withEnable = (choices, pin, label) =>
        (choices.some(c => catalog.upper(c[0]) === pin) ? choices : [[pin, label]].concat(choices));
      const powerIn = catalog.powerPin(def, node, "in") || node.powerIn;
      const powerOut = catalog.powerPin(def, node, "out") || node.powerOut;
      const enabled = catalog.upper(powerIn) === catalog.EN && catalog.upper(powerOut) === catalog.ENO;
      const onlyEnable = catalog.defaultPowerIn(def) === catalog.EN && catalog.defaultPowerOut(def) === catalog.ENO;
      const en = el("input", { type: "checkbox" });
      en.checked = enabled;
      en.disabled = onlyEnable;
      this.field("EN / ENO", en, "enable", onlyEnable
        ? "this block has no BOOL pins, so the rung always runs through EN / ENO"
        : "rung power enables the block (EN) and continues from ENO; while EN is off the block does not run and ENO is FALSE");
      en.addEventListener("change", () => this.update(node, en.checked ? "use EN / ENO" : "use the block's own power pins", en.checked
        ? { powerIn: catalog.EN, powerOut: catalog.ENO, pins: this.without(node.pins, catalog.EN), outs: this.without(node.outs, catalog.ENO) }
        : { powerIn: undefined, powerOut: undefined }));
      const pi = this.field("Power in", this.select(withEnable(bools(def.inputs), catalog.EN, "EN (enable)"), powerIn), "powerIn", "rung power enters here");
      pi.addEventListener("change", () => this.update(node, "change power input",
        { powerIn: pi.value === catalog.defaultPowerIn(def) ? undefined : pi.value, pins: this.without(node.pins, pi.value) }));
      const po = this.field("Power out", this.select(withEnable(bools(def.outputs), catalog.ENO, "ENO (enable out)"), powerOut), "powerOut", "rung power continues from here");
      po.addEventListener("change", () => this.update(node, "change power output",
        { powerOut: po.value === catalog.defaultPowerOut(def) ? undefined : po.value, outs: this.without(node.outs, po.value) }));

      const inputs = Object.keys(def.inputs).filter(k => k !== powerIn);
      const outputs = Object.keys(def.outputs).filter(k => k !== powerOut);
      if (inputs.length) this.form.append(el("h4", { text: "Inputs" }));
      for (const pin of inputs) this.pinField(node, "pins", pin, `${pin} : ${def.inputs[pin]}`, fitsType(def.inputs[pin]), null);
      if (outputs.length) this.form.append(el("h4", { text: "Outputs" }));
      for (const pin of outputs) this.pinField(node, "outs", pin, `${pin} : ${def.outputs[pin]}`, fitsType(def.outputs[pin]), def.outputs[pin]);
    }

    // Function box (FORMAT-v2 §4.2): power into EN, rung continues from ENO.
    callForm(node, at) {
      const project = this.ctx.project;
      const pous = catalog.pouTable(project);
      const keys = Object.keys(node.args || {});
      const { fn, names, extensible } = catalog.callParams(node.call, keys.length, pous);
      const listId = `ldpf${++this.uid}`;
      // Inside an LD FUNCTION only the functions above it may be called.
      const userFns = catalog.callableFunctions(project).map(p => p.name);
      const pick = el("input", { value: node.call, list: listId, spellcheck: "false" });
      this.field("Function", pick, "call", "a standard function or a FUNCTION of this file");
      this.form.append(el("datalist", { id: listId }, userFns.concat(COMMON_FUNCTIONS, CONVERSIONS).map(f => el("option", { value: f }))));
      pick.addEventListener("change", () => {
        // The new function's inputs keep the old values in order.
        const name = pick.value.trim();
        const next = catalog.callParams(name, Math.max(keys.length, 1), pous);
        const values = keys.map(k => node.args[k]);
        const args = {};
        (next.fn ? next.names : keys).forEach((n, i) => { args[n] = values[i] !== undefined ? values[i] : ""; });
        const changes = { call: next.fn ? next.fn.name : name, args, outs: undefined };
        if (next.fn && next.fn.user && !next.fn.result) changes.out = undefined;
        this.update(node, "change function", changes);
      });
      this.form.append(el("p", { className: "ld-help", text:
        "An input may be wired from an earlier box of this rung: @<box id>." }));
      if (!fn) {
        this.form.append(el("p", { className: "ld-help", text: "Unknown function: its inputs cannot be listed." }));
        return;
      }

      // Earlier boxes of the rung that return a value can feed an input.
      const wires = [];
      let seen = false;
      LD.model.eachNode(at.rung.logic, n => {
        if (n === node) seen = true;
        if (seen || !n.call) return;
        const c = catalog.callParams(n.call, Object.keys(n.args || {}).length, pous);
        if (c.fn && (!c.fn.user || c.fn.result)) wires.push([`@${n.id}`, `result of ${n.call} (${n.id})`]);
      });

      this.form.append(el("h4", { text: "Inputs" }));
      const shown = names.concat(keys.filter(k => !names.some(n => catalog.upper(n) === catalog.upper(k))));
      for (const name of shown) {
        const param = (fn.params || []).find(p => catalog.upper(p.name) === catalog.upper(name));
        const label = param && param.type ? `${name} : ${param.type}` : name;
        this.argField(node, name, label, fitsType(param && param.type), wires, !fn.user);
      }
      if (extensible) {
        const more = el("button", { type: "button", className: "small", text: "+ input" });
        more.addEventListener("click", () => {
          const next = catalog.callParams(node.call, names.length + 1, pous).names;
          this.update(node, "add input", { args: Object.assign({}, node.args, { [next[next.length - 1]]: "" }) });
        });
        const row = el("div", { className: "ld-propfield" }, [el("label", { text: "" }), more]);
        if (names.length > 2) {
          const less = el("button", { type: "button", className: "small", text: "− input" });
          less.addEventListener("click", () => this.update(node, "remove input", { args: this.without(node.args, names[names.length - 1]) || {} }));
          row.append(less);
        }
        this.form.append(row);
      }

      this.form.append(el("h4", { text: "Result" }));
      if (fn.user && !fn.result) {
        this.form.append(el("p", { className: "ld-help", text: `${fn.name} returns no value.` }));
      } else {
        // A standard function's result type depends on its inputs ("ANY" here).
        const resultType = fn.user ? fn.result : null;
        const out = this.varInput(node.out || "", isValue, resultType);
        out.placeholder = "not stored";
        const id = `ldp${++this.uid}`;
        out.id = id;
        out.dataset.key = "out";
        this.form.append(el("div", { className: "ld-propfield" }, [el("label", { for: id, text: `Result to${resultType ? ` (${resultType})` : ""}` }), out.wrapper,
          el("span", { className: "ld-help", text: `written only when ENO is TRUE; wire it on with @${node.id}` })]));
        out.addEventListener("change", () => this.update(node, "edit result", { out: out.value.trim() || undefined }));
      }
      const outputs = Object.keys(fn.outputs || {});
      if (outputs.length) this.form.append(el("h4", { text: "Outputs" }));
      for (const pin of outputs) this.pinField(node, "outs", pin, `${pin} : ${fn.outputs[pin]}`, isValue, fn.outputs[pin]);
    }

    // One input of a function box: a variable, a literal or an @box wire.
    // Standard function inputs stay listed when empty (all are required).
    argField(node, name, label, filter, wires, keepEmpty) {
      const key = Object.keys(node.args).find(k => catalog.upper(k) === catalog.upper(name));
      const input = this.varInput(key !== undefined ? node.args[key] : "", filter, null, true);
      input.placeholder = keepEmpty ? "required" : "default";
      const list = input.wrapper.querySelector("datalist");
      for (const [value, text] of wires) list.append(el("option", { value, label: text }));
      input.dataset.key = `args.${name}`;
      const id = `ldp${++this.uid}`;
      input.id = id;
      this.form.append(el("div", { className: "ld-propfield" }, [el("label", { for: id, text: label }), input.wrapper]));
      input.addEventListener("change", () => {
        const args = {};
        for (const k of Object.keys(node.args)) if (catalog.upper(k) !== catalog.upper(name)) args[k] = node.args[k];
        if (input.value.trim() !== "" || keepEmpty) args[key !== undefined ? key : name] = input.value.trim();
        // Keep the formal order of the inputs.
        const ordered = {};
        for (const k of Object.keys(node.args).concat([name])) {
          const match = Object.keys(args).find(a => catalog.upper(a) === catalog.upper(k));
          if (match !== undefined && !(match in ordered)) ordered[match] = args[match];
        }
        this.update(node, `wire ${name}`, { args: ordered });
      });
    }

    without(map, pin) {
      if (!map) return undefined;
      const copy = {};
      for (const k of Object.keys(map)) if (catalog.upper(k) !== catalog.upper(pin)) copy[k] = map[k];
      return Object.keys(copy).length ? copy : undefined;
    }

    pinField(node, group, pin, label, filter, declare) {
      const current = node[group] ? node[group][Object.keys(node[group]).find(k => catalog.upper(k) === catalog.upper(pin))] : "";
      const input = this.varInput(current || "", filter, current ? declare : null, group === "pins");
      input.placeholder = "not wired";
      input.dataset.key = `${group}.${pin}`;
      const id = `ldp${++this.uid}`;
      input.id = id;
      this.form.append(el("div", { className: "ld-propfield" }, [el("label", { for: id, text: label }), input.wrapper]));
      input.addEventListener("change", () => {
        const map = Object.assign({}, this.without(node[group], pin));
        if (input.value.trim() !== "") map[pin] = input.value.trim();
        this.update(node, `wire ${pin}`, { [group]: Object.keys(map).length ? map : undefined });
      });
    }
  }

  // Suggestion filter for a pin of `type`: an array pin takes whole arrays of exactly
  // that type (FORMAT-v2 §4.1), any other pin elementary variables.
  function fitsType(type) {
    const array = catalog.parseArrayType(type);
    if (array && !array.error) return v => { const a = catalog.parseArrayType(v.type); return Boolean(a && !a.error && a.text === array.text); };
    return v => catalog.isElementaryType(v.type);
  }

  LD.PropertyPanel = PropertyPanel;
  LD.splitArgs = splitArgs;
})(typeof self !== "undefined" ? self : this);
