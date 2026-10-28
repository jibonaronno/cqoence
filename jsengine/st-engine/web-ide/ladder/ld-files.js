// File bar of the Ladder tab (planB-Phase 4.md, step 4c): New, Open, Save,
// Save as, the error box, the PLC file dialog, Examples, Ctrl+O / Ctrl+S /
// Ctrl+Shift+S and drag and drop. The checks and file texts are ld-io.js; this
// file only moves text between the diagram and two places:
//
//   ComputerStore  this computer: the File System Access API where the browser
//                  has it (a real save back to the opened file), else a file
//                  input to open and a download to save
//   PlcStore       the PLC's own storage through the fs* protocol commands
//                  (engine-js/files.js): the simulated flash in the simulator,
//                  the target's flash on hardware; one request at a time
"use strict";

(function (root) {
  const LD = root.LD;
  const { io, model } = LD;

  const PLC_TIMEOUT_MS = 5000;
  const PICKER_TYPES = [{ description: "Ladder file", accept: { "application/json": [".json"] } }];

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "className") node.className = attrs[key];
      else if (key === "value") node.value = attrs[key];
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

  const kb = bytes => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`);
  const cancelled = error => error && (error.name === "AbortError" || error.cancelled);

  // --------------------------------------------------------- this computer

  // The pickers start in the folder of the last ladder file opened or saved:
  // `startIn` with that file's handle (kept in IndexedDB, so it survives a
  // reload; handles cannot go in localStorage), and the picker `id`, with
  // which Chromium also remembers the last folder itself.
  const PICKER_ID = "st-ide-ladder";
  const LastFolder = {
    handle: null,
    loaded: null,

    db() {
      return new Promise((resolve, reject) => {
        const req = root.indexedDB.open("st-ide", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("handles");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    // The last handle, read once from IndexedDB; null when there is none or no storage.
    async get() {
      if (!this.loaded) {
        this.loaded = (async () => {
          try {
            const db = await this.db();
            const handle = await new Promise((resolve, reject) => {
              const req = db.transaction("handles").objectStore("handles").get("ladder.last");
              req.onsuccess = () => resolve(req.result || null);
              req.onerror = () => reject(req.error);
            });
            if (!this.handle) this.handle = handle;
          } catch (_error) {
            // No IndexedDB (private mode, blocked): remember for this session only.
          }
        })();
      }
      await this.loaded;
      return this.handle;
    },

    async set(handle) {
      if (!handle) return;
      this.handle = handle;
      try {
        const db = await this.db();
        db.transaction("handles", "readwrite").objectStore("handles").put(handle, "ladder.last");
      } catch (_error) {
        // Kept in memory only.
      }
    }
  };

  // Calls a picker starting in the last folder; if that start fails (the file
  // was moved or deleted), once more without it.
  async function pick(picker, options) {
    const last = await LastFolder.get();
    const base = Object.assign({ id: PICKER_ID }, options);
    let result;
    try {
      result = await picker(last ? Object.assign({ startIn: last }, base) : base);
    } catch (error) {
      if (!last || cancelled(error)) throw error;
      result = await picker(base);
    }
    return result;
  }

  const ComputerStore = {
    // The File System Access API: Chromium browsers, on file:// and https://.
    canWrite() {
      return typeof root.showSaveFilePicker === "function" && typeof root.showOpenFilePicker === "function";
    },

    // { name, text, handle } or a rejected promise (AbortError when cancelled).
    // Without the API the browser's own file input decides the folder.
    async open() {
      if (this.canWrite()) {
        const [handle] = await pick(o => root.showOpenFilePicker(o), { types: PICKER_TYPES, multiple: false });
        await LastFolder.set(handle);
        const file = await handle.getFile();
        return { name: file.name, text: await file.text(), handle };
      }
      return new Promise((resolve, reject) => {
        const input = el("input", { type: "file", accept: ".json,application/json" });
        input.addEventListener("change", () => {
          const file = input.files[0];
          if (!file) return reject(Object.assign(new Error("cancelled"), { cancelled: true }));
          file.text().then(text => resolve({ name: file.name, text, handle: null }), reject);
        });
        input.click();
      });
    },

    async write(handle, text) {
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
    },

    // Asks where to save; without the API the browser downloads the file.
    async saveAs(name, text) {
      if (this.canWrite()) {
        const handle = await pick(o => root.showSaveFilePicker(o), { suggestedName: name, types: PICKER_TYPES });
        await LastFolder.set(handle);
        await this.write(handle, text);
        return { name: handle.name, handle, downloaded: false };
      }
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = el("a", { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { name, handle: null, downloaded: true };
    }
  };

  // ------------------------------------------------------------------ PLC

  class PlcStore {
    constructor(app) {
      this.app = app;
      this.pending = null;
      this.chain = Promise.resolve();
      app.on(message => this.receive(message));
    }

    receive(message) {
      const p = this.pending;
      if (!p || !message || !message.evt) return;
      if (message.evt === "error" && message.cmd === p.cmd) {
        this.pending = null;
        clearTimeout(p.timer);
        p.reject(Object.assign(new Error(message.msg), { code: message.code }));
      } else if (p.accept(message)) {
        this.pending = null;
        clearTimeout(p.timer);
        p.resolve(message);
      }
    }

    // Sends one command and waits for the event accept() recognises.
    request(message, accept) {
      const run = () => new Promise((resolve, reject) => {
        if (!this.app.connected) {
          reject(new Error("Not connected to a PLC: choose Simulator or Device in the toolbar"));
          return;
        }
        const timer = setTimeout(() => {
          this.pending = null;
          reject(new Error("The PLC did not answer"));
        }, PLC_TIMEOUT_MS);
        this.pending = { cmd: message.cmd, accept, resolve, reject, timer };
        this.app.send(message);
      });
      const result = this.chain.then(run, run);
      this.chain = result.catch(() => null);
      return result;
    }

    list() {
      return this.request({ cmd: "fsList" }, e => e.evt === "fsList");
    }

    async read(name) {
      let text = "";
      for (;;) {
        const e = await this.request({ cmd: "fsRead", name, offset: text.length },
          m => m.evt === "fsData" && m.name === name);
        text += e.data;
        if (e.last) return text;
      }
    }

    async write(name, text) {
      const chunk = root.STEngine && STEngine.files ? STEngine.files.CHUNK : 16384;
      let offset = 0;
      do {
        const data = text.slice(offset, offset + chunk);
        const last = offset + data.length >= text.length;
        const at = offset;
        await this.request({ cmd: "fsWrite", name, offset: at, data, last },
          m => m.evt === "fsWritten" && m.name === name && m.offset === at);
        offset += data.length;
      } while (offset < text.length);
    }

    remove(name) {
      return this.request({ cmd: "fsRemove", name }, e => e.evt === "fsRemoved" && e.name === name);
    }
  }

  // ---------------------------------------------------------- file manager

  class FileManager {
    // ctx: { project, file ({ name, location, savedText, handle }), visible, app,
    //        replace(project, file), setFile(file), log(text, level) } from ld-tab.js
    constructor(bar, ctx) {
      this.bar = bar;
      this.ctx = ctx;
      this.plc = new PlcStore(ctx.app);
      document.addEventListener("keydown", event => this.onKey(event), true);
      const panel = document.getElementById("ladder");
      panel.addEventListener("dragover", event => {
        if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files")) event.preventDefault();
      });
      panel.addEventListener("drop", event => this.onDrop(event));
    }

    get dirty() {
      return io.isDirty(this.ctx.project, this.ctx.file.savedText);
    }

    render() {
      const file = this.ctx.file;
      const where = { computer: "this computer", plc: "PLC", example: "example" }[file.location];
      this.bar.textContent = "";
      const name = el("span", { className: "ld-filename", title: where ? `${file.name} (${where})` : `${file.name} (not saved yet)` },
        [el("span", { text: file.name }), where ? el("small", { text: where }) : null]);
      if (this.dirty) name.append(el("b", { className: "ld-dirty", text: "•", title: "Unsaved changes" }));
      this.bar.append(name,
        button("New", () => this.newProject(), { title: "A new empty project" }),
        button("Open…", () => this.openDialog(), { title: "Open from this computer, the PLC or the examples (Ctrl+O)" }),
        button("Save", () => this.save(), { title: "Save (Ctrl+S)" }),
        button("Save as…", () => this.saveAsDialog(), { title: "Save to this computer or the PLC (Ctrl+Shift+S)" }));
    }

    // ------------------------------------------------------------- actions

    confirmDiscard() {
      return !this.dirty || root.confirm(`Discard the unsaved changes to ${this.ctx.file.name}?`);
    }

    newProject() {
      if (!this.confirmDiscard()) return;
      const project = model.createProject("Main");
      this.ctx.replace(project, { name: `Untitled${io.EXTENSION}`, location: null, savedText: io.saveText(project), handle: null });
      this.ctx.log("Ladder: new project", "");
    }

    // Opens a text that was already read; shows the error box when it is rejected.
    openText(text, name, location, handle) {
      const r = io.openText(text, name);
      if (!r.ok) {
        this.errorBox(`Cannot open ${name}`, r.title, r.errors, "The current diagram was not changed.");
        return false;
      }
      this.ctx.replace(r.project, { name, location, savedText: r.savedText, handle: handle || null });
      this.ctx.log(`Ladder: opened ${name}${location === "plc" ? " from the PLC" : location === "example" ? " (example)" : ""}`, "");
      for (const note of r.notes) this.ctx.log(`Ladder: ${note}`, "warn");
      return true;
    }

    async openFromComputer() {
      try {
        const f = await ComputerStore.open();
        this.openText(f.text, f.name, "computer", f.handle);
      } catch (error) {
        if (!cancelled(error)) this.errorBox("Cannot open the file", error.message, []);
      }
    }

    async openFromPlc(name) {
      try {
        this.openText(await this.plc.read(name), name, "plc");
      } catch (error) {
        this.errorBox(`Cannot read ${name} from the PLC`, error.message, []);
      }
    }

    async save() {
      const file = this.ctx.file;
      if (file.location === "plc") return this.saveToPlc(file.name);
      if (file.location === "computer" && file.handle) {
        const text = io.saveText(this.ctx.project);
        try {
          await ComputerStore.write(file.handle, text);
          this.saved(Object.assign({}, file, { savedText: text }), "this computer");
        } catch (error) {
          if (!cancelled(error)) this.errorBox(`Cannot save ${file.name}`, error.message, []);
        }
        return null;
      }
      return this.saveAsDialog();                  // new, example, or no write access to the file
    }

    async saveToComputer(name) {
      const text = io.saveText(this.ctx.project);
      try {
        const r = await ComputerStore.saveAs(name, text);
        this.saved({ name: r.name, location: "computer", savedText: text, handle: r.handle }, r.downloaded ? "your downloads" : "this computer");
        return true;
      } catch (error) {
        if (!cancelled(error)) this.errorBox(`Cannot save ${name}`, error.message, []);
        return false;
      }
    }

    async saveToPlc(name) {
      const text = io.saveText(this.ctx.project);
      try {
        await this.plc.write(name, text);
        this.saved({ name, location: "plc", savedText: text, handle: null }, "the PLC");
        return true;
      } catch (error) {
        const why = error.code === "ENOSPC" ? "The PLC's storage is full: delete files in Open… → PLC." : error.message;
        this.errorBox(`Cannot save ${name} to the PLC`, why, []);
        return false;
      }
    }

    saved(file, where) {
      this.ctx.setFile(file);
      this.ctx.log(`Ladder: saved ${file.name} to ${where}`, "");
      for (const w of io.saveWarnings(this.ctx.project)) this.ctx.log(`Ladder: ${w}`, "warn");
    }

    async onDrop(event) {
      const file = event.dataTransfer && event.dataTransfer.files[0];
      if (!file) return;
      event.preventDefault();
      if (!this.confirmDiscard()) return;
      this.openText(await file.text(), file.name, "computer", null);
    }

    onKey(event) {
      if (!this.ctx.visible || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "o") { event.preventDefault(); event.stopPropagation(); this.openDialog(); }
      else if (key === "s") { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) this.saveAsDialog(); else this.save(); }
    }

    // ------------------------------------------------------------- dialogs

    // A modal <dialog> that removes itself when closed.
    dialog(className, children) {
      const d = el("dialog", { className: `ld-dialog ${className}` }, children);
      d.addEventListener("close", () => d.remove());
      document.body.append(d);
      d.showModal();
      return d;
    }

    errorBox(heading, title, errors, footer) {
      const lines = errors.map(e => (e.path ? `${e.path}: ${e.message}` : e.message));
      const d = this.dialog("ld-errorbox", [
        el("h3", { text: heading }),
        el("p", { text: title }),
        lines.length ? el("ul", {}, lines.map(l => el("li", { text: l }))) : null,
        footer ? el("p", { className: "ld-help", text: footer }) : null,
        el("div", { className: "ld-dialogbuttons" }, [
          lines.length ? button("Copy", () => {
            const text = [heading, title].concat(lines).join("\n");
            if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
          }) : null,
          button("Close", () => d.close(), { autofocus: true })
        ])
      ]);
      return d;
    }

    // Open: this computer, the PLC's files, the examples.
    openDialog() {
      const examples = root.LD.examples || [];
      const plcList = el("div", { className: "ld-plcfiles" }, [el("p", { className: "ld-help", text: "Reading the PLC's files…" })]);
      const d = this.dialog("ld-opendialog", [
        el("h3", { text: "Open" }),
        el("section", {}, [el("h4", { text: "This computer" }),
          button("Choose a file…", () => { if (this.confirmDiscard()) { d.close(); this.openFromComputer(); } })]),
        el("section", {}, [el("h4", { text: "PLC" }), plcList]),
        examples.length ? el("section", {}, [el("h4", { text: "Examples" }),
          el("div", { className: "ld-examples" }, examples.map(ex => button(ex.name.replace(io.EXTENSION, ""), () => {
            if (!this.confirmDiscard()) return;
            d.close();
            this.openText(ex.text, ex.name, "example");
          }, { title: `Open the example ${ex.name}` })))]) : null,
        el("div", { className: "ld-dialogbuttons" }, [button("Close", () => d.close())])
      ]);
      this.fillPlcList(plcList, {
        open: name => { if (this.confirmDiscard()) { d.close(); this.openFromPlc(name); } }
      });
    }

    // Lists the PLC's files into box; actions.open(name) opens one,
    // actions.pick(name) (Save as) fills the name field instead.
    async fillPlcList(box, actions) {
      let r;
      try {
        r = await this.plc.list();
      } catch (error) {
        box.textContent = "";
        box.append(el("p", { className: "ld-help", text: error.code === "ENODEV"
          ? "This PLC has no file storage yet (the hardware adapter comes later; the Simulator has one)."
          : error.message }));
        return;
      }
      box.textContent = "";
      const files = r.files.filter(f => /\.ld\.json$/i.test(f.name));
      if (files.length === 0) box.append(el("p", { className: "ld-help", text: "No ladder files on the PLC yet." }));
      for (const f of files) {
        const row = el("div", { className: "ld-plcfile" }, [el("span", { text: f.name }), el("small", { text: kb(f.size) })]);
        if (actions.open) row.append(button("Open", () => actions.open(f.name)));
        if (actions.pick) row.append(button("Use name", () => actions.pick(f.name)));
        row.append(button("Delete", async () => {
          if (!root.confirm(`Delete ${f.name} from the PLC?`)) return;
          try {
            await this.plc.remove(f.name);
            this.ctx.log(`Ladder: deleted ${f.name} from the PLC`, "");
          } catch (error) {
            this.ctx.log(`Ladder: cannot delete ${f.name}: ${error.message}`, "error");
          }
          this.fillPlcList(box, actions);
        }));
        box.append(row);
      }
      const free = el("p", { className: "ld-help", text: `${kb(r.used)} used of ${kb(r.total)} (${kb(r.total - r.used)} free)` });
      box.append(free);
      if (this.ctx.app.target === "sim") {
        box.append(button("Clear simulated flash", async () => {
          if (!root.confirm("Delete every file in the simulator's flash?")) return;
          for (const f of r.files) {
            try { await this.plc.remove(f.name); } catch (_error) { /* listed again below */ }
          }
          this.fillPlcList(box, actions);
        }, { title: "The simulator keeps its flash in this browser" }));
      }
      return files;
    }

    // Save as: a name, then this computer or the PLC.
    saveAsDialog() {
      const file = this.ctx.file;
      const input = el("input", { value: io.fileName(this.ctx.project, file.location ? file.name : null), spellcheck: "false",
        "aria-label": "File name" });
      const note = el("p", { className: "ld-help", text: "Letters, digits, _ and -; the name ends in .ld.json." });
      const plcList = el("div", { className: "ld-plcfiles" }, [el("p", { className: "ld-help", text: "Reading the PLC's files…" })]);
      let plcNames = [];
      const name = () => io.fileName(this.ctx.project, input.value);
      const d = this.dialog("ld-savedialog", [
        el("h3", { text: "Save as" }),
        el("label", { className: "ld-propfield" }, [el("span", { text: "Name" }), input]),
        note,
        el("div", { className: "ld-dialogbuttons" }, [
          button(ComputerStore.canWrite() ? "Save to this computer…" : "Download to this computer", async () => {
            d.close();
            await this.saveToComputer(name());
          }),
          button("Save to PLC", async () => {
            const n = name();
            if (plcNames.includes(n) && !root.confirm(`${n} already exists on the PLC. Replace it?`)) return;
            d.close();
            await this.saveToPlc(n);
          }),
          button("Cancel", () => d.close())
        ]),
        el("h4", { text: "On the PLC" }), plcList
      ]);
      input.addEventListener("input", () => { note.textContent = `Saved as ${name()}`; });
      input.select();
      this.fillPlcList(plcList, { pick: n => { input.value = n; note.textContent = `Saved as ${name()}`; } })
        .then(files => { plcNames = (files || []).map(f => f.name); });
    }
  }

  LD.FileManager = FileManager;
  LD.ComputerStore = ComputerStore;
  LD.PlcStore = PlcStore;
})(typeof self !== "undefined" ? self : this);
