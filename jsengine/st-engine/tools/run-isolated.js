// Runs a bundled script in an empty V8 context (no require, process or
// console; only print), approximating the JerryScript CLI environment.
//
//   node tools/run-isolated.js dist/smoke.bundle.js

const fs = require("fs");
const vm = require("vm");

const file = process.argv[2];
if (!file) {
  console.error("usage: node tools/run-isolated.js <script.js>");
  process.exit(1);
}

// V8 contexts ship an inspector-only console; hide it so scripts use print().
const context = vm.createContext({
  console: undefined,
  print: text => process.stdout.write(String(text) + "\n")
});
try {
  vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
} catch (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}
