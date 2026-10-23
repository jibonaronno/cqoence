// The load pipeline of FORMAT-v2.md §7: JSON parse, format/version, shape,
// upgrade to the current version, meaning, then a compile of the generated ST. No DOM; ld-io.js (Phase 4)
// shows the result. A file is accepted when stages 1-4 pass; a stage 5
// failure still loads but marks the failing text and blocks Run.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-schema"), require("./ld-validate"), require("./ld-codegen"));
  } else {
    root.LD = root.LD || {};
    root.LD.check = factory(root.LD.schema, root.LD.validate, root.LD.codegen);
  }
})(typeof self !== "undefined" ? self : this, function (schema, validate, codegen) {
  // "Invalid JSON at position 214" from whatever the JS engine says.
  function jsonError(text, error) {
    const m = /position (\d+)/.exec(error.message);
    if (m) return `Invalid JSON at position ${m[1]}`;
    const lc = /line (\d+) column (\d+)/.exec(error.message);
    if (lc) {
      const lines = text.split("\n");
      let pos = 0;
      for (let i = 0; i < Number(lc[1]) - 1 && i < lines.length; i++) pos += lines[i].length + 1;
      return `Invalid JSON at position ${pos + Number(lc[2]) - 1}`;
    }
    return `Invalid JSON (${error.message})`;
  }

  // Stages 2-5 on an already parsed object.
  function checkObject(doc) {
    const header = schema.checkHeader(doc);
    if (header) return { ok: false, stage: 2, errors: [{ path: "", message: header }] };
    const shape = schema.checkShape(doc);
    if (shape.length) return { ok: false, stage: 3, errors: shape };
    const from = doc.version;
    const project = schema.upgrade(doc);
    const meaning = validate.validate(project);
    if (meaning.length) return { ok: false, stage: 4, errors: meaning };
    const compiled = codegen.compileCheck(project);
    return {
      ok: true,
      stage: 5,
      project,
      upgradedFrom: from !== project.version ? from : null,
      errors: [],
      compile: compiled,
      runnable: compiled.ok
    };
  }

  // { ok, stage, errors, project?, compile?, runnable? }. ok = may replace the diagram.
  function checkText(text) {
    let doc;
    try {
      doc = JSON.parse(text);
    } catch (error) {
      return { ok: false, stage: 1, errors: [{ path: "", message: jsonError(String(text), error) }] };
    }
    return checkObject(doc);
  }

  // One error per line, "path: message", for the error box.
  function formatErrors(errors) {
    return errors.map(e => (e.path ? `${e.path}: ${e.message}` : e.message)).join("\n");
  }

  return { checkText, checkObject, formatErrors };
});
