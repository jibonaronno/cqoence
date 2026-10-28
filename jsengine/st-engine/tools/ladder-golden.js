// Golden ST files (planB-Phase 6, step 6e): the exact ST generated today from every
// ladder file in examples/, tests/TEST01/ and tests/TEST02/, saved next to them as
// golden/NAME.st. test/ld-golden.test.js regenerates the ST and compares it with
// these files, so any change to the generated text (statement order, hidden LD_
// names, line numbers) shows up. When a change is intended, run:
//   node tools/ladder-golden.js        (from jsengine/st-engine/)
// and review it with `git diff`. The format is not frozen by this.
const fs = require("fs");
const path = require("path");
const LADDER = path.join(__dirname, "..", "web-ide", "ladder");
const check = require(path.join(LADDER, "ld-check"));

const DIRS = ["examples", "tests/TEST01", "tests/TEST02"].map(d => path.join(LADDER, d));

// [{ source, golden, st }] for every ladder file, in a fixed order.
function build() {
  const out = [];
  for (const dir of DIRS) {
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".ld.json")).sort()) {
      const r = check.checkText(fs.readFileSync(path.join(dir, file), "utf8"));
      if (!r.ok) throw new Error(`${file} does not open: ${check.formatErrors(r.errors)}`);
      out.push({
        source: path.join(dir, file),
        golden: path.join(dir, "golden", file.replace(/\.ld\.json$/, ".st")),
        st: r.compile.generated.st
      });
    }
  }
  return out;
}

if (require.main === module) {
  let changed = 0;
  for (const g of build()) {
    fs.mkdirSync(path.dirname(g.golden), { recursive: true });
    const old = fs.existsSync(g.golden) ? fs.readFileSync(g.golden, "utf8") : null;
    if (old !== g.st) {
      fs.writeFileSync(g.golden, g.st);
      changed++;
      console.log(`${old === null ? "new" : "changed"}: ${path.relative(LADDER, g.golden)}`);
    }
  }
  console.log(changed ? `${changed} golden file(s) written: review them with git diff` : "all golden files are up to date");
}

module.exports = { build, DIRS };
