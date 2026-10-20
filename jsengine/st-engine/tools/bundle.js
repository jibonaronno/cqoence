// Dependency-free CommonJS bundler for the portable engine.
//
//   node tools/bundle.js <entry.js> <out.js> [GlobalName]
//
// Inlines every relative require() reachable from the entry into one script
// that runs without a module system (JerryScript CLI, embedded loader). If a
// global name is given, the entry's exports are assigned to it.
// Also rejects syntax and APIs JerryScript does not support.

const fs = require("fs");
const path = require("path");

const REQUIRE = /require\(\s*["']([^"']+)["']\s*\)/g;

// Checked on comment-stripped source; extend as new incompatibilities are found.
const UNSUPPORTED = [
  [/\?\.(?!\d)/, "optional chaining (?.)"],
  [/\?\?/, "nullish coalescing (??)"],
  [/\.matchAll\(/, "String.prototype.matchAll"],
  [/\.replaceAll\(/, "String.prototype.replaceAll"],
  [/\bstructuredClone\(/, "structuredClone"],
  [/\/[gimsuy]*y[gimsuy]*\.(?:exec|test)\(/, "sticky regular expressions"]
];

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function checkPortable(file, source) {
  const problems = [];
  const code = stripComments(source);
  for (const [pattern, label] of UNSUPPORTED) {
    if (pattern.test(code)) problems.push(`${file}: uses ${label}`);
  }
  return problems;
}

function bundle(entry, globalName) {
  const modules = [];          // { id, file, source, deps: { request: id } }
  const ids = new Map();       // absolute file -> id
  const problems = [];

  function add(file) {
    if (ids.has(file)) return ids.get(file);
    const id = modules.length;
    ids.set(file, id);
    const record = { id, file, source: fs.readFileSync(file, "utf8"), deps: {} };
    modules.push(record);
    problems.push(...checkPortable(path.relative(process.cwd(), file), record.source));

    let match;
    REQUIRE.lastIndex = 0;
    const requests = [];
    while ((match = REQUIRE.exec(record.source)) !== null) requests.push(match[1]);

    for (const request of requests) {
      if (!request.startsWith(".")) {
        problems.push(`${path.relative(process.cwd(), file)}: non-portable require("${request}")`);
        continue;
      }
      let target = path.resolve(path.dirname(file), request);
      if (!target.endsWith(".js")) target += ".js";
      record.deps[request] = add(target);
    }
    return id;
  }

  add(path.resolve(entry));
  if (problems.length > 0) {
    throw new Error("Portability check failed:\n  " + problems.join("\n  "));
  }

  const factories = modules.map(m =>
    `  [function (module, exports, require) {\n${m.source}\n  }, ${JSON.stringify(m.deps)}]` +
    ` /* ${path.relative(process.cwd(), m.file).replace(/\\/g, "/")} */`
  ).join(",\n");

  return `(function (root) {
"use strict";
var defs = [
${factories}
];
var cache = [];
function load(id) {
  if (cache[id]) return cache[id].exports;
  var module = { exports: {} };
  cache[id] = module;
  defs[id][0].call(module.exports, module, module.exports, function (request) {
    if (!Object.prototype.hasOwnProperty.call(defs[id][1], request)) {
      throw new Error("Module not bundled: " + request);
    }
    return load(defs[id][1][request]);
  });
  return module.exports;
}
var entry = load(0);
${globalName ? `root[${JSON.stringify(globalName)}] = entry;` : ""}
})(typeof globalThis !== "undefined" ? globalThis : this);
`;
}

if (require.main === module) {
  const [entry, out, globalName] = process.argv.slice(2);
  if (!entry || !out) {
    console.error("usage: node tools/bundle.js <entry.js> <out.js> [GlobalName]");
    process.exit(1);
  }
  const text = bundle(entry, globalName);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, text);
  console.log(`${out}: ${text.length} bytes`);
}

module.exports = { bundle, checkPortable };
