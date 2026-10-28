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

  // The POU's Description (its `comment`, FORMAT-v2 §2): shown when one of its
  // boxes is selected (ld-help.js). Empty removes it.
  function descriptionField(pou, index, change) {
    const input = el("input", { value: pou.comment || "", spellcheck: "true", placeholder: "what it does (shown when its box is selected)" });
    input.setAttribute("aria-label", `${pou.name} description`);
    input.dataset.key = `${index}.comment`;
    input.addEventListener("change", () => change(`describe ${pou.name}`, p => {
      if (input.value.trim()) p.pous[index].comment = input.value.trim();
      else delete p.pous[index].comment;
    }));
    return el("label", { className: "ld-poudesc" }, ["Description", input]);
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

      const add = el("button", { type: "button", className: "small", text: "+ Function block" });
      add.addEventListener("click", () => this.add("FUNCTION_BLOCK"));
      this.container.append(el("div", { className: "ld-poubar" }, [add]),
        el("p", { className: "ld-help", text:
          "Function blocks of this file, written in ST. Every function block appears in the palette (it takes rung power on its first BOOL input, or else on EN). Functions (ST or ladder) are in the FUNCTIONS tab above the diagram. A POU may use the ones listed above it in the file." }));
      const blocks = pous.map((pou, i) => ({ pou, i })).filter(x => x.pou.kind === "FUNCTION_BLOCK");
      if (blocks.length === 0) this.container.append(el("p", { className: "ld-help", text: "No function blocks yet." }));

      blocks.forEach(x => this.container.append(this.card(x.pou, x.i, pous.length)));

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
        button("✕", `Delete ${pou.name}`, () => this.remove(pou))
      ]);
      const card = el("section", { className: "ld-pou", "data-index": String(i) }, [head,
        descriptionField(pou, i, (label, fn) => this.ctx.change(label, fn)),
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

    // Renames the entry, its source header and every use (ld-model.renamePou).
    rename(pou, name) {
      if (!name || name === pou.name) return;
      this.ctx.change(`rename ${pou.name}`, (p, m) => {
        const textUsers = m.renamePou(p, pou.id, name);
        if (textUsers.length) this.ctx.log(`Renamed ${pou.name} to ${name}. ST text in ${textUsers.join(", ")} still uses the old name.`, "warn");
      });
    }

    // Refused while the program or another POU still uses it.
    remove(pou) {
      const users = LD.model.pouUsers(this.ctx.project, pou.id);
      if (users.length) {
        this.ctx.log(`${pou.name} is still used by ${users.join(", ")}; remove those uses first.`, "warn");
        return;
      }
      this.ctx.change(`delete ${pou.name}`, (p, m) => m.removePou(p, pou.id));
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
  LD.descriptionField = descriptionField;
})(typeof self !== "undefined" ? self : this);
