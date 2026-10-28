// The ladder writes its ST into the ST Editor (planB-Phase 5.md, step 5a):
// the dialogs, the ST Editor origin bar, the Ladder tab badge and Restore.
// ld-stsync.js decides; this file asks the user and moves the text.
//
//   ctx: { generated() -> ST text or null while the diagram has problems,
//          fileName() -> the ladder file's name, written() after the ST Editor got the ST }
"use strict";

(function (root) {
  const LD = root.LD;
  const S = LD.stsync;
  const KEY = "st-ide.source.origin";

  const $ = id => document.getElementById(id);

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "className") node.className = attrs[key];
      else if (attrs[key] !== undefined && attrs[key] !== false) node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
    }
    for (const child of children || []) if (child) node.append(child);
    return node;
  }

  function button(text, onClick, attrs) {
    const b = el("button", Object.assign({ type: "button", className: "small", text }, attrs || {}));
    b.addEventListener("click", onClick);
    return b;
  }

  function storage(value) {
    try {
      if (value === undefined) return localStorage.getItem(KEY);
      localStorage.setItem(KEY, value);
    } catch (_error) {
      return null;
    }
    return null;
  }

  class StLink {
    constructor(app, ctx) {
      this.app = app;
      this.ctx = ctx;
      this.asking = false;
      this.state = S.load(storage(), app.editor.value, app.defaultSource);
      this.save();
      app.on(message => { if (message.evt === "ide-source-edit") this.stEdited(message.text); });
      // Generated text from an older diagram is still only generated: bring it up to date.
      if (this.state.origin === "ladder") this.ladderChanged();
      else this.render();
    }

    get text() { return this.app.editor.value; }

    save() { storage(S.serialize(this.state)); }

    set(state) {
      this.state = state;
      this.save();
      this.render();
    }

    log(text, level) { this.app.console.log(text, level); }

    // ------------------------------------------------------ transitions

    // After every change of the ladder project (edit, undo, open, New).
    ladderChanged() {
      if (this.asking) return;
      const generated = this.ctx.generated();
      const r = S.onLadderChange(this.state, this.text, generated);
      this.state = r.state;
      if (r.action === "write") this.write(generated);
      else if (r.action === "ask") this.askReplace("edit");
      else this.set(this.state);
    }

    stEdited(text) {
      if (this.asking) return;
      const r = S.onStEdit(this.state, text, this.app.defaultSource);
      if (r.ask) this.askEdit();
      else this.set(r.state);
    }

    write(generated) {
      const first = this.state.origin !== "ladder";
      const state = S.replace(this.state, this.text, generated, this.ctx.fileName());
      this.app.setSource(generated, { caret: first ? 0 : undefined });
      this.set(state);
      if (this.ctx.written) this.ctx.written();
      if (first) this.log(`ST Editor: now holds the ST generated from the ladder diagram ${this.ctx.fileName()}.`, "ok");
    }

    // Compile / Run pressed in the Ladder tab (5.4). go() sends the ST Editor's
    // text; it is called once the ST Editor holds what the user chose to run.
    beforeRun(go) {
      const generated = this.ctx.generated();
      if (generated === null) {
        this.log("Ladder: the diagram has problems (see Problems), so it has no ST to run. Fix them first; the ST Editor tab still runs its own text.", "error");
        return;
      }
      const r = S.onLadderChange(this.state, this.text, generated);
      this.state = r.state;
      if (r.action === "write") this.write(generated);
      if (r.action === "ask" || r.action === "stale") {
        this.askReplace("run", go);
        return;
      }
      this.set(this.state);
      go();
    }

    // Replace ST / Keep my ST (5.3). why: "edit" after a ladder change, "button"
    // from a Replace ST now button, "run" from Compile / Run in the Ladder tab
    // (then go() follows Replace or Keep, and Cancel / Escape runs nothing).
    askReplace(why, go) {
      const generated = this.ctx.generated();
      if (generated === null) {
        this.log("The ladder diagram has problems, so there is no ST to write yet. Fix the problems first.", "warn");
        this.render();
        return;
      }
      const s = this.state;
      const run = why === "run";
      const what = s.origin === "ladder-edited" ? "edits to the ST generated from the ladder" : "your own ST program";
      const help = {
        edit: "Your ladder edit is kept either way. With Keep my ST, you are asked again only on Compile / Run from the Ladder tab or with Replace ST now.",
        run: "Keep my ST compiles and runs the ST Editor's text as it is: not this diagram, so its errors stay in the ST Editor and the diagram shows no live values.",
        button: null
      }[why];
      const buttons = [
        [run ? "Replace ST and run" : "Replace ST (lose my ST edits)", () => {
          this.write(this.ctx.generated());
          this.log("ST Editor: replaced with the ST generated from the ladder. Restore previous ST brings your text back.", "warn");
          if (go) go();
        }],
        [run ? "Keep my ST and run" : "Keep my ST", () => {
          this.keep();
          if (run) this.log("Running the ST Editor's own text: it is not this ladder diagram.", "warn");
          if (go) go();
        }, true]
      ];
      if (run) buttons.push(["Cancel", () => {}]);
      this.dialog("ld-stdialog", [
        el("h3", { text: "Replace the ST Editor's text?" }),
        el("p", { text: `The ST Editor holds ${what}. The ladder diagram cannot read ST back, so it cannot keep it.` }),
        el("p", { text: `Replace the ST Editor's text with the ST generated from ${this.ctx.fileName()}? Your ST edits will be lost (Restore previous ST can bring them back once).` }),
        help ? el("p", { className: "ld-help", text: help }) : null
      ], buttons, run ? null : () => this.keep());
    }

    keep() {
      this.set(S.keep(this.state));
      this.log("ST Editor: your ST is kept. It is not the ladder diagram's program.", "warn");
    }

    // The first edit of generated ST (5.2, question 2). The edit is already in
    // the text: Edit ST anyway keeps it, Cancel puts the generated ST back.
    askEdit() {
      const caret = this.app.editor.textarea.selectionStart;
      const name = this.state.ladderFile || this.ctx.fileName();
      this.dialog("ld-stdialog", [
        el("h3", { text: "Edit ST generated from the ladder?" }),
        el("p", { text: `This ST was generated from the ladder diagram ${name}. Edits here are not carried back to the ladder diagram: the conversion is one-way, ladder → ST.` }),
        el("p", { text: "If you edit the ladder later, you will be asked whether to replace these ST edits." })
      ], [
        ["Edit ST anyway", () => {
          this.set(S.confirmEdit(this.state));
          this.focusEditor(caret);
        }, true],
        ["Cancel", () => this.cancelEdit(caret)]
      ], () => this.cancelEdit(caret));
    }

    cancelEdit(caret) {
      this.app.setSource(this.state.generatedText, { keepBreakpoints: true, caret });
      this.set(this.state);
      this.focusEditor(caret);
    }

    restore() {
      if (this.state.origin === "ladder-edited" &&
          !root.confirm("Restore previous ST? Your edits to the generated ST will be lost.")) return;
      const r = S.restore(this.state);
      if (!r) return;
      this.set(r.state);
      this.app.setSource(r.text, { caret: 0 });
      this.log("ST Editor: previous ST restored. The ladder diagram will not replace it until you choose Replace ST now.", "ok");
    }

    focusEditor(caret) {
      const ta = this.app.editor.textarea;
      ta.focus();
      ta.selectionStart = ta.selectionEnd = Math.min(caret, ta.value.length);
    }

    // A modal dialog. buttons: [[text, onClick, isDefault]]; onDismiss for
    // Escape. It is gone before onClick runs, so onClick may open the next one.
    dialog(className, body, buttons, onDismiss) {
      this.asking = true;
      const row = el("div", { className: "ld-dialogbuttons" });
      const d = el("dialog", { className: `ld-dialog ${className}` }, body.concat([row]));
      let done = false;
      const finish = then => {
        if (done) return;
        done = true;
        if (d.open) d.close();
        d.remove();
        this.asking = false;
        if (then) then();
      };
      for (const [text, onClick, isDefault] of buttons) {
        row.append(button(text, () => finish(onClick), { autofocus: isDefault || undefined }));
      }
      d.addEventListener("close", () => finish(onDismiss));
      document.body.append(d);
      d.showModal();
      return d;
    }

    // ------------------------------------------------------------ badges

    render() {
      this.renderOriginBar();
      this.renderLadderBadge();
    }

    // Above the ST Editor: where its text comes from (5.2).
    renderOriginBar() {
      const bar = $("stOrigin");
      if (!bar) return;
      const s = this.state;
      const name = s.ladderFile || this.ctx.fileName();
      const parts = [];
      let cls = "";
      if (s.origin === "ladder") {
        parts.push(el("span", { className: "st-badge", text: "Generated from ladder" }),
          el("span", { text: `${name}. Edits here are not carried back to the diagram (one-way: ladder → ST).` }));
      } else if (s.origin === "ladder-edited") {
        cls = "edited";
        parts.push(el("span", { className: "st-badge", text: "Generated from ladder, edited" }),
          el("span", { text: `${name}. These edits are not in the ladder diagram.` }),
          button("Replace ST now", () => this.askReplace("button"), { title: "Replace this text with the ST generated from the ladder diagram" }));
      } else if (s.origin === "user" && s.kept) {
        cls = "edited";
        parts.push(el("span", { className: "st-badge", text: "Your own ST" }),
          el("span", { text: `Not the ST of the ladder diagram ${this.ctx.fileName()}.` }),
          button("Replace ST now", () => this.askReplace("button"), { title: "Replace this text with the ST generated from the ladder diagram" }));
      }
      if (s.previousText !== null) {
        parts.push(button("Restore previous ST", () => this.restore(), { title: "Bring back the ST that the ladder's ST replaced (once)" }));
      }
      bar.textContent = "";
      bar.className = `st-origin ${cls}`;
      bar.hidden = parts.length === 0;
      for (const p of parts) bar.append(p);
    }

    // In the Ladder tab: the ST Editor holds something else than this diagram's ST.
    renderLadderBadge() {
      const badge = $("ldStBadge");
      if (!badge) return;
      const stale = S.stale(this.state, this.text, this.ctx.generated());
      badge.textContent = "";
      badge.hidden = !stale;
      if (!stale) return;
      badge.append(el("span", { text: "ST Editor not from this diagram" }),
        button("Replace ST now", () => this.askReplace("button"), { title: "Replace the ST Editor's text with this diagram's ST" }));
    }
  }

  LD.StLink = StLink;
})(typeof self !== "undefined" ? self : this);
