// Source-level debugging on top of the VM: line breakpoints, stepping,
// variable watch and forcing. Stepping is delegated to the scheduler because
// a step may end the scan cycle (outputs written) and start the next.
//
// Variables are addressed by path: "G_Speed", "%IX0.0", "Main.Motor.Q",
// "Main.Hist[3]", "Main.Grid[1,2]". With a single program instance and no
// CONFIGURATION, that program's variables are shown without the prefix.

const storage = require("./storage");
const stdlib = require("./stdlib");
const LIMITS = require("./limits");

function elementLabel(offset, dims) {
  const parts = [];
  let rest = offset;
  for (let i = dims.length - 1; i >= 0; i--) {
    parts.unshift(dims[i][0] + (rest % dims[i][1]));
    rest = Math.floor(rest / dims[i][1]);
  }
  return `[${parts.join(",")}]`;
}

class Debugger {
  constructor(vm, scheduler) {
    this.vm = vm;
    this.scheduler = scheduler;
    this.breakpointLines = [];
    this.lineAddresses = new Map();   // line -> [statement start addresses]

    this.vm.program.code.forEach((instruction, address) => {
      if (!instruction.stmt) return;
      if (!this.lineAddresses.has(instruction.line)) this.lineAddresses.set(instruction.line, []);
      this.lineAddresses.get(instruction.line).push(address);
    });
    this.statementLines = Array.from(this.lineAddresses.keys()).sort((a, b) => a - b);
    this.entries = this.buildWatch();
  }

  // A requested line without code moves to the next line that has a
  // statement, as most IDEs do. Returns the lines actually armed.
  setBreakpoints(lines) {
    this.vm.breakpoints.clear();
    const armed = [];
    for (const requested of lines) {
      const line = this.resolveLine(Number(requested));
      if (line === null || armed.indexOf(line) !== -1) continue;
      armed.push(line);
      this.lineAddresses.get(line).forEach(address => this.vm.breakpoints.add(address));
    }
    this.breakpointLines = armed.sort((a, b) => a - b);
    return this.breakpointLines;
  }

  resolveLine(line) {
    for (const candidate of this.statementLines) {
      if (candidate >= line) return candidate;
    }
    return null;
  }

  get currentLine() {
    return this.scheduler.cycleActive ? this.vm.currentLine : null;
  }

  // Step into enters FUNCTION / FUNCTION_BLOCK calls, step over runs them,
  // step out finishes the current POU (at program level: the scan cycle).
  stepInto() { this.scheduler.advance("into"); }
  stepOver() { this.scheduler.advance("over"); }
  stepOut() { this.scheduler.advance("out"); }
  stepInstruction() { this.scheduler.advance("instruction"); }

  // ---------------------------------------------------------------- watch

  buildWatch() {
    const program = this.vm.program;
    const entries = [];

    const add = (path, desc, kind, depth, keys) => {
      const entry = { path, type: desc.d, kind, depth, leaf: storage.isScalarDesc(desc) };
      entries.push(entry);
      if (entry.leaf) {
        entry.keys = keys;
        entry.desc = desc;
        return;
      }
      if (desc.k === "st") {
        desc.f.forEach((f, i) => add(`${path}.${f.n}`, program.types[f.t], "", depth + 1, keys.concat(i)));
      } else if (desc.k === "fb") {
        addVars(program.pous[desc.pou], path + ".", depth + 1, keys);
      } else if (desc.k === "sfb") {
        for (const field of stdlib.fieldNames(desc.n)) {
          const ft = stdlib.fieldType(desc.n, field);
          add(`${path}.${field}`, { k: "e", n: ft, d: ft }, "", depth + 1, keys.concat(field));
        }
      } else if (desc.k === "a") {
        const count = Math.min(desc.size, LIMITS.WATCH_ARRAY_ELEMENTS);
        for (let i = 0; i < count; i++) {
          add(path + elementLabel(i, desc.dims), program.types[desc.e], "", depth + 1, keys.concat(i));
        }
      }
    };

    const addVars = (pou, prefix, depth, keys) => {
      pou.vars.forEach((v, slot) => {
        if (!v.hidden) add(prefix + v.n, program.types[v.t], v.s, depth, keys.concat(slot));
      });
    };

    const flatten = !program.configured && program.instances.length === 1;
    program.globals.forEach((g, slot) => {
      const desc = program.types[g.t];
      if (g.s === "INSTANCE" && flatten) addVars(program.pous[desc.pou], "", 0, [slot]);
      else add(g.n, desc, g.s === "INSTANCE" ? "PROGRAM" : g.s, 0, [slot]);
    });
    return entries;
  }

  // Watch layout for the IDE: [{ path, type, kind, depth, leaf }]
  watchList() {
    return this.entries.map(e => ({ path: e.path, type: e.type, kind: e.kind, depth: e.depth, leaf: e.leaf }));
  }

  read(keys) {
    let value = this.vm.globals;
    for (const key of keys) {
      if (value === null || value === undefined) return null;
      value = value[key];
      if (storage.isRef(value)) value = value.c[value.k];
    }
    return value === undefined ? null : value;
  }

  // { path: display text } for every scalar in the watch list.
  snapshot() {
    const data = {};
    for (const entry of this.entries) {
      if (!entry.leaf) continue;
      const value = this.read(entry.keys);
      data[entry.path] = value === null ? "-" : storage.format(value, entry.desc);
    }
    return data;
  }

  get(path) {
    return this.vm.get(path);
  }

  // value: ST literal text ("TRUE", "T#2s", "16#FF", "Red") or a JS primitive.
  write(path, value) {
    const location = this.vm.locate(path);
    location.c[location.k] = storage.parseFor(value, location.desc);
  }
}

module.exports = { Debugger };
