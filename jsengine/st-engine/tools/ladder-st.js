// Checks a ladder file the way the IDE opens it, prints the ST generated from it,
// and can run it for a few scans. For working on the ladder code from a terminal
// (web-ide/ladder/README.md). Run from jsengine/st-engine/:
//
//   node tools/ladder-st.js FILE.ld.json                 problems, then the generated ST
//   node tools/ladder-st.js FILE.ld.json --map           also the line map (ST lines -> rungs)
//   node tools/ladder-st.js FILE.ld.json --run 5 --set START=TRUE,N=3 --show MOTOR,N
//                                                        run 5 scans of 100 ms and print values
//
// --set takes NAME=VALUE pairs (ST literals: TRUE, 42, 2.5, T#1s, 'text'); located
// variables (%IX…) are set through the process image like the I/O panel does.
const fs = require("fs");
const path = require("path");
const L = path.join(__dirname, "..", "web-ide", "ladder");
const io = require(path.join(L, "ld-io"));
const E = require(path.join(__dirname, "..", "engine-js"));

function option(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1] || "";
}

const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.log("usage: node tools/ladder-st.js FILE.ld.json [--map] [--run SCANS] [--set A=TRUE,N=3] [--show A,N]");
  process.exit(2);
}

const r = io.openText(fs.readFileSync(file, "utf8"), path.basename(file));
if (!r.ok) {
  console.log(`NOT OPENED: ${r.title}`);
  for (const e of r.errors) console.log(`  ${e.path ? `${e.path}: ` : ""}${e.message}`);
  process.exit(1);
}
for (const n of r.notes || []) console.log(`note: ${n}`);
for (const e of r.compileErrors || []) console.log(`compile problem: ${e.path || ""} ${e.message}`);

const LD = { check: require(path.join(L, "ld-check")) };
const checked = LD.check.checkObject(JSON.parse(io.saveText(r.project)));
const g = checked.compile.generated;
console.log(g.st);

if (process.argv.includes("--map")) {
  console.log("line map (first..last ST line -> where in the file):");
  for (const e of g.map) console.log(`  ${String(e.start).padStart(4)}..${String(e.end).padEnd(4)} ${e.kind.padEnd(9)} ${e.path}${e.user ? "  (typed by the user)" : ""}`);
}

const scans = option("--run");
if (scans !== null) {
  if (!checked.runnable) {
    console.log("not run: the generated ST does not compile");
    process.exit(1);
  }
  const rt = new E.Runtime({ clock: () => 0 });
  rt.load(g.st);
  const address = new Map(r.project.variables.filter(v => v.address).map(v => [v.name.toUpperCase(), v.address]));
  for (const pair of (option("--set") || "").split(",").filter(Boolean)) {
    const [name, value] = pair.split("=");
    const at = address.get(name.trim().toUpperCase());
    if (at) rt.image.set(at, /^true$/i.test(value) ? true : /^false$/i.test(value) ? false : Number(value));
    else rt.write(name.trim(), value.trim());
  }
  for (let i = 0; i < Number(scans || 1); i++) rt.vm.scan({}, { now: i * 100 });
  const data = rt.vars();
  const show = (option("--show") || "").split(",").filter(Boolean);
  const names = show.length ? show : Object.keys(data).filter(k => !/(^|\.)LD_/.test(k));
  console.log(`after ${scans || 1} scan(s):`);
  for (const n of names) {
    const key = address.get(n.toUpperCase()) || n;
    console.log(`  ${n} = ${key in data ? data[key] : "(not in the watch list)"}`);
  }
}
