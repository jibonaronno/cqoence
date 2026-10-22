// The Ladder tab: owns the ladder project, runs the Phase 1 checks after every
// edit, and connects the panels (palette, canvas placeholder, Variables, I/O,
// problems) to the IDE. It talks to the runtime only through ide.js hooks:
// app.on() for events, app.readImage() / app.writeImage() for the I/O image.
//
// Phase 2 scope: the toolbar still runs the ST Editor program; Run with the
// generated ST comes in Phase 5, rung drawing in Phase 3, files in Phase 4.
"use strict";

(function (root) {
  const LD = root.LD;
  const { catalog, model, check, ioprofile } = LD;

  const PROJECT_KEY = "st-ide.ladder.project";     // until ld-io.js (Phase 4)
  const PROFILE_KEY = "st-ide.ladder.profile";
  const PANE_KEY = "st-ide.ladder.pane";
  const POLL_MS = 250;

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
      this.project = this.loadProject();
      this.problems = [];
      this.result = null;
      this.image = {};                 // area -> { start, words } from the last imgRead
      this.inputs = {};                // simulator input values set in the I/O view
      this.touchedInputs = new Set();
      this.ide = { state: app.state, connected: app.connected, loaded: app.loaded, target: app.target };
      this.visible = false;
      this.comUntil = 0;

      this.vars = new LD.VariablesPanel($("ldVars"), this.panelContext());
      this.io = new LD.IOView($("ldIO"), this.ioContext());

      this.setupPanes();
      this.revalidate();
      this.renderAll();

      app.on(message => this.onDevice(message));
      window.addEventListener("ide:tab", event => this.onTab(event.detail));
      this.onTab(document.body.dataset.tab || "st");
      setInterval(() => this.poll(), POLL_MS);
    }

    // ----------------------------------------------------------- project

    loadProject() {
      const text = storage(PROJECT_KEY);
      if (text) {
        const r = check.checkText(text);
        if (r.ok) return r.project;
        this.app.console.log(`Saved ladder project could not be loaded:\n${check.formatErrors(r.errors)}`, "warn");
      }
      return model.createProject("Main");
    }

    // Runs fn(project, model); on success saves, re-validates and redraws.
    change(label, fn) {
      try {
        fn(this.project, model);
      } catch (error) {
        this.app.console.log(`Ladder: cannot ${label}: ${error.message}`, "error");
      }
      storage(PROJECT_KEY, model.toJSON(this.project));
      this.revalidate();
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
    }

    renderAll() {
      this.vars.render();
      this.io.render();
      this.renderPalette();
      this.renderCanvas();
      this.renderProblems();
    }

    // ---------------------------------------------------------- contexts

    panelContext() {
      const tab = this;
      return {
        get project() { return tab.project; },
        get profile() { return tab.profile; },
        get problems() { return tab.problems; },
        change: (label, fn) => tab.change(label, fn),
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
        selectProfile: id => {
          tab.profile = ioprofile.get(id);
          storage(PROFILE_KEY, tab.profile.profile);
          tab.renderAll();
        }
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
          if (targetChanged) {
            this.image = {};
            this.inputs = {};
            this.touchedInputs.clear();
            this.io.render();
          }
          this.needRead = true;
          this.updateStatus();
          return;
        }
        case "compiled":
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
      const groups = [
        ["Contacts", [["NO", "┤ ├", "Normally open"], ["NC", "┤/├", "Normally closed"], ["P", "┤P├", "Rising edge"], ["N", "┤N├", "Falling edge"]]],
        ["Coils", [["normal", "( )", "Coil"], ["negated", "(/)", "Negated coil"], ["set", "(S)", "Set coil"], ["reset", "(R)", "Reset coil"]]],
        ["Boxes", [["compare", "a>b", "Compare"], ["expr", "ST?", "ST condition (expr)"], ["move", "MOV", "Move"], ["func", "f()", "Function"], ["execute", "ST;", "ST statements (execute)"]]],
        ["Blocks", catalog.paletteBlocks(this.project).map(d => [d.name, d.name, `${d.name}${d.user ? " (this file)" : ""}`])]
      ];
      for (const [title, items] of groups) {
        const section = document.createElement("section");
        const h = document.createElement("h3");
        h.textContent = title;
        section.append(h);
        for (const [id, symbol, label] of items) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "ld-tool";
          item.disabled = true;
          item.title = `${label}: placing elements comes with the rung editor (Phase 3)`;
          item.dataset.kind = id;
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
        box.append(section);
      }
    }

    renderCanvas() {
      const canvas = $("ldCanvas");
      canvas.textContent = "";

      const head = document.createElement("div");
      head.className = "ld-canvashead";
      const label = document.createElement("label");
      label.textContent = "PROGRAM";
      const input = document.createElement("input");
      input.id = "ldProgram";
      input.value = this.project.program;
      input.spellcheck = false;
      input.setAttribute("aria-label", "Program name");
      const bad = this.problems.find(p => p.path === "program");
      if (bad) { input.classList.add("bad"); input.title = bad.message; }
      input.addEventListener("change", () => this.change("rename program", p => { p.program = input.value.trim(); }));
      label.append(input);
      const summary = document.createElement("span");
      summary.className = "ld-help";
      summary.textContent = `${this.project.variables.length} variable(s) · ${this.project.rungs.length} rung(s)`;
      head.append(label, summary);

      const placeholder = document.createElement("div");
      placeholder.className = "ld-placeholder";
      placeholder.innerHTML =
        "<svg viewBox=\"0 0 320 90\" aria-hidden=\"true\">" +
        "<line x1=\"10\" y1=\"5\" x2=\"10\" y2=\"85\"/><line x1=\"310\" y1=\"5\" x2=\"310\" y2=\"85\"/>" +
        "<path d=\"M10 30 H70 M70 18 V42 M90 18 V42 M90 30 H220 M260 30 H310\"/>" +
        "<circle cx=\"240\" cy=\"30\" r=\"14\"/>" +
        "<path d=\"M10 65 H120 M120 53 V77 M140 53 V77 M140 65 H310\" class=\"dim\"/></svg>" +
        "<p><strong>Rungs are drawn here in Phase 3.</strong></p>" +
        "<p>Until then the toolbar's Compile and Run use the <em>ST Editor</em> program, " +
        "so you can try the I/O view with ST that uses the profile's addresses " +
        "(for example <code>Lamp AT %QX0.0 : BOOL;</code>).</p>";
      canvas.append(head, placeholder);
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
        row.textContent = p.path ? `${p.path}: ${p.message}` : p.message;
        row.addEventListener("click", () => this.reveal(p.path));
        list.append(row);
      }
    }

    reveal(path) {
      const m = /^variables\[(\d+)\](?:\.(\w+))?/.exec(path || "");
      if (m) {
        this.showPane("vars");
        const field = ["name", "type", "section", "address", "init", "comment"].includes(m[2]) ? m[2] : "name";
        this.vars.focus(`${m[1]}.${field}`);
      } else if (path === "program") {
        $("ldProgram").focus();
      }
    }
  }

  window.addEventListener("ide:ready", event => {
    if (!document.getElementById("ladder")) return;
    root.ladderTab = new LadderTab(event.detail);
  });
})(typeof self !== "undefined" ? self : this);
