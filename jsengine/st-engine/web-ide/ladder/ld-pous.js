// POU panel: the file's own FUNCTION_BLOCKs and FUNCTIONs, written in ST
// (FORMAT-v2.md §2). Every FUNCTION_BLOCK appears in the palette (power on its
// first BOOL input, else on EN); a FUNCTION can be used in call and func boxes.
// Edits commit when a field is left (or Ctrl+Enter in the source) and are undoable.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog } = LD;

  const TEMPLATES = {
    FUNCTION_BLOCK: name => [
      `FUNCTION_BLOCK ${name}`,
      "VAR_INPUT",
      "  Run : BOOL;",
      "END_VAR",
      "VAR_OUTPUT",
      "  Done : BOOL;",
      "END_VAR",
      "Done := Run;",
      "END_FUNCTION_BLOCK"
    ].join("\n"),
    FUNCTION: name => [
      `FUNCTION ${name} : INT`,
      "VAR_INPUT",
      "  X : INT;",
      "END_VAR",
      `${name} := X;`,
      "END_FUNCTION"
    ].join("\n")
  };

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

  class PouPanel {
    // ctx: { project, problems, change(label, fn), log(text, level) }
    constructor(container, ctx) {
      this.container = container;
      this.ctx = ctx;
    }

    render() {
      const active = document.activeElement;
      const keep = active && this.container.contains(active) ? active.dataset.key : null;
      const project = this.ctx.project;
      const pous = project.pous || [];
      this.container.textContent = "";

      const add = kind => {
        const b = el("button", { type: "button", className: "small", text: kind === "FUNCTION" ? "+ Function" : "+ Function block" });
        b.addEventListener("click", () => this.add(kind));
        return b;
      };
      this.container.append(el("div", { className: "ld-poubar" }, [add("FUNCTION_BLOCK"), add("FUNCTION")]),
        el("p", { className: "ld-help", text:
          "Function blocks and functions of this file, written in ST. Every function block appears in the palette (it takes rung power on its first BOOL input, or else on EN); a function can be used in Function boxes. A POU may use the ones listed above it." }));
      if (pous.length === 0) this.container.append(el("p", { className: "ld-help", text: "No POUs yet." }));

      pous.forEach((pou, i) => this.container.append(this.card(pou, i, pous.length)));

      if (keep) {
        const again = this.container.querySelector(`[data-key="${keep}"]`);
        if (again) again.focus();
      }
    }

    card(pou, i, count) {
      const problems = this.ctx.problems.filter(p => p.path === `pous[${i}]` || p.path.startsWith(`pous[${i}].`));
      const info = catalog.pouInterface(pou);
      const pins = info.error ? "does not parse yet" :
        `in: ${Object.keys(info.inputs).map(k => `${k}:${info.inputs[k]}`).join(", ") || "—"} · out: ${
          pou.kind === "FUNCTION" ? info.returnType || "?" : Object.keys(info.outputs).map(k => `${k}:${info.outputs[k]}`).join(", ") || "—"}`;

      const name = el("input", { value: pou.name, spellcheck: "false", "aria-label": "POU name" });
      name.dataset.key = `${i}.name`;
      name.addEventListener("change", () => this.rename(pou, name.value.trim()));

      const source = catalog.isLadderPou(pou) ? this.ladderBody(pou) : this.sourceField(pou, i, problems);

      const button = (text, title, fn, disabled) => {
        const b = el("button", { type: "button", className: "small", text, title, disabled });
        b.addEventListener("click", fn);
        return b;
      };
      const head = el("div", { className: "ld-pouhead" }, [
        el("span", { className: "ld-poukind", text: pou.kind === "FUNCTION" ? "FUNCTION" : "FB" }), name,
        button("↑", "Move up (a POU may only use POUs above it)", () => this.move(i, -1), i === 0),
        button("↓", "Move down", () => this.move(i, 1), i === count - 1),
        button("✕", `Delete ${pou.name}`, () => this.ctx.change(`delete ${pou.name}`, p => { p.pous.splice(i, 1); }))
      ]);
      const card = el("section", { className: "ld-pou", "data-index": String(i) }, [head,
        el("div", { className: "ld-help", text: pins }), source]);
      if (problems.length) card.append(el("ul", { className: "ld-propproblems" }, problems.map(p => el("li", { text: `${p.path}: ${p.message}` }))));
      if (problems.some(p => p.path === `pous[${i}].name`)) name.classList.add("bad");
      return card;
    }

    // A FUNCTION whose body is drawn in ladder (FORMAT-v2 §2). It is edited in the
    // FUNCTIONS sub-tab (planD-LD-Functions.md, phase D3); here it is listed only.
    ladderBody(pou) {
      const rungs = Array.isArray(pou.rungs) ? pou.rungs.length : 0;
      return el("p", { className: "ld-help", text: `Body drawn in ladder (${rungs} rung${rungs === 1 ? "" : "s"}).` });
    }

    sourceField(pou, i, problems) {
      const source = el("textarea", { rows: String(Math.min(18, pou.source.split("\n").length + 1)), spellcheck: "false",
        "aria-label": `${pou.name} source` });
      source.value = pou.source;
      source.dataset.key = `${i}.source`;
      source.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.stopPropagation();                 // not the IDE's Ctrl+Enter (compile)
          source.dispatchEvent(new Event("change"));
        }
      });
      source.addEventListener("change", () => this.ctx.change(`edit ${pou.name}`, p => { p.pous[i].source = source.value; }));
      if (problems.some(p => p.path === `pous[${i}].source`)) source.classList.add("bad");
      return source;
    }

    add(kind) {
      const project = this.ctx.project;
      let n = 1;
      const base = kind === "FUNCTION" ? "FN_Calc" : "FB_Custom";
      const taken = name => (project.pous || []).some(p => catalog.upper(p.name) === catalog.upper(name)) ||
        LD.model.findVariable(project, name);
      while (taken(`${base}${n}`)) n++;
      const name = `${base}${n}`;
      this.ctx.change(`add ${name}`, (p, m) => m.addPou(p, { name, kind, source: TEMPLATES[kind](name) }));
    }

    // Renames the entry and the name inside its source header.
    rename(pou, name) {
      if (!name || name === pou.name) return;
      const old = pou.name;
      this.ctx.change(`rename ${old}`, p => {
        const target = p.pous.find(x => x.id === pou.id);
        target.name = name;
        if (typeof target.source === "string") target.source = target.source.replace(new RegExp(`^(\\s*(?:FUNCTION_BLOCK|FUNCTION)\\s+)${old}\\b`, "i"), `$1${name}`);
        // Variables of that type, blocks placed from it and calls of it follow the
        // new name, in the program and in every LD function body.
        for (const scope of [p].concat((p.pous || []).filter(catalog.isLadderPou))) {
          for (const v of scope.variables) if (catalog.upper(v.type) === catalog.upper(old)) v.type = name;
          for (const rung of scope.rungs) {
            LD.model.eachNode(rung.logic, node => {
              if (catalog.upper(node.block || "") === catalog.upper(old)) node.block = name;
              if (catalog.upper(node.call || "") === catalog.upper(old)) node.call = name;
            });
            for (const out of rung.outputs) if (catalog.upper(out.func || "") === catalog.upper(old)) out.func = name;
          }
        }
      });
    }

    move(i, step) {
      this.ctx.change("move POU", p => {
        const [pou] = p.pous.splice(i, 1);
        p.pous.splice(i + step, 0, pou);
      });
    }

    focus(path) {
      const m = /^pous\[(\d+)\](?:\.(\w+))?/.exec(path || "");
      if (!m) return;
      const field = this.container.querySelector(`[data-key="${m[1]}.${m[2] === "name" ? "name" : "source"}"]`);
      if (field) field.focus();
    }
  }

  LD.PouPanel = PouPanel;
})(typeof self !== "undefined" ? self : this);
