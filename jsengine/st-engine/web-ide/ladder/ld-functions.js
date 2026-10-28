// PROGRAM / FUNCTIONS sub-tabs of the Ladder tab (planD-LD-Functions.md, D3).
//
// The strip above the diagram switches between the program and the file's
// FUNCTIONs. In FUNCTIONS it lists every FUNCTION in `pous` order with its
// language, adds LD or ST functions, and moves or deletes the selected one.
// An LD FUNCTION is edited in the normal canvas (ld-tab.js points the editor at
// its scope); an ST FUNCTION is edited here, in a source pane that replaces
// the canvas. FUNCTION_BLOCKs stay in the POUs side panel.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog } = LD;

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

  class FunctionsView {
    // ctx: { project (the whole file), view ("program" | "functions"), current (selected FUNCTION or null),
    //        problems (all), setView(v), selectFunction(id), change(label, fn) on the whole file, log(text, level) }
    constructor(bar, source, ctx) {
      this.bar = bar;
      this.source = source;
      this.ctx = ctx;
    }

    render() {
      const ctx = this.ctx;
      const project = ctx.project;
      const functions = (project.pous || []).map((pou, index) => ({ pou, index })).filter(x => x.pou.kind === "FUNCTION");
      const active = document.activeElement;
      const keep = active && this.source.contains(active) ? active.dataset.key : null;
      this.bar.textContent = "";

      const tab = (view, text, title) => {
        const b = el("button", { type: "button", role: "tab", text, title, "aria-selected": String(ctx.view === view) });
        b.addEventListener("click", () => ctx.setView(view));
        return b;
      };
      const bad = prefix => ctx.problems.some(p => prefix(p.path || ""));
      const programTab = tab("program", `PROGRAM ${project.program}`, "The main program");
      if (bad(path => !path.startsWith("pous["))) programTab.classList.add("bad");
      const fnTab = tab("functions", `FUNCTIONS (${functions.length})`, "FUNCTIONs of this file, drawn in ladder or written in ST");
      if (functions.some(x => bad(path => path === `pous[${x.index}]` || path.startsWith(`pous[${x.index}].`)))) fnTab.classList.add("bad");
      this.bar.append(el("div", { className: "ld-scopetabs", role: "tablist", "aria-label": "Ladder POUs" }, [programTab, fnTab]));

      this.source.hidden = true;
      if (ctx.view !== "functions") return;

      // The function list: one chip per FUNCTION, in file order.
      const current = ctx.current;
      const chips = el("div", { className: "ld-fnlist", role: "listbox", "aria-label": "Functions" });
      for (const { pou, index } of functions) {
        const lang = catalog.isLadderPou(pou) ? "LD" : "ST";
        const chip = el("button", { type: "button", role: "option", className: "ld-fnchip", "aria-selected": String(current === pou),
          title: `${pou.name} (${lang === "LD" ? "body drawn in ladder" : "body written in ST"})` },
        [el("span", { text: pou.name }), el("small", { text: lang })]);
        if (bad(path => path === `pous[${index}]` || path.startsWith(`pous[${index}].`))) chip.classList.add("bad");
        chip.addEventListener("click", () => ctx.selectFunction(pou.id));
        chips.append(chip);
      }
      const button = (text, title, fn, disabled) => {
        const b = el("button", { type: "button", className: "small", text, title, disabled });
        b.addEventListener("click", fn);
        return b;
      };
      const i = current ? project.pous.indexOf(current) : -1;
      const prevFn = functions.filter(x => x.index < i).pop();
      const nextFn = functions.find(x => x.index > i);
      chips.append(
        button("+ LD function", "A new FUNCTION whose body is drawn in ladder", () => this.add("LD")),
        button("+ ST function", "A new FUNCTION written in ST", () => this.add("ST")),
        el("span", { className: "sep" }),
        button("↑", "Move up: a function may only call the ones above it", () => this.move(current, prevFn), !prevFn),
        button("↓", "Move down", () => this.move(current, nextFn), !nextFn),
        button("✕", current ? `Delete ${current.name}` : "Delete", () => this.remove(current), !current));
      this.bar.append(chips);

      if (!current) {
        this.showSource([el("p", { className: "ld-help", text:
          "No functions yet. + LD function draws the body in ladder (like IEC 61131-3 Annex F WEIGH); + ST function writes it in ST. " +
          "A function can be used in the program, and in the functions below it, as a Function box." })]);
      } else if (!catalog.isLadderPou(current)) {
        this.showSource(this.stEditor(current, project.pous.indexOf(current)));
      }
      if (keep) {
        const again = this.source.querySelector(`[data-key="${keep}"]`);
        if (again) again.focus();
      }
    }

    showSource(children) {
      this.source.textContent = "";
      for (const c of children) this.source.append(c);
      this.source.hidden = false;
    }

    // ST FUNCTION: name, interface summary and the source text.
    stEditor(pou, index) {
      const problems = this.ctx.problems.filter(p => p.path === `pous[${index}]` || (p.path || "").startsWith(`pous[${index}].`));
      const info = catalog.pouInterface(pou);
      const pins = info.error ? "does not parse yet" :
        `in: ${Object.keys(info.inputs).map(k => `${k} : ${info.inputs[k]}`).join(", ") || "—"} · result: ${info.returnType || "none"}`;
      const name = el("input", { value: pou.name, spellcheck: "false", "aria-label": "Function name" });
      name.dataset.key = "name";
      name.addEventListener("change", () => this.rename(pou, name.value.trim()));
      if (problems.some(p => p.path === `pous[${index}].name`)) name.classList.add("bad");
      const text = el("textarea", { spellcheck: "false", "aria-label": `${pou.name} source`, rows: "16" });
      text.value = pou.source;
      text.dataset.key = "source";
      text.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.stopPropagation();                 // not the IDE's Ctrl+Enter (compile)
          text.dispatchEvent(new Event("change"));
        }
      });
      text.addEventListener("change", () => this.ctx.change(`edit ${pou.name}`, p => { p.pous[index].source = text.value; }));
      if (problems.some(p => p.path === `pous[${index}].source`)) text.classList.add("bad");
      const out = [
        el("div", { className: "ld-canvasbar" }, [el("label", { className: "ld-progname" }, ["FUNCTION", name]),
          el("span", { className: "ld-help", text: `ST · ${pins} · Ctrl+Enter applies` })]),
        LD.descriptionField(pou, index, (label, fn) => this.ctx.change(label, fn)),
        text
      ];
      if (problems.length) out.push(el("ul", { className: "ld-propproblems" }, problems.map(p => el("li", { text: `${p.path}: ${p.message}` }))));
      return out;
    }

    // ------------------------------------------------------------- actions

    freeName(base) {
      const project = this.ctx.project;
      const taken = name => (project.pous || []).some(p => catalog.upper(p.name) === catalog.upper(name)) ||
        LD.model.findVariable(project, name) || catalog.upper(name) === catalog.upper(project.program);
      let n = 1;
      while (taken(`${base}${n}`)) n++;
      return `${base}${n}`;
    }

    add(language) {
      const name = this.freeName(language === "LD" ? "FN_Ladder" : "FN_Calc");
      let made = null;
      this.ctx.change(`add ${name}`, (p, m) => { made = m.addFunction(p, name, language); });
      if (made) this.ctx.selectFunction(made.id);
    }

    rename(pou, name) {
      if (!name || name === pou.name) return;
      this.ctx.change(`rename ${pou.name}`, (p, m) => {
        const textUsers = m.renamePou(p, pou.id, name);
        if (textUsers.length) {
          const names = textUsers.map(id => p.pous.find(x => x.id === id).name);
          this.ctx.log(`Renamed ${pou.name} to ${name}. ST text in ${names.join(", ")} still uses the old name.`, "warn");
        }
      });
    }

    // Swaps with the neighbouring FUNCTION (FUNCTION_BLOCKs in between keep their place).
    move(pou, other) {
      if (!pou || !other) return;
      this.ctx.change(`move ${pou.name}`, p => {
        const i = p.pous.findIndex(x => x.id === pou.id);
        const j = p.pous.findIndex(x => x.id === other.pou.id);
        const a = p.pous[i];
        p.pous[i] = p.pous[j];
        p.pous[j] = a;
      });
    }

    remove(pou) {
      if (!pou) return;
      const users = LD.model.pouUsers(this.ctx.project, pou.id);
      if (users.length) {
        this.ctx.log(`${pou.name} is still used by ${users.join(", ")}; remove those uses first.`, "warn");
        return;
      }
      this.ctx.change(`delete ${pou.name}`, (p, m) => m.removePou(p, pou.id));
      this.ctx.selectFunction(null);
    }

    focus(path) {
      const field = /\.name$/.test(path || "") ? "name" : "source";
      const target = this.source.querySelector(`[data-key="${field}"]`);
      if (target) target.focus();
    }
  }

  LD.FunctionsView = FunctionsView;
})(typeof self !== "undefined" ? self : this);
