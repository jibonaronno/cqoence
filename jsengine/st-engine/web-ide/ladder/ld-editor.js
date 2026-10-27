// Ladder canvas: toolbar, the SVG diagram (ld-layout + ld-render), selection,
// mouse and keyboard editing. All changes go through ctx.change() so they are
// validated, saved and undoable; the operations themselves are in ld-edit.js.
//
// Keys (canvas focused): arrows move the selection (Left/Right within a rung,
// Up/Down between rungs), Alt+Up/Down move the rung, Delete removes, Escape
// selects the enclosing group then the rung, Enter edits in the property panel,
// Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo and redo, Insert adds a rung.
"use strict";

(function (root) {
  const LD = root.LD;
  const { edit } = LD;

  const MODES = [["after", "After", "Insert in series, right of the selection"],
    ["before", "Before", "Insert in series, left of the selection"],
    ["branch", "Branch", "Insert in parallel, below the selection"]];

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

  class LadderEditor {
    // ctx: { project (the scope: program or LD FUNCTION body), problems, selection, select(sel),
    //        change(label, fn), undo(), redo(), history, focusProps(), header(bar)?, log(text, level) }
    constructor(container, ctx) {
      this.container = container;
      this.ctx = ctx;
      this.mode = "after";
      this.layout = null;
      this.build();
    }

    build() {
      this.container.textContent = "";
      this.bar = el("div", { className: "ld-canvasbar", role: "toolbar", "aria-label": "Ladder editing" });
      this.scroller = el("div", { className: "ld-scroll", tabindex: "0", "aria-label": "Ladder diagram. Arrow keys move the selection." });
      this.container.append(this.bar, this.scroller);

      this.scroller.addEventListener("click", event => this.onClick(event));
      this.scroller.addEventListener("dblclick", event => {
        if (this.hit(event)) this.ctx.focusProps();
      });
      this.scroller.addEventListener("keydown", event => this.onKey(event));
    }

    // ------------------------------------------------------------ drawing

    render() {
      this.renderBar();
      const project = this.ctx.project;
      const scroll = { left: this.scroller.scrollLeft, top: this.scroller.scrollTop };
      this.scroller.textContent = "";
      if (project.rungs.length === 0) {
        this.scroller.append(el("div", { className: "ld-emptyhint" }, [
          el("p", { text: "No rungs yet." }),
          el("p", { text: "Click a contact in the palette to start a rung, or use + Rung." })
        ]));
        this.layout = null;
        return;
      }
      this.layout = LD.layout.layoutProject(project, { live: Boolean(this.ctx.live) });
      const sel = this.ctx.selection;
      const at = sel ? edit.where(project, sel.id) : null;
      this.scroller.append(LD.render(this.layout, {
        selection: at && at.kind !== "rung" ? sel : null,
        selectedRung: at && at.kind === "rung" ? at.id : null,
        problems: this.ctx.problemsById
      }));
      this.scroller.scrollLeft = scroll.left;
      this.scroller.scrollTop = scroll.top;
    }

    renderBar() {
      const ctx = this.ctx;
      const bar = this.bar;
      bar.textContent = "";
      const button = (label, title, fn, disabled, cls) => {
        const b = el("button", { type: "button", className: `small ${cls || ""}`, title, text: label, disabled });
        b.addEventListener("click", fn);
        bar.append(b);
        return b;
      };

      // An LD FUNCTION draws its own header (name, result type); see ld-tab.js.
      if (!(ctx.header && ctx.header(bar))) {
        const program = el("label", { className: "ld-progname" }, ["PROGRAM"]);
        const input = el("input", { value: ctx.project.program, spellcheck: "false", "aria-label": "Program name" });
        const bad = ctx.problems.find(p => p.path === "program");
        if (bad) { input.classList.add("bad"); input.title = bad.message; }
        input.addEventListener("change", () => ctx.change("rename program", p => { p.program = input.value.trim(); }));
        program.append(input);
        bar.append(program, el("span", { className: "sep" }));
      }

      button("+ Rung", "Add a rung after the selected one (Insert)", () => this.addRung());
      button("Delete", "Delete the selection (Delete)", () => this.remove(), !ctx.selection);
      button("↑", "Move the rung up (Alt+↑)", () => this.moveRung(-1), !ctx.selection);
      button("↓", "Move the rung down (Alt+↓)", () => this.moveRung(1), !ctx.selection);
      button("Parent", "Select the enclosing series/parallel group, then the rung (Esc)", () => this.selectParent(), !ctx.selection);
      bar.append(el("span", { className: "sep" }));
      button("Undo", ctx.history.canUndo ? `Undo ${ctx.history.undoLabel} (Ctrl+Z)` : "Nothing to undo", () => ctx.undo(), !ctx.history.canUndo);
      button("Redo", ctx.history.canRedo ? `Redo ${ctx.history.redoLabel} (Ctrl+Y)` : "Nothing to redo", () => ctx.redo(), !ctx.history.canRedo);
      bar.append(el("span", { className: "sep" }));

      const group = el("div", { className: "ld-modes", role: "radiogroup", "aria-label": "Insert position" }, [el("span", { text: "Insert" })]);
      for (const [id, label, title] of MODES) {
        const b = el("button", { type: "button", role: "radio", className: "small", title, text: label,
          "aria-checked": String(this.mode === id) });
        b.addEventListener("click", () => { this.mode = id; this.renderBar(); });
        group.append(b);
      }
      bar.append(group);
      bar.append(el("span", { className: "ld-help", text: "Compile / Run here runs this diagram's ST (it asks first if the ST Editor holds other ST)." }));
    }

    // ----------------------------------------------------------- selection

    hit(event) {
      const g = event.target.closest("[data-id]");
      if (g) {
        const id = g.dataset.id;
        // The "+ output" placeholder stands for its rung.
        return id.endsWith(":add-output") ? { id: g.dataset.rung } : { id };
      }
      const bg = event.target.closest("[data-rung]");
      return bg ? { id: bg.dataset.rung } : null;
    }

    onClick(event) {
      this.scroller.focus({ preventScroll: true });
      this.ctx.select(this.hit(event));
    }

    // Leaf ids of the selected element's rung in drawing order, and the rung list.
    neighbours(step) {
      const project = this.ctx.project;
      const sel = this.ctx.selection;
      if (!this.layout || project.rungs.length === 0) return null;
      const at = sel ? edit.where(project, sel.id) : null;
      if (!at) return { id: project.rungs[0].id };
      const order = LD.layout.order(this.layout, at.rung.id);
      if (at.kind === "rung") return step > 0 && order.length ? { id: order[0] } : null;
      let i = order.indexOf(at.id);
      if (i === -1) i = 0;                       // a group: start from its first leaf
      const next = order[i + step];
      return next ? { id: next } : null;
    }

    rungStep(step) {
      const project = this.ctx.project;
      const sel = this.ctx.selection;
      const at = sel ? edit.where(project, sel.id) : null;
      const i = at ? project.rungs.indexOf(at.rung) : -1;
      const next = project.rungs[Math.max(0, Math.min(project.rungs.length - 1, i + step))];
      return next ? { id: next.id } : null;
    }

    onKey(event) {
      const ctx = this.ctx;
      const ctrl = event.ctrlKey || event.metaKey;
      let handled = true;
      if (ctrl && event.key.toLowerCase() === "z") (event.shiftKey ? ctx.redo() : ctx.undo());
      else if (ctrl && event.key.toLowerCase() === "y") ctx.redo();
      else if (event.altKey && event.key === "ArrowUp") this.moveRung(-1);
      else if (event.altKey && event.key === "ArrowDown") this.moveRung(1);
      else if (event.key === "ArrowRight") { const n = this.neighbours(1); if (n) ctx.select(n); }
      else if (event.key === "ArrowLeft") { const n = this.neighbours(-1); if (n) ctx.select(n); }
      else if (event.key === "ArrowUp") ctx.select(this.rungStep(-1));
      else if (event.key === "ArrowDown") ctx.select(this.rungStep(1));
      else if (event.key === "Delete" || event.key === "Backspace") this.remove();
      else if (event.key === "Escape") this.selectParent();
      else if (event.key === "Enter") ctx.focusProps();
      else if (event.key === "Insert") this.addRung();
      else handled = false;
      if (handled) event.preventDefault();
    }

    // Keeps the selected element in view after a re-render.
    reveal() {
      const sel = this.ctx.selection;
      if (!sel || !this.layout) return;
      const item = this.layout.items.find(i => i.id === sel.id) || this.layout.rungs.find(r => r.id === sel.id);
      if (!item) return;
      const s = this.scroller;
      const x = item.x || 0;
      const w = item.w || 0;
      if (item.y < s.scrollTop) s.scrollTop = item.y - 8;
      else if (item.y + item.h > s.scrollTop + s.clientHeight) s.scrollTop = item.y + item.h - s.clientHeight + 8;
      if (x < s.scrollLeft) s.scrollLeft = x - 8;
      else if (x + w > s.scrollLeft + s.clientWidth) s.scrollLeft = x + w - s.clientWidth + 8;
    }

    // -------------------------------------------------------------- editing

    // spec from the palette, see ld-edit.create().
    insert(spec) {
      let next = null;
      this.ctx.change(`insert ${spec.block || spec.call || spec.mode || spec.kind}`, project => {
        const made = edit.create(project, spec);
        next = edit.insert(project, this.ctx.selection, made.node, made.side, this.mode);
      }, () => next);
    }

    addRung() {
      let next = null;
      this.ctx.change("add rung", (project, model) => {
        const sel = this.ctx.selection;
        const at = sel ? edit.where(project, sel.id) : null;
        const index = at ? project.rungs.indexOf(at.rung) + 1 : project.rungs.length;
        next = { id: model.addRung(project, { index }).id };
      }, () => next);
    }

    remove() {
      if (!this.ctx.selection) return;
      let next = null;
      this.ctx.change("delete", project => { next = edit.remove(project, this.ctx.selection); }, () => next);
    }

    moveRung(step) {
      if (!this.ctx.selection) return;
      this.ctx.change(step < 0 ? "move rung up" : "move rung down", project => {
        edit.moveRung(project, this.ctx.selection, step);
      });
    }

    selectParent() {
      const next = edit.parent(this.ctx.project, this.ctx.selection);
      this.ctx.select(next && next.id === (this.ctx.selection || {}).id ? null : next);
    }
  }

  LD.LadderEditor = LadderEditor;
})(typeof self !== "undefined" ? self : this);
