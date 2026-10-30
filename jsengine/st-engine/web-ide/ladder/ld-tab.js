// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The Ladder tab: owns the ladder project, runs the Phase 1 checks after every
// edit, and connects the panels (palette, canvas placeholder, Variables, I/O,
// problems) to the IDE. It talks to the runtime only through ide.js hooks:
// app.on() for events, app.readImage() / app.writeImage() for the I/O image.
//
// The ST Editor gets the generated ST through ld-stlink.js (Phase 5, step 5a);
// the toolbar runs the ST Editor's text. Files (Phase 4): ld-io.js (open / save / autosave logic) and
// ld-files.js (file bar, dialogs, this computer / PLC). Rung editing (Phase 3) is ld-editor.js, the
// property panel ld-props.js, FUNCTION_BLOCK sources ld-pous.js, the PROGRAM /
// FUNCTIONS sub-tabs ld-functions.js, undo ld-history.js.
//
// Scope (plan D, D3): the canvas, property panel, Variables panel and palette
// edit one scope at a time, the PROGRAM or one LD FUNCTION body, through
// model.scopeView(). Problems keep their whole-file paths; scopedProblems()
// gives the current scope's with its "pous[i]." prefix removed.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog, model, check, ioprofile } = LD;

  const PROFILE_KEY = "st-ide.ladder.profile";
  const PANE_KEY = "st-ide.ladder.pane";
  const VIEW_KEY = "st-ide.ladder.view";            // "program" | "functions"
  const FUNCTION_KEY = "st-ide.ladder.function";    // id of the FUNCTION shown in FUNCTIONS
  const POLL_MS = 250;
  const COLLAPSE_KEY = "st-ide.ladder.collapsed";   // { props, bottom, side }: panels folded away

  const $ = id => document.getElementById(id);

  function storage(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (_error) {
      return null;                                   // private mode: just don't remember
    }
    return null;
  }

  class LadderTab {
    constructor(app) {
      this.app = app;
      this.profile = ioprofile.get(storage(PROFILE_KEY));
      this.autosave = LD.io.autosave({ get: key => storage(key), set: (key, value) => storage(key, value) });
      this.project = this.loadProject();
      this.file = this.loadFileState();
      this.problems = [];
      this.runProblems = [];           // errors of the running generated ST (5.5)
      this.run = null;                 // { map, generated, projectText } of the generated ST last sent to the PLC
      this.live = null;                // last ld-live.js result while the PLC runs this diagram (5.6)
      this.liveShown = false;          // the canvas is laid out with room for live values
      this.result = null;
      this.image = {};                 // area -> { start, words } from the last imgRead
      this.inputs = {};                // simulator input values set in the I/O view
      this.touchedInputs = new Set();
      this.ide = { state: app.state, connected: app.connected, loaded: app.loaded, target: app.target };
      this.visible = false;
      this.comUntil = 0;
      this.selection = null;           // { id } of a rung, logic node or output
      this.history = new LD.History(100);
      this.problemsById = new Map();
      this.view = storage(VIEW_KEY) === "functions" ? "functions" : "program";
      this.fnId = storage(FUNCTION_KEY) || null;

      this.vars = new LD.VariablesPanel($("ldVars"), this.panelContext());
      this.functions = new LD.FunctionsView($("ldScopeBar"), $("ldStSource"), this.functionsContext());
      this.files = new LD.FileManager($("ldFileBar"), this.filesContext());
      this.io = new LD.IOView($("ldIO"), this.ioContext());
      this.editor = new LD.LadderEditor($("ldCanvas"), this.editorContext());
      this.props = new LD.PropertyPanel($("ldProps"), this.editorContext());
      this.pous = new LD.PouPanel($("ldPous"), this.fileContext());

      this.collapsed = this.loadCollapsed();
      this.setupPanes();
      this.setupCollapse();
      this.revalidate();
      this.projectText = model.toJSON(this.project);
      this.stlink = new LD.StLink(app, {
        generated: () => this.generatedSt(),
        fileName: () => this.file.name,
        written: () => this.loadIfIdle()
      });
      // Compile / Run in the Ladder tab runs the diagram (5.4).
      app.compileGate = (cmd, go) => {
        this.loadAfterOpen = false;                  // Compile / Run loads anyway
        return this.visible ? this.stlink.beforeRun(go) : go();
      };
      this.setupModelList();
      this.renderAll();

      app.on(message => this.onDevice(message));
      window.addEventListener("ide:tab", event => this.onTab(event.detail));
      this.onTab(document.body.dataset.tab || "st");
      setInterval(() => this.poll(), POLL_MS);
      document.addEventListener("keydown", event => this.onGlobalKey(event));
    }

    // Ctrl+Z / Ctrl+Y anywhere in the Ladder tab, except in text fields
    // (they keep their own undo). The canvas handles its own keys.
    onGlobalKey(event) {
      if (!this.visible || !(event.ctrlKey || event.metaKey)) return;
      const t = event.target;
      if (t.closest && (t.closest("input, textarea, select") || t.closest(".ld-scroll"))) return;
      const key = event.key.toLowerCase();
      if (key === "z") { event.preventDefault(); if (event.shiftKey) this.redo(); else this.undo(); }
      else if (key === "y") { event.preventDefault(); this.redo(); }
    }

    // ----------------------------------------------------------- project

    // The autosave is written by this editor and often holds work in progress
    // (a rung without an output, a contact without a variable), so it only needs
    // a ladder header and the two lists; every other problem is listed as usual.
    loadProject() {
      const r = this.autosave.loadProject();
      if (r.errors.length) this.app.console.log(`Saved ladder project could not be loaded:\n${check.formatErrors(r.errors)}`, "warn");
      return r.project;
    }

    // The open file: { name, location: "computer" | "plc" | "example" | null, savedText, handle }.
    // The handle (write access to a file on this computer) lives only in memory.
    loadFileState() {
      const f = this.autosave.loadFile();
      if (f) return Object.assign({ location: null }, f, { handle: null });
      return { name: `Untitled${LD.io.EXTENSION}`, location: null, savedText: LD.io.saveText(model.createProject("Main")), handle: null };
    }

    setFile(file) {
      this.file = file;
      this.autosave.saveFile({ name: file.name, location: file.location, savedText: file.savedText });
      this.files.render();
    }

    // ------------------------------------------------- hardware model

    // The toolbar's model list (one model for the whole IDE): every model of
    // io-profiles/hardware-models.js; planned ones greyed and not selectable.
    setupModelList() {
      const select = $("hwModel");
      if (!select) return;
      select.textContent = "";
      for (const p of ioprofile.list()) {
        const planned = !ioprofile.isAvailable(p);
        const option = document.createElement("option");
        option.value = p.profile;
        option.textContent = planned ? `${p.title} (planned)` : p.title;
        option.title = [p.summary, p.processor].filter(Boolean).join(" · ");
        option.disabled = planned;
        select.append(option);
      }
      select.value = this.profile ? this.profile.profile : "";
      select.addEventListener("change", () => this.selectModel(select.value, true));
    }

    // Switch the I/O, addresses and simulator panel to a model. `record`:
    // also note it in the open file (meta.hardware), as an undoable change.
    selectModel(id, record) {
      const next = ioprofile.get(id);
      const select = $("hwModel");
      if (!next) return;
      if (record && this.liveActive()) {
        this.app.console.log("Ladder: stop the PLC before changing the hardware model.", "warn");
        if (select && this.profile) select.value = this.profile.profile;
        return;
      }
      const changed = !this.profile || next.profile !== this.profile.profile;
      this.profile = next;
      storage(PROFILE_KEY, next.profile);
      if (select) select.value = next.profile;
      if (record && this.deviceModel && next.profile !== this.deviceModel) {
        if (select) select.value = this.deviceModel;
        return;
      }
      const meta = this.project.meta || {};
      if (record && meta.hardware !== next.profile) {
        this.change("set the hardware model", project => {
          project.meta = Object.assign({}, project.meta, { hardware: next.profile });
        }, null, true);
      }
      if (changed) {
        this.app.console.log(`Hardware model: ${next.title}${next.summary ? ` (${next.summary})` : ""}.`, "");
        this.renderAll();
      }
    }

    // The connected device says which model it is (M3): select it and lock
    // the list while connected; warn if the open file was set to another one.
    onDeviceInfo(info) {
      if (this.ide.target !== "ws") return;
      const board = info.board;
      if (!board || !board.profile) return;
      const p = ioprofile.find(board.profile);
      const name = board.title || board.profile;
      if (!p) {
        this.app.console.log(`The device is a ${name}, a model this IDE does not know yet; keeping ${this.profile.title}.`, "warn");
        return;
      }
      if (!ioprofile.isAvailable(p)) {
        this.app.console.log(`The device is a ${p.title}, listed here as planned; keeping ${this.profile.title}.`, "warn");
        return;
      }
      this.selectModel(p.profile, false);
      this.deviceModel = p.profile;
      this.devicePeripherals = info.peripherals || null;
      this.revalidate();
      this.renderProblems();
      const select = $("hwModel");
      if (select) {
        select.disabled = true;
        select.title = `Set by the connected device (${p.title})`;
      }
      const fileModel = this.project.meta && this.project.meta.hardware;
      const fileProfile = fileModel ? ioprofile.find(fileModel) : null;
      if (fileProfile && fileProfile.profile !== p.profile) {
        this.app.console.log(`Ladder: ${this.file.name} is set to ${fileProfile.title}, but the device is a ${p.title}. ` +
          "The addresses are checked against the device's model.", "warn");
      }
    }

    unlockModel() {
      this.deviceModel = null;
      if (this.devicePeripherals) {
        this.devicePeripherals = null;
        this.revalidate();
        this.renderProblems();
      }
      const select = $("hwModel");
      if (select) {
        select.disabled = false;
        select.title = "Hardware model: the I/O, addresses and simulator panel follow it";
      }
    }

    // A file that names its model (meta.hardware) selects it on open.
    applyFileModel(project) {
      const id = project.meta && project.meta.hardware;
      if (!id) return;
      const p = ioprofile.find(id);
      if (!p) {
        this.app.console.log(`Ladder: the file is for hardware model "${id}", which this IDE does not know; keeping ${this.profile.title}.`, "warn");
      } else if (!ioprofile.isAvailable(p)) {
        this.app.console.log(`Ladder: the file is for ${p.title}, which is only planned; keeping ${this.profile.title}.`, "warn");
      } else if (this.deviceModel && p.profile !== this.deviceModel) {
        this.app.console.log(`Ladder: the file is for ${p.title}; the connected device is a ${this.profile.title}, so that model stays.`, "warn");
      } else {
        this.selectModel(p.profile, false);
      }
    }

    // An opened or new project replaces the diagram: undo history and selection
    // are cleared and the PROGRAM tab is shown.
    replaceProject(project, file) {
      this.applyFileModel(project);
      this.project = project;
      this.history.clear();
      this.selection = null;
      this.view = "program";
      storage(VIEW_KEY, "program");
      this.fnId = null;
      this.autosave.saveProject(project);
      this.revalidate();
      this.setFile(file);
      this.loadAfterOpen = true;
      this.projectChanged(model.toJSON(project));
      this.loadIfIdle();
      this.renderAll();
    }

    // After Open / New: when the ST Editor now holds this diagram's ST and the
    // PLC is not running it, load it, so the variable list (which comes from
    // the loaded program) shows this file's variables. A running or paused PLC
    // is left alone; the list then says it belongs to the loaded program.
    // loadAfterOpen: set by Open / New, cleared by the next ladder edit, so the
    // ST Editor's later rewrites (one per edit) do not reload the PLC.
    loadIfIdle() {
      if (!this.loadAfterOpen) return;
      const st = this.generatedSt();
      const idle = this.ide.connected && this.ide.state !== "running" && this.ide.state !== "paused";
      if (!idle || st === null || this.app.editor.value !== st || !this.app.dirty) return;
      this.loadAfterOpen = false;
      this.app.console.log(`Ladder: loading ${this.file.name} into the PLC (stopped), so the variable list matches it.`, "");
      this.app.compile(null);
    }

    // The ST of the diagram for the ST Editor: only when it compiles, so the ST
    // Editor keeps the last good version while the diagram has problems.
    generatedSt() {
      const r = this.result;
      return r && r.ok && r.runnable ? r.compile.generated.st : null;
    }

    // Tells the ST link about a real change of the project (5.3).
    projectChanged(text) {
      if (text === this.projectText) return;
      this.projectText = text;
      this.stlink.ladderChanged();
    }

    // Runs fn(project, model) as one undoable step, then saves, re-validates and
    // redraws. after() may return the new selection. A failing fn is rolled back.
    // fn gets the current scope (model.scopeView), or the whole file when
    // `whole` is set (POUs, functions list).
    change(label, fn, after, whole) {
      if (this.refuseWhileLive()) return;
      this.loadAfterOpen = false;
      const before = model.toJSON(this.project);
      try {
        fn(whole ? this.project : this.scopeProject(), model);
      } catch (error) {
        this.app.console.log(`Ladder: cannot ${label}: ${error.message}`, "error");
        this.project = JSON.parse(before);
      }
      const text = model.toJSON(this.project);
      if (text !== before) this.history.record(before, label);
      if (after) this.selection = after();
      this.settle(text);
    }

    // After any change of this.project: keep the selection valid, save, check, redraw.
    settle(text) {
      if (this.selection && !LD.edit.where(this.scopeProject(), this.selection.id)) this.selection = null;
      this.autosave.saveProject(this.project, text);
      this.revalidate();
      this.projectChanged(text);
      // Redraw after the browser has moved focus (Tab from a cell fires "change"
      // first); the panels then put focus back on the same cell.
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => this.renderAll(), 0);
    }

    // Stages 3-5 on a copy; the problems drive the red cells and the list.
    revalidate() {
      const r = check.checkObject(model.clone(this.project));
      this.result = r;
      if (!r.ok) {
        this.problems = r.errors.map(e => ({ path: e.path, message: e.message, level: "error" }));
      } else if (!r.runnable) {
        this.problems = r.compile.errors.map(e => ({
          path: e.path || "",
          message: `${e.converterBug ? "converter bug: " : ""}${e.userLine ? `line ${e.userLine}: ` : ""}${e.message}`,
          level: "error"
        }));
      } else {
        this.problems = [];
      }
      this.problems = this.runProblems.concat(this.problems, this.portProblems());
      this.indexProblems();
    }

    // FB_UART_PORT blocks on a port the connected device cannot give them
    // (19.PLC SDK Plan.md, D5): warnings, the program still compiles.
    portProblems() {
      if (!this.devicePeripherals || !root.CQSDK || !CQSDK.periph) return [];
      const usages = [];
      const walk = (node, path) => {
        if (!node || typeof node !== "object") return;
        if (node.block === "FB_UART_PORT" && node.pins && typeof node.pins.PORT === "string") {
          const m = /^'(.*)'$/.exec(node.pins.PORT.trim());
          if (m) usages.push({ name: m[1], at: `${path}.pins.PORT` });
        }
        if (node.series) node.series.forEach((n, i) => walk(n, `${path}.series[${i}]`));
        if (node.parallel) node.parallel.forEach((n, i) => walk(n, `${path}.parallel[${i}]`));
      };
      (this.project.rungs || []).forEach((r, i) => walk(r.logic, `rungs[${i}].logic`));
      (this.project.pous || []).forEach((pou, k) => (pou.rungs || []).forEach((r, i) => walk(r.logic, `pous[${k}].rungs[${i}].logic`)));
      return CQSDK.periph.uartWarnings(usages, this.devicePeripherals).map(w => ({ path: w.at, message: w.message, level: "warning" }));
    }

    // ------------------------------------------- errors of the running ST

    // The text sent to the PLC is this diagram's ST: keep its line map (5.5).
    onLoad(src) {
      const r = this.result;
      const g = r && r.ok && r.runnable ? r.compile.generated : null;
      this.run = g && g.st === src ? { map: g.map, generated: g, projectText: this.projectText } : null;
      this.setRunProblems([]);
      this.updateLive(null);
    }

    // ------------------------------------------------------- live view (5.6)

    // The PLC runs (or is paused in) exactly this diagram's ST.
    liveActive() {
      return Boolean(this.run && this.run.projectText === this.projectText && this.ide.connected &&
        (this.ide.state === "running" || this.ide.state === "paused"));
    }

    // data: the "vars" event's values, or null to recheck / clear.
    updateLive(data) {
      const active = this.liveActive();
      if (active && data) this.live = LD.live.evaluate(this.project, this.run.generated, data);
      else if (!active) this.live = null;
      this.applyLive();
    }

    applyLive() {
      // Entering or leaving the live view changes the layout (room for values, fix 5).
      const shown = this.liveLayout();
      if (shown !== this.liveShown) {
        this.liveShown = shown;
        this.editor.render();
      }
      const live = this.view === "program" ? this.live : null;
      LD.live.apply(document.querySelector("#ldCanvas svg.ld-diagram"), live);
      const badge = $("ldLiveBadge");
      if (badge) badge.hidden = !this.liveActive();
    }

    liveLayout() {
      return this.view === "program" && this.liveActive();
    }

    // The diagram is read-only while the PLC runs it, so the live view stays true.
    refuseWhileLive() {
      if (!this.liveActive()) return false;
      this.app.console.log("Ladder: the PLC is running this diagram. Stop it to edit (the live view is read-only).", "warn");
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => this.renderAll(), 0);
      return true;
    }

    // A compile or runtime error of the generated ST as a problem at its rung,
    // element, expr / execute text or POU source.
    runProblem(kind, line, msg) {
      const at = LD.codegen.explain(this.run.map, line);
      const changed = this.run.projectText !== this.projectText;
      const head = kind === "compile"
        ? `${at.entry && at.entry.user ? "" : "converter bug: "}PLC compile error`
        : "PLC stopped";
      const where = at.userLine ? `line ${at.userLine}: ` : "";
      const st = typeof line === "number" ? ` (ST line ${line})` : "";
      return {
        path: changed ? "" : at.path,
        message: `${head}: ${where}${msg}${st}${changed ? ". The diagram has changed since it was sent." : ""}`,
        level: "error",
        run: true
      };
    }

    setRunProblems(list) {
      if (list.length === 0 && this.runProblems.length === 0) return;
      this.runProblems = list;
      this.revalidate();
      this.renderAll();
      const first = list.find(p => p.path);
      if (first && this.visible) this.reveal(first.path);
    }

    // Messages per rung / element id of the current scope, for the red outlines.
    indexProblems() {
      const view = this.scopeProject();
      this.problemsById = new Map();
      for (const p of this.scopedProblems()) {
        const at = model.locatePath(view, p.path);
        if (!at) continue;
        const rest = p.path.slice(at.path.length).replace(/^\./, "");
        if (!this.problemsById.has(at.id)) this.problemsById.set(at.id, []);
        this.problemsById.get(at.id).push(rest ? `${rest}: ${p.message}` : p.message);
      }
    }

    // ------------------------------------------------------------- scopes

    // The FUNCTION shown in the FUNCTIONS tab: the selected one, else the first.
    currentFunction() {
      const fns = (this.project.pous || []).filter(p => p.kind === "FUNCTION");
      return fns.find(p => p.id === this.fnId) || fns[0] || null;
    }

    scope() {
      const fn = this.view === "functions" ? this.currentFunction() : null;
      return fn && catalog.isLadderPou(fn) ? { kind: "function", id: fn.id } : { kind: "program" };
    }

    scopeProject() {
      return model.scopeView(this.project, this.scope());
    }

    // The canvas edits the program or an LD FUNCTION; an ST FUNCTION has its own pane.
    canvasActive() {
      return this.view === "program" || this.scope().kind === "function";
    }

    scopedProblems() {
      const view = this.scopeProject();
      if (!view.$root) return this.problems.filter(p => !/^pous\[/.test(p.path || ""));
      const prefix = `pous[${view.$index}]`;
      const out = [];
      for (const p of this.problems) {
        if (p.path === prefix) out.push(Object.assign({}, p, { path: "" }));
        else if ((p.path || "").startsWith(`${prefix}.`)) out.push(Object.assign({}, p, { path: p.path.slice(prefix.length + 1) }));
      }
      return out;
    }

    setView(view) {
      this.view = view;
      storage(VIEW_KEY, view);
      this.selection = null;
      this.indexProblems();
      this.renderAll();
    }

    selectFunction(id) {
      this.fnId = id;
      storage(FUNCTION_KEY, id || "");
      this.view = "functions";
      storage(VIEW_KEY, "functions");
      this.selection = null;
      this.indexProblems();
      this.renderAll();
    }

    // The canvas toolbar header of an LD FUNCTION: name and result type.
    // Returns false for the program (the editor draws its own header).
    functionHeader(bar) {
      const view = this.scopeProject();
      if (!view.$root) return false;
      const pou = view.$pou;
      const index = view.$index;
      const problems = this.scopedProblems();
      const el = (tag, attrs) => Object.assign(document.createElement(tag), attrs || {});
      const label = el("label", { className: "ld-progname ld-fnheader" });
      label.append("FUNCTION");
      const name = el("input", { value: pou.name, spellcheck: false });
      name.setAttribute("aria-label", "Function name");
      const badName = problems.find(p => p.path === "name");
      if (badName) { name.classList.add("bad"); name.title = badName.message; }
      name.addEventListener("change", () => {
        const value = name.value.trim();
        if (!value || value === pou.name) return;
        this.change(`rename ${pou.name}`, (p, m) => {
          const textUsers = m.renamePou(p, pou.id, value);
          if (textUsers.length) this.app.console.log(`ST text in ${textUsers.map(id => p.pous.find(x => x.id === id).name).join(", ")} still uses ${pou.name}.`, "warn");
        }, null, true);
      });
      const type = el("select");
      type.setAttribute("aria-label", "Result type");
      type.append(el("option", { value: "", textContent: "(no result)" }));
      for (const t of catalog.elementaryTypes()) type.append(el("option", { value: t, textContent: t, selected: catalog.upper(pou.returnType || "") === t }));
      const badType = problems.find(p => p.path === "returnType");
      if (badType) { type.classList.add("bad"); type.title = badType.message; }
      type.addEventListener("change", () => this.change(`result type of ${pou.name}`, p => {
        if (type.value) p.pous[index].returnType = type.value;
        else delete p.pous[index].returnType;
      }, null, true));
      label.append(name, " : ", type);
      bar.append(label, LD.descriptionField(pou, index, (l, fn) => this.change(l, fn, null, true)));
      const sep = el("span", { className: "sep" });
      bar.append(sep);
      return true;
    }

    renderAll() {
      const active = this.canvasActive();
      $("ldCanvas").hidden = !active;
      $("ldProps").hidden = !active;
      this.functions.render();
      this.files.render();
      this.vars.render();
      this.io.render();
      this.pous.render();
      this.renderPalette();
      this.editor.render();
      this.props.render();
      this.renderProblems();
      this.editor.reveal();
      this.applyLive();
    }

    select(selection) {
      this.selection = selection && LD.edit.where(this.scopeProject(), selection.id) ? { id: selection.id } : null;
      this.editor.render();
      this.props.render();
      this.editor.reveal();
      this.applyLive();
    }

    undo() { this.restore(this.history.undo(model.toJSON(this.project)), "undo"); }
    redo() { this.restore(this.history.redo(model.toJSON(this.project)), "redo"); }

    // Snapshots are our own saved text (and may hold work in progress that does
    // not validate yet), so they are restored as they are.
    restore(text, what) {
      if (text === null || this.refuseWhileLive()) return;
      this.project = JSON.parse(text);
      this.settle(text);
      this.app.console.log(`Ladder: ${what}`, "");
    }

    // ---------------------------------------------------------- contexts

    // Variables panel: the current scope.
    panelContext() {
      const tab = this;
      return {
        get project() { return tab.scopeProject(); },
        get profile() { return tab.profile; },
        get problems() { return tab.scopedProblems(); },
        get scope() {
          const view = tab.scopeProject();
          if (view.$root) return { kind: "function", name: view.$pou.name, returnType: view.$pou.returnType || null };
          const fn = tab.view === "functions" ? tab.currentFunction() : null;
          return fn ? { kind: "st-function", name: fn.name } : { kind: "program" };
        },
        change: (label, fn, after) => tab.change(label, fn, after),
        log: (text, level) => tab.app.console.log(text, level)
      };
    }

    // POUs panel: the whole file.
    fileContext() {
      const tab = this;
      return {
        get project() { return tab.project; },
        get problems() { return tab.problems; },
        change: (label, fn, after) => tab.change(label, fn, after, true),
        log: (text, level) => tab.app.console.log(text, level)
      };
    }

    filesContext() {
      const tab = this;
      return {
        get project() { return tab.project; },
        get file() { return tab.file; },
        get visible() { return tab.visible; },
        app: tab.app,
        replace: (project, file) => tab.replaceProject(project, file),
        setFile: file => tab.setFile(file),
        log: (text, level) => tab.app.console.log(text, level)
      };
    }

    functionsContext() {
      const tab = this;
      return {
        get project() { return tab.project; },
        get problems() { return tab.problems; },
        get view() { return tab.view; },
        get current() { return tab.currentFunction(); },
        change: (label, fn, after) => tab.change(label, fn, after, true),
        setView: view => tab.setView(view),
        selectFunction: id => tab.selectFunction(id),
        log: (text, level) => tab.app.console.log(text, level)
      };
    }

    editorContext() {
      const tab = this;
      return {
        get project() { return tab.scopeProject(); },
        get problems() { return tab.scopedProblems(); },
        get problemsById() { return tab.problemsById; },
        get collapsed() { return tab.collapsed.props; },
        toggleCollapsed: () => tab.toggleCollapsed("props"),
        get live() { return tab.liveLayout(); },
        header: bar => tab.functionHeader(bar),
        get selection() { return tab.selection; },
        get history() { return tab.history; },
        select: sel => tab.select(sel),
        change: (label, fn, after) => tab.change(label, fn, after),
        undo: () => tab.undo(),
        redo: () => tab.redo(),
        focusProps: () => tab.props.focusFirst(),
        log: (text, level) => tab.app.console.log(text, level)
      };
    }

    ioContext() {
      const tab = this;
      return {
        get profile() { return tab.profile; },
        isSim: () => tab.ide.target === "sim",
        value: ch => tab.channelValue(ch),
        touched: name => tab.touchedInputs.has(name),
        setInput: (name, value) => tab.setInput(name, value),
        variablesAt: ch => tab.variablesAt(ch),
        selectProfile: id => tab.selectModel(id, true)
      };
    }

    variablesAt(ch) {
      return this.project.variables
        .filter(v => {
          const at = v.address && ioprofile.findChannel(this.profile, v.address);
          return Boolean(at) && at.name === ch.name;
        })
        .map(v => v.name);
    }

    // Inputs in the simulator show what the user set (the image follows it);
    // everything else shows the last polled image.
    channelValue(ch) {
      if (ch.area === "I" && this.ide.target === "sim" && ch.name in this.inputs) return this.inputs[ch.name];
      const value = ioprofile.readChannel(ch, this.image[ch.area]);
      if (value === null && ch.area === "I" && this.ide.target === "sim") return ch.size === "X" ? false : 0;
      return value;
    }

    // ------------------------------------------------- simulator inputs

    setInput(name, value) {
      if (this.ide.target !== "sim") return;
      this.inputs[name] = value;
      this.touchedInputs.add(name);
      this.pushInputs();
      this.io.update();
    }

    // Writes every input word from the I/O view state (all channels, so the
    // image and the view agree after a load or reset).
    pushInputs() {
      if (this.ide.target !== "sim" || !this.ide.loaded) return;
      const values = {};
      for (const ch of ioprofile.channels(this.profile)) {
        if (ch.area === "I") values[ch.name] = ch.name in this.inputs ? this.inputs[ch.name] : (ch.size === "X" ? false : 0);
      }
      for (const run of ioprofile.composeWords(this.profile, "I", values)) this.app.writeImage("I", run.start, run.words);
      this.needRead = true;
    }

    // ------------------------------------------------------ device link

    onDevice(message) {
      switch (message.evt) {
        case "ide-state": {
          const targetChanged = message.target !== this.ide.target;
          this.ide = message;
          if (this.deviceModel && (!message.connected || message.target !== "ws")) this.unlockModel();
          if (targetChanged) {
            this.image = {};
            this.inputs = {};
            this.touchedInputs.clear();
            this.io.render();
          }
          this.needRead = true;
          this.updateStatus();
          this.updateLive(null);
          return;
        }
        case "vars":
          this.updateLive(message.data);
          return;
        case "ide-load":
          this.onLoad(message.src);
          return;
        case "info":
          this.onDeviceInfo(message);
          return;
        case "running":
          if (this.runProblems.length) this.setRunProblems([]);
          return;
        case "error":
          // Runtime errors (no cmd) of this diagram's ST; protocol errors are not the program's.
          if (this.run && !message.cmd && message.msg !== "Invalid JSON" && message.msg !== "Unknown command") {
            this.setRunProblems([this.runProblem("runtime", message.line, message.msg)]);
          }
          return;
        case "compiled":
          if (!message.ok && this.run) {
            this.setRunProblems(message.errors.map(e => this.runProblem("compile", e.line, e.msg)));
          }
          if (message.ok) {
            this.ide.loaded = true;               // ide-state follows, but write the inputs now
            this.pushInputs();
          }
          return;
        case "image":
          this.image[message.area] = { start: message.start, words: message.words };
          this.comUntil = Date.now() + 120;
          this.io.update();
          this.updateStatus();
          return;
        default:
      }
    }

    poll() {
      if (Date.now() >= this.comUntil && this.comLit) this.updateStatus();
      if (!this.visible || !this.ide.connected || !this.ide.loaded) return;
      if (this.ide.state !== "running" && !this.needRead) return;
      this.needRead = false;
      const win = ioprofile.imageWindow(this.profile);
      for (const area of Object.keys(win)) this.app.readImage(area, win[area].start, win[area].count);
    }

    updateStatus() {
      this.comLit = Date.now() < this.comUntil;
      this.io.updateStatus({ connected: this.ide.connected, state: this.ide.state, comPulse: this.comLit });
    }

    // -------------------------------------------------------- layout

    // The shared Watch and Console panels move into the Ladder tab while it is shown.
    onTab(name) {
      this.visible = name === "ladder";
      const side = $("side");
      const watch = document.querySelector(".panel.watch");
      const consolePanel = document.querySelector(".panel.console");
      if (this.visible) {
        $("ldWatchSlot").append(watch);
        $("ldConsoleSlot").append(consolePanel);
        side.hidden = true;
        this.needRead = true;
      } else {
        side.append(watch, consolePanel);
        side.hidden = false;
      }
    }

    // --------------------------------------------------- collapsible panels

    loadCollapsed() {
      let saved = null;
      try {
        saved = JSON.parse(storage(COLLAPSE_KEY) || "null");
      } catch (_error) {
        saved = null;
      }
      return Object.assign({ props: false, bottom: false, side: false }, saved || {});
    }

    toggleCollapsed(name) {
      this.collapsed[name] = !this.collapsed[name];
      storage(COLLAPSE_KEY, JSON.stringify(this.collapsed));
      this.applyCollapse();
    }

    // Buttons: ▾ / ▸ in the Console and Problems headers (the bottom area, both
    // together) and » / « at the top of the side panels. The property panel draws
    // its own (ld-props.js). The canvas takes the freed room.
    setupCollapse() {
      const button = (name, cls) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `ld-collapse ${cls || ""}`;
        b.dataset.collapse = name;
        b.addEventListener("click", () => this.toggleCollapsed(name));
        return b;
      };
      document.querySelector(".panel.console h2").prepend(button("bottom", "ld-only"));
      document.querySelector(".ld-bottom .problems h2").prepend(button("bottom"));
      $("ldSideTabs").prepend(button("side", "ld-sidetoggle"));
      this.applyCollapse();
    }

    applyCollapse() {
      const c = this.collapsed;
      document.querySelector(".ld-bottom").classList.toggle("collapsed", c.bottom);
      document.querySelector(".ld-side").classList.toggle("collapsed", c.side);
      $("ldProps").classList.toggle("collapsed", c.props);
      const labels = {
        bottom: [c.bottom ? "▸" : "▾", c.bottom ? "Show the console and problems" : "Hide the console and problems (more room for the diagram)"],
        side: [c.side ? "«" : "»", c.side ? "Show the side panels" : "Hide the side panels (more room for the diagram)"]
      };
      for (const b of document.querySelectorAll("button.ld-collapse[data-collapse]")) {
        const [text, title] = labels[b.dataset.collapse];
        b.textContent = text;
        b.title = title;
        b.setAttribute("aria-label", title);
        b.setAttribute("aria-expanded", String(!c[b.dataset.collapse]));
      }
      if (this.props) this.props.render();
    }

    setupPanes() {
      const buttons = Array.from(document.querySelectorAll("#ldSideTabs [data-pane]"));
      const show = pane => {
        for (const b of buttons) {
          const on = b.dataset.pane === pane;
          b.setAttribute("aria-selected", String(on));
          b.tabIndex = on ? 0 : -1;
          document.querySelector(`.ld-pane[data-pane="${b.dataset.pane}"]`).hidden = !on;
        }
        storage(PANE_KEY, pane);
        this.needRead = true;
      };
      buttons.forEach((b, i) => {
        b.addEventListener("click", () => show(b.dataset.pane));
        b.addEventListener("keydown", event => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          const next = buttons[(i + step + buttons.length) % buttons.length];
          next.focus();
          show(next.dataset.pane);
        });
      });
      const saved = storage(PANE_KEY);
      show(buttons.some(b => b.dataset.pane === saved) ? saved : "vars");
      this.showPane = show;

      $("showGenerated").addEventListener("change", event => {
        document.body.classList.toggle("show-generated", event.target.checked);
      });
    }

    // ------------------------------------------------- palette / canvas

    renderPalette() {
      const box = $("ldPalette");
      box.textContent = "";
      if (!this.canvasActive()) {
        const p = document.createElement("p");
        p.className = "ld-help";
        p.textContent = "Select an LD function, or the PROGRAM tab, to draw rungs.";
        box.append(p);
        return;
      }
      // A FUNCTION has no memory: no edge contacts and no function blocks (FORMAT-v2 §2.1).
      const inFunction = this.scope().kind === "function";
      let groups = [
        ["Contacts", [
          [{ kind: "contact", mode: "NO" }, "┤ ├", "Normally open"], [{ kind: "contact", mode: "NC" }, "┤/├", "Normally closed"],
          [{ kind: "contact", mode: "P" }, "┤P├", "Rising edge"], [{ kind: "contact", mode: "N" }, "┤N├", "Falling edge"]]],
        ["Coils", [
          [{ kind: "coil", mode: "normal" }, "( )", "Coil"], [{ kind: "coil", mode: "negated" }, "(/)", "Negated coil"],
          [{ kind: "coil", mode: "set" }, "(S)", "Set coil"], [{ kind: "coil", mode: "reset" }, "(R)", "Reset coil"]]],
        ["Boxes", [
          [{ kind: "compare" }, "a>b", "Compare"], [{ kind: "expr" }, "ST?", "ST condition (expr)"],
          [{ kind: "call", call: "ADD" }, "EN f", "Function box (EN/ENO, on the rung)"],
          [{ kind: "move" }, "MOV", "Move"], [{ kind: "func" }, "f()", "Function (output)"], [{ kind: "execute" }, "ST;", "ST statements (execute)"]]],
        ["Blocks", catalog.paletteBlocks(this.project).map(d => [{ kind: "block", block: d.name }, d.name, `${d.name}${d.user ? " (this file)" : ""}`])]
      ];
      if (inFunction) {
        groups = groups.filter(g => g[0] !== "Blocks")
          .map(g => [g[0], g[1].filter(item => !(item[0].kind === "contact" && (item[0].mode === "P" || item[0].mode === "N")))]);
      }
      // The file's FUNCTIONs as function boxes (plan D, D4): every one in the
      // PROGRAM, only those above it inside an LD FUNCTION.
      const fns = catalog.callableFunctions(this.scopeProject())
        .map(p => [{ kind: "call", call: p.name }, "f", `${p.name} (${catalog.isLadderPou(p) ? "LD" : "ST"} function of this file)`]);
      groups.splice(groups.findIndex(g => g[0] === "Boxes") + 1, 0, ["Functions", fns]);
      for (const [title, items] of groups) {
        const section = document.createElement("section");
        const h = document.createElement("h3");
        h.textContent = title;
        section.append(h);
        for (const [spec, symbol, label] of items) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "ld-tool";
          item.title = `${label}: insert at the selection (see Insert After / Before / Branch); with nothing selected, start a new rung`;
          item.dataset.kind = spec.block || spec.call || spec.mode || spec.kind;
          item.addEventListener("click", () => this.editor.insert(spec));
          const sym = document.createElement("span");
          sym.className = "sym";
          sym.textContent = symbol;
          item.append(sym);
          if (title !== "Blocks") {
            const text = document.createElement("span");
            text.textContent = label.split(" (")[0];
            item.append(text);
          }
          section.append(item);
        }
        if (title === "Functions") {
          if (items.length === 0) {
            const none = document.createElement("p");
            none.className = "ld-help";
            none.textContent = inFunction ? "No functions above this one." : "None yet: add them in the FUNCTIONS tab.";
            section.append(none);
          }
          const label = document.createElement("p");
          label.className = "ld-help";
          label.textContent = "Standard functions:";
          section.append(label, this.standardFunctionPicker());
        }
        box.append(section);
      }
    }

    // A <select> of standard functions; choosing one inserts its function box.
    standardFunctionPicker() {
      const select = document.createElement("select");
      select.className = "ld-stdfn";
      select.title = "Standard function: insert its function box at the selection";
      select.setAttribute("aria-label", "Insert a standard function box");
      const first = document.createElement("option");
      first.value = "";
      first.textContent = "Choose…";
      select.append(first);
      for (const [title, names] of catalog.standardFunctionGroups()) {
        const group = document.createElement("optgroup");
        group.label = title;
        for (const name of names) {
          const o = document.createElement("option");
          o.value = name;
          o.textContent = name;
          group.append(o);
        }
        select.append(group);
      }
      select.addEventListener("change", () => {
        if (select.value) this.editor.insert({ kind: "call", call: select.value });
        select.value = "";
      });
      return select;
    }

    renderProblems() {
      const list = $("ldProblems");
      list.textContent = "";
      const count = $("ldProblemCount");
      const r = this.result;
      if (this.problems.length === 0) {
        count.textContent = "";
        const ok = document.createElement("div");
        ok.className = "ok";
        ok.textContent = r && r.runnable ? "No problems. The generated ST compiles." : "No problems.";
        list.append(ok);
        return;
      }
      count.textContent = String(this.problems.length);
      for (const p of this.problems) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = `ld-problem ${p.level}`;
        // Problems inside a FUNCTION are labelled with its name.
        const m = /^pous\[(\d+)\]/.exec(p.path || "");
        const pou = m ? this.project.pous[Number(m[1])] : null;
        const where = pou ? `${pou.name} › ` : "";
        row.textContent = p.path ? `${where}${p.path}: ${p.message}` : p.message;
        row.addEventListener("click", () => this.reveal(p.path));
        list.append(row);
      }
    }

    // Shows where a problem is: switches to its scope first.
    reveal(path) {
      const m = /^pous\[(\d+)\](?:\.(.*))?$/.exec(path || "");
      if (m) {
        const pou = this.project.pous[Number(m[1])];
        if (pou && pou.kind === "FUNCTION") {
          this.selectFunction(pou.id);
          if (catalog.isLadderPou(pou)) this.revealInScope(m[2] || "");
          else this.functions.focus(path);
        } else {
          this.showPane("pous");
          this.pous.focus(path);
        }
        return;
      }
      if (this.view !== "program") this.setView("program");
      this.revealInScope(path);
    }

    // path is relative to the current scope (variables[i]…, rungs[i]…, program / name).
    revealInScope(path) {
      const m = /^variables\[(\d+)\](?:\.(\w+))?/.exec(path || "");
      if (m) {
        this.showPane("vars");
        const field = ["name", "type", "section", "address", "init", "comment"].includes(m[2]) ? m[2] : "name";
        this.vars.focus(`${m[1]}.${field}`);
      } else if (path === "program" || path === "name" || path === "returnType" || path === "") {
        const input = document.querySelector(path === "returnType" ? ".ld-fnheader select" : ".ld-progname input");
        if (input) input.focus();
      } else {
        const at = model.locatePath(this.scopeProject(), path);
        if (at) this.select({ id: at.id });
      }
    }
  }

  window.addEventListener("ide:ready", event => {
    if (!document.getElementById("ladder")) return;
    root.ladderTab = new LadderTab(event.detail);
  });
})(typeof self !== "undefined" ? self : this);
