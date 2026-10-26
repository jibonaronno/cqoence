// Opening and saving ladder files, and the browser autosave (planB-Phase 4.md).
// No DOM and no storage of its own: ld-files.js (Phase 4c) does the picking,
// dialogs and stores; ld-tab.js gives the autosave a get/set storage adapter.
//
// openText() runs the load pipeline of FORMAT-v2.md §7 (ld-check.js) and turns
// the result into what the IDE shows: a title for the failing stage and every
// problem with its path, or the project to open plus notes (upgraded from v1,
// generated ST does not compile).
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"), require("./ld-model"), require("./ld-schema"), require("./ld-check"));
  } else {
    root.LD = root.LD || {};
    root.LD.io = factory(root.LD.catalog, root.LD.model, root.LD.schema, root.LD.check);
  }
})(typeof self !== "undefined" ? self : this, function (catalog, model, schema, check) {
  const EXTENSION = ".ld.json";
  const MAX_FILE_BYTES = 2 * 1024 * 1024;     // refused before parsing (a ladder file is a few KB)
  const PROJECT_KEY = "st-ide.ladder.project"; // autosave: the working project (may be work in progress)
  const FILE_KEY = "st-ide.ladder.file";       // autosave: { name, location, savedText } of the open file

  const STAGE_TITLES = {
    1: "The file is not valid JSON",
    2: "This is not a ladder file, or its version is not supported",
    3: "The file's shape is wrong",
    4: "The file's meaning is wrong"
  };

  // UTF-8 size of a string, without TextEncoder (also runs under JerryScript).
  function byteLength(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
    }
    return n;
  }

  // { ok, stage, title, errors: [{ path, message }], name }
  // ok: also { project (upgraded to the current version), notes: [text], compileErrors, upgradedFrom,
  //            savedText }. savedText is what "unsaved changes" compare with: the canonical text of
  //            the opened project, so layout alone is no change; for an upgraded file the original
  //            text, so it counts as changed until saved in the current version.
  function openText(text, name) {
    const fileName = name || `Untitled${EXTENSION}`;
    if (typeof text !== "string") text = String(text);
    const bytes = byteLength(text);
    if (bytes > MAX_FILE_BYTES) {
      return { ok: false, stage: 0, name: fileName, title: "The file is too large",
        errors: [{ path: "", message: `${bytes} bytes; a ladder file may have at most ${MAX_FILE_BYTES} bytes` }] };
    }
    const r = check.checkText(text);
    if (!r.ok) {
      const ofFive = r.stage >= 1 && r.stage <= 4 ? ` (stage ${r.stage} of 5)` : "";
      return { ok: false, stage: r.stage, name: fileName, title: `${STAGE_TITLES[r.stage] || "The file cannot be opened"}${ofFive}`,
        errors: r.errors };
    }
    const notes = [];
    if (r.upgradedFrom) {
      notes.push(`${fileName} is a version ${r.upgradedFrom} file; it opens as version ${catalog.VERSION} and is saved as version ${catalog.VERSION}.`);
    }
    const compileErrors = r.runnable ? [] : r.compile.errors;
    if (compileErrors.length) {
      notes.push(`${fileName} opened, but its generated ST does not compile yet (see Problems).`);
    }
    return { ok: true, stage: 5, name: fileName, title: "", errors: [], project: r.project, notes, compileErrors,
      upgradedFrom: r.upgradedFrom || null, savedText: r.upgradedFrom ? text : saveText(r.project) };
  }

  // The file text: always model.toJSON, so open -> save gives the same bytes.
  function saveText(project) {
    return model.toJSON(project);
  }

  // Warnings for saving a project that does not pass the load checks (decision 3:
  // saving is allowed, but such a file will not open until it is fixed).
  function saveWarnings(project) {
    const r = check.checkObject(model.clone(project));
    if (r.ok) return [];
    const n = r.errors.length;
    return [`${n} problem${n === 1 ? "" : "s"} (${STAGE_TITLES[r.stage] ? STAGE_TITLES[r.stage].toLowerCase() : "stage " + r.stage}); ` +
      "the file is saved, but it will not open until they are fixed."];
  }

  // A file name usable on every target (planB-Phase 4.md, storage rules):
  // [A-Za-z0-9_-]{1,32} plus ".ld.json".
  function baseName(name) {
    let base = String(name || "").replace(/\.json$/i, "").replace(/\.ld$/i, "");
    base = base.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);
    return base || "Untitled";
  }

  function fileName(project, current) {
    return `${baseName(current || (project && project.program))}${EXTENSION}`;
  }

  function isValidName(name) {
    return typeof name === "string" && /^[A-Za-z0-9_-]{1,32}\.ld\.json$/.test(name);
  }

  // Unsaved changes: the text differs from the one last opened or saved.
  function isDirty(project, savedText) {
    return saveText(project) !== savedText;
  }

  // ------------------------------------------------------------ autosave
  //
  // store: { get(key) -> string | null, set(key, value) } (localStorage in the IDE).
  // The autosaved project is our own work in progress, so it only needs a ladder
  // header and the two lists; everything else is listed as problems after loading.
  function autosave(store) {
    return {
      // { project, errors }: errors when the saved text could not be used (a new project then).
      loadProject() {
        const text = store.get(PROJECT_KEY);
        if (text) {
          try {
            const doc = JSON.parse(text);
            const header = schema.checkHeader(doc);
            if (!header && Array.isArray(doc.variables) && Array.isArray(doc.rungs)) return { project: schema.upgrade(doc), errors: [] };
            return { project: model.createProject("Main"), errors: [{ path: "", message: header || "variables and rungs must be lists" }] };
          } catch (error) {
            return { project: model.createProject("Main"), errors: [{ path: "", message: error.message }] };
          }
        }
        return { project: model.createProject("Main"), errors: [] };
      },
      saveProject(project, text) {
        store.set(PROJECT_KEY, text || saveText(project));
      },
      // { name, location: "computer" | "plc" | "example" | null, savedText } or null.
      loadFile() {
        try {
          const f = JSON.parse(store.get(FILE_KEY) || "null");
          return f && typeof f.name === "string" && typeof f.savedText === "string" ? f : null;
        } catch (_error) {
          return null;
        }
      },
      saveFile(file) {
        store.set(FILE_KEY, JSON.stringify(file));
      }
    };
  }

  return {
    EXTENSION, MAX_FILE_BYTES, PROJECT_KEY, FILE_KEY, STAGE_TITLES,
    openText, saveText, saveWarnings, fileName, baseName, isValidName, isDirty, byteLength, autosave
  };
});
