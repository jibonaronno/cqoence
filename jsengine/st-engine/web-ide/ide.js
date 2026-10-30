// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// ST PLC Web IDE. Talks to a device through a DeviceClient using the JSON
// protocol of engine-js/protocol.js; the simulator runs the same engine
// (st-runtime.js) in the page, so the UI cannot tell the two apart.
"use strict";

(function () {
  // The IDE's version, shown next to the name; test/version.test.js keeps it
  // equal to package.json (major.minor). See CHANGELOG.md at the repo root.
  const IDE_VERSION = "1.1";
  const STORAGE_KEY = "st-ide.source";
  const BP_KEY = "st-ide.breakpoints";
  const VARS_POLL_MS = 250;

  const DEFAULT_SOURCE = [
    "PROGRAM Blink",
    "VAR_INPUT",
    "  Enable : BOOL := TRUE;",
    "END_VAR",
    "VAR_OUTPUT",
    "  Lamp  : BOOL;",
    "  Count : INT;",
    "END_VAR",
    "VAR",
    "  Timer   : TON;",
    "  Edge    : R_TRIG;",
    "  History : ARRAY [1..5] OF INT;",
    "  i       : INT;",
    "END_VAR",
    "",
    "(* Toggle the lamp every 500 ms while enabled *)",
    "Timer(IN := Enable AND NOT Timer.Q, PT := T#500ms);",
    "IF Timer.Q THEN",
    "  Lamp := NOT Lamp;",
    "END_IF;",
    "",
    "// Count rising edges and keep the last five counts",
    "Edge(CLK := Lamp);",
    "IF Edge.Q THEN",
    "  Count := Count + 1;",
    "  FOR i := 5 TO 2 BY -1 DO",
    "    History[i] := History[i - 1];",
    "  END_FOR;",
    "  History[1] := Count;",
    "END_IF;",
    "END_PROGRAM",
    ""
  ].join("\n");

  const KEYWORDS = new Set(("PROGRAM END_PROGRAM FUNCTION END_FUNCTION FUNCTION_BLOCK END_FUNCTION_BLOCK " +
    "TYPE END_TYPE STRUCT END_STRUCT VAR VAR_INPUT VAR_OUTPUT VAR_IN_OUT VAR_TEMP VAR_GLOBAL " +
    "VAR_EXTERNAL END_VAR CONSTANT RETAIN NON_RETAIN PERSISTENT AT CONFIGURATION END_CONFIGURATION " +
    "RESOURCE END_RESOURCE ON TASK WITH IF THEN ELSIF ELSE END_IF CASE OF END_CASE FOR TO BY DO " +
    "END_FOR WHILE END_WHILE REPEAT UNTIL END_REPEAT EXIT CONTINUE RETURN AND OR XOR NOT MOD ARRAY").split(" "));
  const TYPES = new Set(("BOOL SINT INT DINT LINT USINT UINT UDINT ULINT BYTE WORD DWORD LWORD " +
    "REAL LREAL TIME DATE TIME_OF_DAY TOD DATE_AND_TIME DT STRING WSTRING CHAR WCHAR " +
    "TON TOF TP R_TRIG F_TRIG CTU CTD CTUD SR RS").split(" "));
  const FUNCTIONS = new Set(("ABS SQRT LN LOG EXP SIN COS TAN ASIN ACOS ATAN EXPT ADD MUL SUB DIV MOD MOVE " +
    "SHL SHR ROL ROR SEL MAX MIN LIMIT MUX GT GE EQ LE LT NE LEN LEFT RIGHT MID CONCAT INSERT DELETE " +
    "REPLACE FIND TRUNC ADD_TIME SUB_TIME MUL_TIME DIV_TIME ADD_TOD_TIME ADD_DT_TIME SUB_TOD_TIME " +
    "SUB_DT_TIME SUB_DATE_DATE SUB_TOD_TOD SUB_DT_DT CONCAT_DATE_TOD").split(" "));

  const $ = id => document.getElementById(id);

  function escapeHtml(text) {
    return text.replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
  }

  const TOKEN = new RegExp([
    /(\(\*[\s\S]*?(?:\*\)|$)|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|\{[^}]*\}?)/.source,     // 1 comment / pragma
    /('(?:\$.|[^'$\n])*'?|"(?:\$.|[^"$\n])*"?)/.source,                                // 2 string
    /(\b(?:T|TIME|D|DATE|TOD|TIME_OF_DAY|DT|DATE_AND_TIME)#[\w.:\-]+)/.source,          // 3 time/date
    /(\b(?:2|8|16)#[0-9A-Fa-f_]+|\b\d[\d_]*(?:\.\d+)?(?:[eE][+\-]?\d+)?\b)/.source,      // 4 number
    /(%[IQM][XBWDL]?\d+(?:\.\d+)*)/.source,                                              // 5 address
    /([A-Za-z_]\w*)/.source                                                              // 6 word
  ].join("|"), "gi");

  function highlight(source) {
    let html = "";
    let last = 0;
    let match;
    TOKEN.lastIndex = 0;
    while ((match = TOKEN.exec(source)) !== null) {
      if (match[0].length === 0) { TOKEN.lastIndex++; continue; }
      html += escapeHtml(source.slice(last, match.index));
      last = TOKEN.lastIndex;
      const text = escapeHtml(match[0]);
      let cls = null;
      if (match[1]) cls = "com";
      else if (match[2]) cls = "str";
      else if (match[3]) cls = "time";
      else if (match[4]) cls = "num";
      else if (match[5]) cls = "time";
      else {
        const upper = match[6].toUpperCase();
        if (upper === "TRUE" || upper === "FALSE") cls = "lit";
        else if (KEYWORDS.has(upper)) cls = "kw";
        else if (TYPES.has(upper)) cls = "type";
        else if (FUNCTIONS.has(upper) || /_TO_/.test(upper)) cls = "fn";
      }
      html += cls ? `<span class="tk-${cls}">${text}</span>` : text;
    }
    return html + escapeHtml(source.slice(last)) + "\n";
  }

  // ======================================================== device clients
  // Common surface: connect(), send(message), close(); callbacks
  // onmessage(event) and onstatus(connected, text).

  // The simulator's "PLC flash" for the fs* commands (planB-Phase 4.md): the
  // engine's memory adapter, kept in localStorage so files survive a reload.
  // 1 MB, the size planned for the `plc` partition on the target.
  const SIM_FLASH_KEY = "st-ide.plcflash";
  const SIM_FLASH_BYTES = 1024 * 1024;

  function simulatedFlash() {
    return STEngine.files.createMemoryStorage({
      capacity: SIM_FLASH_BYTES,
      load() {
        try {
          return JSON.parse(localStorage.getItem(SIM_FLASH_KEY) || "null");
        } catch (_error) {
          return null;                               // private mode or broken text: start empty
        }
      },
      save(files) {
        try {
          localStorage.setItem(SIM_FLASH_KEY, JSON.stringify(files));
        } catch (_error) {
          // Browser storage full or blocked: the files stay in memory for this session.
        }
      }
    });
  }

  class SimulatedDevice {
    constructor(options) {
      this.options = options || {};
      this.onmessage = null;
      this.onstatus = null;
      this.timer = null;
    }

    connect() {
      if (typeof STEngine === "undefined") {
        this.onstatus(false, "simulator unavailable (run `npm run bundle`)");
        return;
      }
      const deliver = text => setTimeout(() => this.onmessage(JSON.parse(text)), 0);
      this.runtime = new STEngine.Runtime({
        clock: () => performance.now(),
        cycleTimeMs: this.options.cycleTimeMs || 100,
        budget: 2000,
        statsIntervalMs: 500,
        storage: simulatedFlash()
      });
      this.protocol = new STEngine.Protocol(this.runtime, deliver);
      this.timer = setInterval(() => this.runtime.tick(), 2);
      this.onstatus(true, "simulator");
    }

    // Serialised both ways so the simulator sees exactly what a socket would carry.
    send(message) {
      const text = JSON.stringify(message);
      setTimeout(() => this.protocol.handle(text), 0);
    }

    close() {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  class WebSocketDevice {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onstatus = null;
      this.socket = null;
      this.closed = false;
      this.retryMs = 500;
    }

    connect() {
      this.closed = false;
      let socket;
      try {
        socket = new WebSocket(this.url);
      } catch (error) {
        this.onstatus(false, `bad URL: ${error.message}`);
        return;
      }
      this.socket = socket;
      this.onstatus(false, `connecting to ${this.url}`);
      socket.onopen = () => {
        this.retryMs = 500;
        this.onstatus(true, this.url);
      };
      socket.onmessage = event => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch (error) {
          return;
        }
        this.onmessage(message);
      };
      socket.onclose = () => {
        if (this.closed) return;
        this.onstatus(false, `disconnected, retrying in ${this.retryMs / 1000}s`);
        setTimeout(() => { if (!this.closed) this.connect(); }, this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 5000);
      };
    }

    send(message) {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify(message));
        return true;
      }
      return false;
    }

    close() {
      this.closed = true;
      if (this.socket) this.socket.close();
    }
  }

  // =============================================================== editor

  class EditorView {
    constructor(callbacks) {
      this.textarea = $("source");
      this.gutter = $("gutter");
      this.bands = $("bands");
      this.layers = $("layers");
      this.highlightEl = $("highlight");
      this.callbacks = callbacks;
      this.lineCount = 0;
      this.markers = { breakpoints: new Set(), current: null, errors: new Set() };
      this.frame = 0;

      this.textarea.addEventListener("input", () => {
        this.scheduleRender();
        callbacks.onChange();
      });
      this.textarea.addEventListener("scroll", () => this.syncScroll());
      ["keyup", "click", "select"].forEach(type =>
        this.textarea.addEventListener(type, () => callbacks.onCursor(this.caretLine())));
      this.textarea.addEventListener("keydown", event => this.handleKey(event));
      this.gutter.addEventListener("click", event => {
        const line = Number(event.target.dataset.line);
        if (line) callbacks.onToggleBreakpoint(line);
      });
    }

    get value() { return this.textarea.value; }
    set value(text) {
      this.textarea.value = text;
      this.render();
    }

    caretLine() {
      return this.textarea.value.slice(0, this.textarea.selectionStart).split("\n").length;
    }

    handleKey(event) {
      if (event.key !== "Tab" || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      const ta = this.textarea;
      const start = ta.selectionStart;
      ta.value = ta.value.slice(0, start) + "  " + ta.value.slice(ta.selectionEnd);
      ta.selectionStart = ta.selectionEnd = start + 2;
      ta.dispatchEvent(new Event("input"));
    }

    scheduleRender() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.render();
      });
    }

    render() {
      const text = this.textarea.value;
      const count = text.split("\n").length;
      if (count !== this.lineCount) {
        this.lineCount = count;
        let gutter = "";
        let bands = "";
        for (let n = 1; n <= count; n++) {
          gutter += `<div data-line="${n}">${n}</div>`;
          bands += "<div></div>";
        }
        this.gutter.innerHTML = gutter;
        this.bands.innerHTML = bands;
      }
      this.highlightEl.innerHTML = highlight(text);
      this.applyMarkers();
      this.syncScroll();
    }

    setMarkers(markers) {
      Object.assign(this.markers, markers);
      this.applyMarkers();
    }

    applyMarkers() {
      const { breakpoints, current, errors } = this.markers;
      const gutterRows = this.gutter.children;
      const bandRows = this.bands.children;
      for (let i = 0; i < gutterRows.length; i++) {
        const line = i + 1;
        const bp = breakpoints.has(line);
        gutterRows[i].className = (bp ? "bp " : "") + (line === current ? "current" : "");
        bandRows[i].className = line === current ? "current" : errors.has(line) ? "error" : bp ? "bp" : "";
      }
    }

    revealLine(line) {
      const lineHeight = 20;
      const top = (line - 1) * lineHeight;
      const ta = this.textarea;
      if (top < ta.scrollTop || top + lineHeight > ta.scrollTop + ta.clientHeight - 16) {
        ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
      }
    }

    syncScroll() {
      const ta = this.textarea;
      this.layers.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
      this.gutter.scrollTop = ta.scrollTop;
    }
  }

  // =========================================================== side panels

  class ConsolePanel {
    constructor() {
      this.el = $("console");
      $("clearConsole").addEventListener("click", () => { this.el.textContent = ""; });
    }

    log(text, level) {
      const row = document.createElement("div");
      const time = document.createElement("span");
      time.className = "time";
      time.textContent = new Date().toLocaleTimeString();
      const body = document.createElement("span");
      body.className = level || "";
      body.textContent = text;
      row.append(time, body);
      this.el.append(row);
      while (this.el.childElementCount > 500) this.el.firstChild.remove();
      this.el.scrollTop = this.el.scrollHeight;
    }
  }

  // Rows come from the engine's watch list; values arrive as ST display text
  // and edits are sent back as text, so all type knowledge stays in the engine.
  class VariableWatch {
    constructor(onWrite) {
      this.tbody = $("watch");
      this.onWrite = onWrite;
      this.rows = new Map();     // path -> { cell, type, text }
      this.editing = null;
    }

    // entries: [{ path, type, kind, depth, leaf }] from the "compiled" event
    setLayout(entries) {
      this.tbody.textContent = "";
      this.rows.clear();
      for (const entry of entries) {
        const tr = document.createElement("tr");
        if (!entry.leaf) tr.className = "group";
        if (/(^|[.])LD_/i.test(entry.path)) tr.classList.add("generated");   // hidden ladder names
        const label = entry.depth > 0 ? entry.path.slice(entry.path.search(/[.[][^.[]*$/)) : entry.path;
        const cells = [label, entry.type, entry.kind, ""].map(text => {
          const td = document.createElement("td");
          td.textContent = text;
          tr.append(td);
          return td;
        });
        cells[0].className = "name";
        cells[0].style.paddingLeft = `${8 + entry.depth * 14}px`;
        cells[0].title = entry.path;
        cells[1].className = "type";
        cells[2].className = "kind";
        cells[3].className = "value";
        this.tbody.append(tr);
        if (entry.leaf) {
          this.rows.set(entry.path, { cell: cells[3], type: entry.type, text: null });
          cells[3].addEventListener("dblclick", () => this.edit(entry.path));
        }
      }
    }

    update(data) {
      for (const [path, row] of this.rows) {
        if (!Object.prototype.hasOwnProperty.call(data, path)) continue;
        const text = data[path];
        if (text === row.text || this.editing === path) continue;
        const first = row.text === null;
        row.text = text;
        row.cell.textContent = text;
        row.cell.className = "value" + (text === "TRUE" ? " true" : text === "FALSE" ? " false" : "");
        if (!first) {
          void row.cell.offsetWidth;          // restart the flash animation
          row.cell.classList.add("changed");
        }
      }
    }

    edit(path) {
      const row = this.rows.get(path);
      if (row.type === "BOOL") {
        this.onWrite(path, row.text === "TRUE" ? "FALSE" : "TRUE");
        return;
      }
      this.editing = path;
      const input = document.createElement("input");
      input.value = row.text || "";
      row.cell.textContent = "";
      row.cell.append(input);
      input.focus();
      input.select();

      const finish = commit => {
        if (this.editing !== path) return;
        this.editing = null;
        if (commit) this.onWrite(path, input.value);
        row.cell.textContent = row.text || "";
      };
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      });
      input.addEventListener("blur", () => finish(false));
    }
  }

  class DebugToolbar {
    constructor(onCommand) {
      this.buttons = {};
      for (const button of document.querySelectorAll("#toolbar button[data-cmd]")) {
        this.buttons[button.dataset.cmd] = button;
        button.addEventListener("click", () => onCommand(button.dataset.cmd));
      }
    }

    update(state, connected) {
      const idle = state === "stopped" || state === "error" || state === "empty";
      const enable = {
        compile: connected && state !== "running",
        run: connected && state !== "running",
        pause: connected && (state === "running" || idle),
        step: connected && (state === "paused" || idle),
        stepOver: connected && (state === "paused" || idle),
        stepOut: connected && state === "paused",
        stop: connected && (state === "running" || state === "paused"),
        reset: connected && state !== "empty"
      };
      for (const cmd in this.buttons) this.buttons[cmd].disabled = !enable[cmd];
    }
  }

  // ================================================================== app

  class App {
    constructor() {
      this.console = new ConsolePanel();
      this.toolbar = new DebugToolbar(cmd => this.command(cmd));
      this.watch = new VariableWatch((path, value) => this.send({ cmd: "write", var: path, value }));
      this.editor = new EditorView({
        onChange: () => this.sourceChanged(),
        onCursor: line => { $("statusCursor").textContent = `Ln ${line}`; },
        onToggleBreakpoint: line => this.toggleBreakpoint(line)
      });

      this.state = "empty";
      this.connected = false;
      this.dirty = true;
      this.loaded = false;
      this.pending = null;          // command to run after a successful compile
      this.breakpoints = new Set(JSON.parse(localStorage.getItem(BP_KEY) || "[]"));
      this.errors = new Set();
      this.current = null;
      this.listeners = [];          // see on()
      this.imageRequests = 0;       // imgRead replies still owed to readImage() callers

      this.defaultSource = DEFAULT_SOURCE;
      this.editor.value = localStorage.getItem(STORAGE_KEY) || DEFAULT_SOURCE;
      this.editor.setMarkers({ breakpoints: this.breakpoints });

      this.setupTarget();
      this.setupKeys();
      setInterval(() => {
        if (this.connected && this.state === "running") this.send({ cmd: "vars" });
      }, VARS_POLL_MS);
      this.refresh();
    }

    // -------------------------------------------------------- connection

    setupTarget() {
      const target = $("target");
      const url = $("deviceUrl");
      // Served by a PLC: from its address, or under /ide/ (also the SDK's PC
      // port on localhost).
      const servedByDevice = location.protocol.startsWith("http") &&
        (!/^(localhost|127\.|\[::1\])/.test(location.hostname) || location.pathname.startsWith("/ide/"));
      url.value = servedByDevice ? `ws://${location.host}/ws` : "ws://192.168.20.1/ws";
      target.value = servedByDevice ? "ws" : "sim";
      target.addEventListener("change", () => this.connect());
      url.addEventListener("change", () => { if (target.value === "ws") this.connect(); });
      this.connect();
    }

    connect() {
      if (this.device) this.device.close();
      this.connected = false;
      this.deviceInfo = null;       // the last `info` answer of the connected device
      this.imageRequests = 0;
      this.loaded = false;
      this.dirty = true;
      this.state = "empty";
      this.device = $("target").value === "ws" ? new WebSocketDevice($("deviceUrl").value) : new SimulatedDevice();
      this.device.onmessage = message => this.receive(message);
      this.device.onstatus = (connected, text) => {
        const wasConnected = this.connected;
        this.connected = connected;
        $("statusConnection").textContent = text;
        this.console.log(text, connected ? "ok" : "warn");
        if (connected && !wasConnected) {
          this.loaded = false;
          this.dirty = true;
          this.state = "empty";
          this.send({ cmd: "bp", lines: Array.from(this.breakpoints) });
          // Which device and hardware model is this (M3)? Older firmware
          // answers "Unknown command"; receive() handles that quietly.
          this.infoPending = true;
          this.send({ cmd: "info" });
        }
        this.refresh();
      };
      this.device.connect();
    }

    // -------------------------------------------- hooks for other tabs
    // listener(message) gets every device event, plus { evt: "ide-state",
    // state, connected, loaded, target } whenever the IDE state changes.

    on(listener) {
      this.listeners.push(listener);
    }

    notify(message) {
      for (const listener of this.listeners) {
        try {
          listener(message);
        } catch (error) {
          this.console.log(`Listener error: ${error.message}`, "error");
        }
      }
    }

    get target() {
      return $("target").value;
    }

    // The reply arrives as an "image" event for the listeners, not in the console.
    readImage(area, start, count) {
      if (!this.connected) return;
      this.imageRequests++;
      this.send({ cmd: "imgRead", area, start, count });
    }

    writeImage(area, start, words) {
      if (this.connected) this.send({ cmd: "imgWrite", area, start, words });
    }

    send(message) {
      if (!this.connected) {
        this.console.log("Not connected", "warn");
        return;
      }
      if (this.device.send(message) === false) this.console.log("Send failed", "error");
    }

    // ----------------------------------------------------------- commands

    // compileGate(cmd, go), set by the Ladder tab (planB-Phase 5.md, 5.4), may
    // first put the diagram's ST into the editor or ask; go() then runs cmd.
    // Resume (Run while paused) is never gated.
    command(cmd) {
      if (this.compileGate && (cmd === "compile" || (cmd === "run" && this.state !== "paused"))) {
        this.compileGate(cmd, () => this.commandNow(cmd));
        return;
      }
      this.commandNow(cmd);
    }

    commandNow(cmd) {
      if (cmd === "compile") {
        this.compile(null);
        return;
      }
      const needsProgram = cmd === "run" || cmd === "step" || cmd === "stepOver" || cmd === "pause";
      if (needsProgram && (this.dirty || !this.loaded)) {
        this.compile(cmd);
        return;
      }
      const idle = this.state === "stopped" || this.state === "error";
      if ((cmd === "step" || cmd === "stepOver") && idle) {
        this.send({ cmd: "pause" });          // enter paused between cycles first
      }
      this.send({ cmd });
    }

    // Listeners get { evt: "ide-load", src } with the text sent.
    compile(then) {
      this.pending = then;
      localStorage.setItem(STORAGE_KEY, this.editor.value);
      this.portWarnings(this.editor.value);
      this.notify({ evt: "ide-load", src: this.editor.value });
      this.send({ cmd: "load", src: this.editor.value });
    }

    // A program in the ST Editor that uses a UART the connected device cannot
    // give it (19.PLC SDK Plan.md, D5); the Ladder tab lists its own.
    portWarnings(text) {
      const ladder = $("tabLadder") && $("tabLadder").getAttribute("aria-selected") === "true";
      const peripherals = this.deviceInfo && this.deviceInfo.peripherals;
      if (ladder || !peripherals || this.target !== "ws" || !window.CQSDK || !CQSDK.periph) return;
      for (const w of CQSDK.periph.uartWarnings(CQSDK.periph.stUartUsages(text), peripherals)) {
        this.console.log(`Line ${w.at}: ${w.message}`, "warn");
      }
    }

    toggleBreakpoint(line) {
      if (this.breakpoints.has(line)) this.breakpoints.delete(line);
      else this.breakpoints.add(line);
      this.storeBreakpoints();
      this.editor.setMarkers({ breakpoints: this.breakpoints });
      if (this.connected) this.send({ cmd: "bp", lines: Array.from(this.breakpoints) });
    }

    storeBreakpoints() {
      localStorage.setItem(BP_KEY, JSON.stringify(Array.from(this.breakpoints)));
    }

    // An edit typed in the ST Editor; listeners get { evt: "ide-source-edit", text }.
    sourceChanged() {
      this.textChanged();
      this.notify({ evt: "ide-source-edit", text: this.editor.value });
    }

    textChanged() {
      this.dirty = true;
      localStorage.setItem(STORAGE_KEY, this.editor.value);
      if (this.errors.size) {
        this.errors.clear();
        this.editor.setMarkers({ errors: this.errors });
      }
      this.watchNote();
    }

    // The variable list comes from the program loaded in the PLC. When the ST
    // Editor holds something else, say so (and dim the list) until the next Compile.
    watchNote() {
      const stale = this.loaded && this.dirty;
      const note = $("watchStale");
      note.hidden = !stale;
      $("watch").classList.toggle("stale", stale);
    }

    // Replaces the ST Editor's text from another tab (planB-Phase 5.md). The
    // breakpoints belong to the old text, so they are cleared unless keepBreakpoints.
    setSource(text, options) {
      const opts = options || {};
      if (text === this.editor.value) return;
      const caret = this.editor.textarea.selectionStart;
      this.editor.value = text;
      if (opts.caret !== undefined) this.editor.textarea.selectionStart = this.editor.textarea.selectionEnd = Math.min(opts.caret, text.length);
      else this.editor.textarea.selectionStart = this.editor.textarea.selectionEnd = Math.min(caret, text.length);
      this.textChanged();
      if (!opts.keepBreakpoints && this.breakpoints.size) {
        this.breakpoints.clear();
        this.storeBreakpoints();
        this.editor.setMarkers({ breakpoints: this.breakpoints });
        if (this.connected) this.send({ cmd: "bp", lines: [] });
        this.console.log("Breakpoints cleared: the ST Editor's text was replaced.", "warn");
      }
    }

    // ------------------------------------------------------------- events

    receive(message) {
      this.notify(message);
      switch (message.evt) {
        case "compiled": return this.onCompiled(message);
        case "breakpoints":
          if (this.loaded) {
            this.breakpoints = new Set(message.lines);
            this.storeBreakpoints();
            this.editor.setMarkers({ breakpoints: this.breakpoints });
          }
          return;
        case "running":
          this.setState("running");
          this.setCurrent(null);
          return;
        case "paused": {
          this.setState("paused");
          this.setCurrent(message.line);
          const where = message.line ? `line ${message.line} in ${message.pou}` : "between scan cycles";
          const stack = message.stack && message.stack.length > 1
            ? "  [" + message.stack.map(f => `${f.pou}:${f.line}`).join(" <- ") + "]" : "";
          this.console.log(`Paused ${where} (${message.reason})${stack}`, "warn");
          this.send({ cmd: "vars" });           // values at the pause, for the watch and the live view
          return;
        }
        case "stopped":
          this.setState("stopped");
          this.setCurrent(null);
          return;
        case "vars":
          this.watch.update(message.data);
          return;
        case "cycle":
          $("statusCycle").textContent =
            `cycle ${message.n}  ${message.timeMs.toFixed(2)} ms (max ${message.maxMs.toFixed(2)})` +
            (message.overruns ? `  overruns ${message.overruns}` : "");
          return;
        case "info":
          this.infoPending = false;
          this.deviceInfo = message;
          if (message.config && message.config.name && message.board && message.config.name !== message.board.title) {
            this.console.log(`Device name: ${message.config.name}${message.config.location ? ` (${message.config.location})` : ""}.`, "ok");
          }
          if (message.config && message.config.restartNeeded) {
            this.console.log("The device's network settings changed and wait for a restart (Device… > Apply and restart).", "warn");
          }
          if (message.board && message.device) {
            const d = message.device;
            this.console.log(`Device: ${message.board.title || message.board.profile}` +
              `${d.port ? ` (port ${d.port}${d.chip ? `, ${d.chip}` : ""}${d.chipId ? `, id ${d.chipId}` : ""})` : ""}` +
              `${d.emulator ? ", emulated on a PC" : ""}.` +
              `${d.resetReason ? ` Last reset: ${d.resetReason}.` : ""}`,
              /watchdog|panic|brownout/.test(d.resetReason || "") ? "warn" : "ok");
          }
          return;
        case "error":
          if (this.infoPending && !message.cmd && message.msg === "Unknown command") {
            this.infoPending = false;
            this.console.log("The device does not report its hardware model (older firmware): choose it in the toolbar.", "");
            return;
          }
          if (message.cmd === "imgRead" && this.imageRequests > 0) this.imageRequests--;
          if (message.cmd) {
            this.console.log(`${message.cmd}: ${message.msg}`, "error");
            return;
          }
          this.console.log(message.line ? `Line ${message.line}${message.pou ? " in " + message.pou : ""}: ${message.msg}` : message.msg, "error");
          if (message.line) this.markError(message.line);
          if (message.msg !== "Invalid JSON" && message.msg !== "Unknown command") {
            this.setState("error");
            this.setCurrent(null);
          }
          return;
        case "state":
          this.setState(message.state);
          return;
        case "image":
          if (this.imageRequests > 0) {
            this.imageRequests--;
            return;
          }
          this.console.log(`%${message.area}W${message.start}..: ${message.words.join(", ")}`);
          return;
        case "log":
          this.console.log(String(message.msg || ""), message.level || "");
          return;
      }
    }

    onCompiled(message) {
      const then = this.pending;
      this.pending = null;
      this.errors.clear();
      if (!message.ok) {
        for (const error of message.errors) {
          this.console.log(error.line ? `Line ${error.line}: ${error.msg}` : error.msg, "error");
          if (error.line) this.errors.add(error.line);
        }
        this.editor.setMarkers({ errors: this.errors });
        if (this.errors.size) this.editor.revealLine(Math.min.apply(null, Array.from(this.errors)));
        return;
      }
      this.loaded = true;
      this.dirty = false;
      this.watchNote();
      this.editor.setMarkers({ errors: this.errors });
      this.console.log(`Compiled: ${message.pous.length} POU(s), ${message.tasks.length} task(s), ` +
        `${message.lines.length} statement lines`, "ok");
      this.watch.setLayout(message.watch);
      this.breakpoints = new Set(message.breakpoints);
      this.storeBreakpoints();
      this.editor.setMarkers({ breakpoints: this.breakpoints });
      this.setState("stopped");
      this.setCurrent(null);
      this.send({ cmd: "vars" });
      if (then) this.commandNow(then);
    }

    markError(line) {
      this.errors.add(line);
      this.editor.setMarkers({ errors: this.errors });
      this.editor.revealLine(line);
    }

    setState(state) {
      this.state = state;
      this.refresh();
    }

    setCurrent(line) {
      this.current = line;
      this.editor.setMarkers({ current: line });
      if (line) this.editor.revealLine(line);
    }

    refresh() {
      this.toolbar.update(this.state, this.connected);
      $("statusState").textContent = this.state;
      const bar = document.querySelector(".status");
      bar.className = "status" + (!this.connected ? " offline"
        : this.state === "error" ? " error" : this.state === "paused" ? " paused" : "");
      this.notify({ evt: "ide-state", state: this.state, connected: this.connected, loaded: this.loaded, target: this.target });
    }

    // ----------------------------------------------------------- shortcuts

    setupKeys() {
      document.addEventListener("keydown", event => {
        const map = {
          F5: event.shiftKey ? "stop" : "run",
          F6: "pause",
          F10: "stepOver",
          F11: event.shiftKey ? "stepOut" : "step"
        };
        if (event.key === "Enter" && event.ctrlKey) {
          event.preventDefault();
          this.command("compile");
        } else if (event.key === "F9") {
          event.preventDefault();
          this.toggleBreakpoint(this.editor.caretLine());
        } else if (map[event.key]) {
          event.preventDefault();
          const button = this.toolbar.buttons[map[event.key]];
          if (button && !button.disabled) this.command(map[event.key]);
        }
      });
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    const app = new App();
    window.ideApp = app;
    const version = $("ideVersion");
    if (version) {
      version.textContent = `v${IDE_VERSION}`;
      version.title = `ST PLC IDE version ${IDE_VERSION}`;
    }
    app.version = IDE_VERSION;
    window.App = app;
    window.dispatchEvent(new CustomEvent("ide:ready", { detail: app }));
  });
})();
