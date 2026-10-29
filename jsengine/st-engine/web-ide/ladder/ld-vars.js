// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Variables panel of the Ladder tab: one table for VAR_GLOBAL variables and one
// for the program's VAR_INPUT / VAR_OUTPUT / VAR variables. In an LD FUNCTION
// (ctx.scope) one table of its VAR_INPUT / VAR_OUTPUT / VAR, with no addresses
// and elementary or ARRAY types only (FORMAT-v2 §2.1). Every edit goes
// through LD.model; ld-tab.js then re-validates and calls render() again,
// and the errors whose path starts with variables[i] are shown on row i.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog, model, ioprofile } = LD;

  const FIELDS = ["name", "type", "section", "address", "init", "comment"];
  const ARRAY_CHOICE = "\u0000array";        // "Array…" in the type list

  // "elem" | "array" | "block": what a type allows (address only for elem, init not for block).
  function typeKind(type) {
    if (catalog.isElementaryType(type)) return "elem";
    return catalog.parseArrayType(type) ? "array" : "block";
  }
  const PROGRAM_SECTIONS = ["VAR_INPUT", "VAR_OUTPUT", "VAR"];

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "className") node.className = attrs[key];
      else if (attrs[key] !== undefined && attrs[key] !== false) node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
    }
    for (const child of children || []) node.append(child);
    return node;
  }

  class VariablesPanel {
    // ctx: { project, profile, problems, change(label, fn), log(text, level) } from ld-tab.js
    constructor(container, ctx) {
      this.container = container;
      this.ctx = ctx;
      this.uid = 0;
    }

    render() {
      // Keep the focused cell across the re-render (Tab moves on while we redraw).
      const active = document.activeElement;
      const focusKey = active && this.container.contains(active) ? active.dataset.key : null;

      const project = this.ctx.project;
      const rows = project.variables.map((v, index) => ({ v, index }));
      const globals = rows.filter(r => r.v.section === "VAR_GLOBAL");
      const locals = rows.filter(r => r.v.section !== "VAR_GLOBAL");

      this.container.textContent = "";
      const scope = this.ctx.scope || { kind: "program" };
      this.inFunction = scope.kind === "function";
      if (scope.kind === "st-function") {
        this.container.append(el("p", { className: "ld-help", text:
          `${scope.name} is written in ST: its variables are declared in its source (VAR_INPUT … END_VAR). ` +
          "The PROGRAM tab shows the program's variables." }));
      } else if (this.inFunction) {
        this.container.append(
          this.table(`Variables of FUNCTION ${scope.name}`, "VAR_INPUT, VAR_OUTPUT and VAR (locals) of the function", rows, false),
          el("p", { className: "ld-help", text: `Also in the body: ${scope.name}${scope.returnType ? ` : ${scope.returnType} (the result)` : " (no result)"} ` +
            "and ENO : BOOL (TRUE at the start of every call; a coil can set it). Program variables are not visible here." }));
      } else {
        this.container.append(
          this.table("Global variables", "VAR_GLOBAL is visible to every POU (VAR_EXTERNAL)", globals, true),
          this.table(`Program variables (${project.program})`, "VAR_INPUT, VAR_OUTPUT and VAR of the program", locals, false)
        );
      }

      if (focusKey) {
        const target = this.container.querySelector(`[data-key="${focusKey}"]`);
        if (target) target.focus();
      }
    }

    table(title, hint, rows, global) {
      const columns = ["Name", "Type", "Section", "Address", "Init", "Comment", ""].filter(c => !(this.inFunction && c === "Address"));
      const head = el("tr", {}, columns.map(t => el("th", { text: t })));
      const body = el("tbody");
      for (const row of rows) body.append(this.row(row.v, row.index));
      if (rows.length === 0) body.append(el("tr", { className: "ld-empty" }, [el("td", { colspan: columns.length, text: "No variables yet." })]));

      const add = el("button", { className: "small", type: "button", text: global ? "+ Global variable" : "+ Variable" });
      add.addEventListener("click", () => this.add(global));

      return el("section", { className: "ld-vartable" }, [
        el("h3", { title: hint }, [el("span", { text: title }), add]),
        el("div", { className: "ld-tablewrap" }, [el("table", {}, [el("thead", {}, [head]), body])])
      ]);
    }

    row(v, index) {
      const problems = this.problemsFor(index);
      const kind = typeKind(v.type);
      const isBlock = kind === "block";
      const tr = el("tr", { "data-index": index });

      const cell = (field, control) => {
        control.dataset.key = `${index}.${field}`;
        control.setAttribute("aria-label", `${v.name} ${field}`);
        const message = problems[field];
        if (message) {
          control.classList.add("bad");
          control.title = message;
        }
        const td = el("td", { className: `f-${field}` }, [control]);
        tr.append(td);
        return control;
      };

      const name = cell("name", el("input", { value: v.name, spellcheck: "false" }));
      name.addEventListener("change", () => this.rename(v.name, name.value.trim()));

      // An ARRAY type is edited as text; "Array…" in the list turns the cell into that text.
      const editArray = text => {
        const input = this.arrayInput(text, () => this.update(v.name, { type: input.value.trim() }, kind));
        return input;
      };
      const type = cell("type", kind === "array" ? editArray(v.type) : this.typeSelect(v.type));
      if (kind !== "array") {
        type.addEventListener("change", () => {
          if (type.value !== ARRAY_CHOICE) return this.update(v.name, { type: type.value }, kind);
          const elem = kind === "elem" ? catalog.canonicalType(v.type) : "INT";
          const input = editArray(`ARRAY[0..9] OF ${elem}`);
          input.dataset.key = type.dataset.key;
          input.setAttribute("aria-label", type.getAttribute("aria-label"));
          type.replaceWith(input);
          input.focus();
          input.setSelectionRange(6, 10);                  // the bounds "0..9"
        });
      }

      const section = cell("section", this.sectionSelect(v.section));
      section.addEventListener("change", () => this.update(v.name, { section: section.value }));

      if (!this.inFunction) {
        const address = cell("address", el("input", {
          value: v.address || "", placeholder: kind === "elem" ? "%IX0.0" : "", disabled: kind !== "elem", spellcheck: "false",
          list: this.addressList(tr, v, index)
        }));
        address.addEventListener("change", () => this.update(v.name, { address: address.value.trim() }));
        this.addressHint(address, v, problems.address);
      }

      const init = cell("init", el("input", { value: v.init || "", disabled: isBlock, spellcheck: "false",
        placeholder: isBlock ? "" : kind === "array" ? "[1, 2, 3]" : "default" }));
      init.addEventListener("change", () => this.update(v.name, { init: init.value.trim() }));

      const comment = cell("comment", el("input", { value: v.comment || "" }));
      comment.addEventListener("change", () => this.update(v.name, { comment: comment.value }));

      const remove = el("button", { className: "small ld-del", type: "button", title: `Delete ${v.name}`, text: "✕" });
      remove.dataset.key = `${index}.delete`;
      remove.addEventListener("click", () => this.ctx.change(`delete ${v.name}`, (p, m) => m.removeVariable(p, v.name)));
      tr.append(el("td", {}, [remove]));

      if (problems.row) {
        name.classList.add("bad");
        name.title = problems.row;
      }
      return tr;
    }

    // Text field for an ARRAY type (FORMAT-v2 §3); Enter or leaving the field applies it,
    // Escape gives up. Typing an elementary or block type name turns the row back.
    arrayInput(text, apply) {
      const input = el("input", { value: text, spellcheck: "false", className: "ld-arraytype",
        title: "ARRAY[lo..hi {, lo..hi}] OF <elementary type>, e.g. ARRAY[0..127] OF INT. Or type INT, BOOL, … to change back." });
      let done = false;
      input.addEventListener("keydown", e => {
        if (e.key === "Escape") { done = true; this.render(); }
      });
      input.addEventListener("change", () => {
        if (done || input.value.trim() === "" || input.value.trim() === text) return;
        done = true;
        apply();
      });
      return input;
    }

    // { name, type, section, address, init, comment, row } -> first message for that field.
    problemsFor(index) {
      const out = {};
      const prefix = `variables[${index}]`;
      for (const p of this.ctx.problems) {
        if (!p.path || (p.path !== prefix && !p.path.startsWith(`${prefix}.`))) continue;
        const field = p.path === prefix ? "row" : p.path.slice(prefix.length + 1);
        const key = FIELDS.includes(field) ? field : "row";
        if (!out[key]) out[key] = p.message;
      }
      return out;
    }

    typeSelect(current) {
      const select = el("select");
      const groups = [["Elementary", catalog.elementaryTypes()]];
      if (!this.inFunction) {
        groups.push(["Standard blocks", Object.keys(STEngine.stdlib.FB_DEFS).filter(n => !catalog.PALETTE_HIDDEN.includes(n))],
          ["Function blocks in this file", (this.ctx.project.pous || []).filter(p => p.kind === "FUNCTION_BLOCK").map(p => p.name)]);
      }
      let found = false;
      for (const [label, names] of groups) {
        if (names.length === 0) continue;
        const group = el("optgroup", { label });
        for (const n of names) {
          const selected = catalog.upper(n) === catalog.upper(catalog.canonicalType(current));
          if (selected) found = true;
          group.append(el("option", { value: n, text: n, selected }));
        }
        select.append(group);
      }
      select.append(el("optgroup", { label: "Array" }, [el("option", { value: ARRAY_CHOICE, text: "Array…" })]));
      if (!found) select.prepend(el("option", { value: current, text: `${current} (unknown)`, selected: true }));
      return select;
    }

    sectionSelect(current) {
      const select = el("select");
      const labels = { VAR_INPUT: "INPUT", VAR_OUTPUT: "OUTPUT", VAR: "VAR", VAR_GLOBAL: "GLOBAL" };
      for (const s of this.inFunction ? PROGRAM_SECTIONS : PROGRAM_SECTIONS.concat(["VAR_GLOBAL"])) {
        select.append(el("option", { value: s, text: labels[s], title: s, selected: s === current }));
      }
      return select;
    }

    // A <datalist> of free profile channels that fit the type (plus the current address).
    addressList(tr, v, index) {
      const profile = this.ctx.profile;
      if (!profile || !catalog.isElementaryType(v.type)) return undefined;
      const used = new Set();
      for (const other of this.ctx.project.variables) {
        if (other === v || !other.address) continue;
        const ch = ioprofile.findChannel(profile, other.address);
        if (ch) used.add(ch.name);
      }
      const id = `ldAddr${index}_${++this.uid}`;
      const list = el("datalist", { id });
      for (const ch of ioprofile.fitting(profile, catalog.canonicalType(v.type))) {
        if (used.has(ch.name)) continue;
        const pin = ioprofile.pinLabel(ch) ? ` · ${ioprofile.pinLabel(ch)}` : "";
        list.append(el("option", { value: ch.address, label: `${ch.name}${pin}` }));
      }
      tr.append(list);
      return id;
    }

    // An address the profile has no channel for is fine in the file; say so softly.
    addressHint(input, v, error) {
      const profile = this.ctx.profile;
      if (error || !v.address || !profile) return;
      const ch = ioprofile.findChannel(profile, v.address);
      if (ch) {
        input.title = `${ch.name}${ioprofile.pinLabel(ch) ? ` on ${ioprofile.pinLabel(ch)}` : ""} (${profile.title})`;
      } else {
        input.classList.add("hint");
        input.title = `No ${profile.title} channel at ${v.address}; it still works as memory in the image.`;
      }
    }

    add(global) {
      this.ctx.change("add variable", (p, m) => {
        let n = p.variables.length + 1;
        while (m.findVariable(p, `Var${n}`)) n++;
        const v = m.addVariable(p, { name: `Var${n}`, type: "BOOL", section: global ? "VAR_GLOBAL" : "VAR" });
        this.focusAfter = `${p.variables.indexOf(v)}.name`;
      });
      setTimeout(() => this.focus(this.focusAfter), 0);      // after ld-tab.js redraws
    }

    focus(key) {
      const target = key && this.container.querySelector(`[data-key="${key}"]`);
      if (target) {
        target.focus();
        if (target.select) target.select();
      }
    }

    rename(oldName, newName) {
      if (newName === oldName) return;
      this.ctx.change(`rename ${oldName}`, (p, m) => {
        const mentions = m.renameVariable(p, oldName, newName);
        if (mentions.length) {
          this.ctx.log(`Renamed ${oldName} to ${newName}. These boxes still use the old name in their text: ${mentions.join(", ")}`, "warn");
        }
      });
    }

    // A type change of another kind (elementary / array / block, from `fromKind`) drops
    // the init, which no longer fits; only an elementary type keeps an address.
    update(name, changes, fromKind) {
      if (catalog.has(changes, "type")) {
        const kind = typeKind(changes.type);
        if (kind !== fromKind) changes.init = undefined;
        if (kind !== "elem") changes.address = undefined;
      }
      this.ctx.change(`edit ${name}`, (p, m) => m.updateVariable(p, name, changes));
    }
  }

  LD.VariablesPanel = VariablesPanel;
})(typeof self !== "undefined" ? self : this);
