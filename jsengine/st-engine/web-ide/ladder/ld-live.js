// Live view of the running diagram (planB-Phase 5.md, 5.6). evaluate() works
// out the power flow of the PROGRAM's rungs in the page, from the values of
// the "vars" event and the rung trees, so no extra ST is generated; apply()
// colours an SVG drawn by ld-render.js. Values are the end of the last scan,
// so a rung that reads a variable written further down shows the new value.
//
// Power is TRUE, FALSE or null (unknown: a value not in the watch list). An ST
// condition (expr) is read from its hidden LD_C_n, not evaluated here. Unknown AND FALSE is FALSE, unknown OR TRUE is TRUE.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"), require("./ld-validate"));
  } else {
    root.LD = root.LD || {};
    root.LD.live = factory(root.LD.catalog, root.LD.validate);
  }
})(typeof self !== "undefined" ? self : this, function (catalog, validate) {
  const { has, upper } = catalog;

  const and3 = (a, b) => (a === false || b === false ? false : a === true && b === true ? true : null);
  const or3 = list => (list.some(x => x === true) ? true : list.every(x => x === false) ? false : null);
  const not3 = a => (a === null ? null : !a);

  function toBool(text) {
    if (text === null || text === undefined) return null;
    const t = upper(String(text));
    if (t === "TRUE" || t === "1") return true;
    if (t === "FALSE" || t === "0") return false;
    return null;
  }

  const TIME_UNITS = { D: 86400000, H: 3600000, M: 60000, S: 1000, MS: 1, US: 0.001, NS: 0.000001 };

  // Numbers, and TIME as milliseconds, so compare boxes can be evaluated.
  function toNumber(text) {
    if (text === null || text === undefined) return null;
    const t = upper(String(text).trim()).replace(/_/g, "");
    if (t === "TRUE") return 1;
    if (t === "FALSE") return 0;
    const time = /^(?:T|TIME)#(-)?(.+)$/.exec(t);
    if (time) {
      let ms = 0;
      const re = /(\d+(?:\.\d+)?)(MS|US|NS|D|H|M|S)/g;
      let m;
      let seen = 0;
      while ((m = re.exec(time[2])) !== null) { ms += Number(m[1]) * TIME_UNITS[m[2]]; seen += m[0].length; }
      if (seen !== time[2].length) return null;
      return time[1] ? -ms : ms;
    }
    const based = /^(?:[A-Z]+#)?(2|8|16)#([0-9A-F]+)$/.exec(t);
    if (based) return parseInt(based[2], Number(based[1]));
    const plain = /^(?:[A-Z]+#)?([-+]?\d+(?:\.\d+)?(?:E[-+]?\d+)?)$/.exec(t);
    return plain ? Number(plain[1]) : null;
  }

  const operands = new Map();       // operand text -> classifyOperand result
  function classify(text) {
    if (!operands.has(text)) {
      if (operands.size > 2000) operands.clear();
      operands.set(text, validate.classifyOperand(text));
    }
    return operands.get(text);
  }

  // read(text) -> display text of an operand, or null. data: the "vars" event's
  // { path: text }; located variables are listed under their address.
  function reader(project, data, nodes) {
    const byUpper = new Map();
    for (const key of Object.keys(data || {})) byUpper.set(upper(key), data[key]);
    const address = new Map(project.variables.filter(v => v.address).map(v => [upper(v.name), v.address]));
    const path = name => {
      const at = address.get(upper(name));
      const v = byUpper.get(upper(at || name));
      return v === undefined || v === "-" ? null : v;
    };
    function read(text) {
      if (typeof text !== "string") return null;
      const op = classify(text);
      switch (op.kind) {
        case "var":
        case "member": return path(op.name);
        case "literal": return op.text;
        case "wire": return nodes[op.id] && nodes[op.id].result ? path(nodes[op.id].result) : null;
        case "element": {
          const subs = op.subs.map(s => (has(s, "name") ? toNumber(path(s.name)) : s.value));
          if (subs.some(s => s === null)) return null;
          return path(`${op.array}[${subs.join(",")}]`);
        }
        default: return null;
      }
    }
    return { read, path };
  }

  const COMPARE = {
    GT: (a, b) => a > b, GE: (a, b) => a >= b, EQ: (a, b) => a === b,
    NE: (a, b) => a !== b, LT: (a, b) => a < b, LE: (a, b) => a <= b
  };

  // project: the PROGRAM (whole file); generated: ld-codegen's result (its nodes);
  // data: the "vars" event's data. Returns { power: Map(key -> bool|null) for the
  // layout's wire keys, elements: Map(id -> { pin, pout, cond, fail, values }) }.
  function evaluate(project, generated, data) {
    const nodes = (generated && generated.nodes) || {};
    const pous = catalog.pouTable(project);
    const { read, path } = reader(project, data, nodes);
    const power = new Map([["rail", true]]);
    const elements = new Map();

    function gen(node, pre) {
      power.set(`in:${node.id}`, pre);
      let out = null;
      let cond = null;
      let fail = false;
      const values = {};
      if (has(node, "series")) {
        out = node.series.reduce((acc, child) => gen(child, acc), pre);
      } else if (has(node, "parallel")) {
        out = or3(node.parallel.map(child => gen(child, pre)));
      } else if (has(node, "contact")) {
        if (node.contact === "NO") cond = toBool(read(node.var));
        else if (node.contact === "NC") cond = not3(toBool(read(node.var)));
        else cond = nodes[node.id] ? toBool(path(`${nodes[node.id].trig}.Q`)) : null;
        out = and3(pre, cond);
      } else if (has(node, "compare")) {
        const a = read(node.left);
        const b = read(node.right);
        const na = toNumber(a);
        const nb = toNumber(b);
        if (na !== null && nb !== null) cond = COMPARE[node.compare](na, nb);
        else if (a !== null && b !== null && (node.compare === "EQ" || node.compare === "NE")) cond = COMPARE[node.compare](a, b);
        values.left = a;
        values.right = b;
        out = and3(pre, cond);
      } else if (has(node, "expr")) {
        cond = nodes[node.id] && nodes[node.id].cond ? toBool(path(nodes[node.id].cond)) : null;
        out = and3(pre, cond);
      } else if (has(node, "block")) {
        const def = catalog.blockDef(node.block, pous);
        const pin = def && catalog.powerPin(def, node, "out");
        out = pin ? toBool(path(`${node.instance}.${pin}`)) : null;
        if (def) {
          for (const key of Object.keys(node.pins || {})) values[`in:${upper(key)}`] = read(node.pins[key]);
          for (const key of Object.keys(def.outputs)) values[`out:${upper(key)}`] = path(`${node.instance}.${key}`);
        }
      } else if (has(node, "call")) {
        const n = nodes[node.id];
        out = n ? toBool(path(n.eno)) : null;
        fail = pre === true && out === false;
        for (const key of Object.keys(node.args || {})) values[`in:${upper(key)}`] = read(node.args[key]);
        for (const key of Object.keys(node.outs || {})) values[`out:${upper(key)}`] = read(node.outs[key]);
        // The result pin is labelled with its `out` variable, so it shows that
        // variable. Without one it shows the result, but only when the box ran: with
        // EN FALSE the call is skipped and the hidden result reads 0.
        if (has(node, "out")) values["out:"] = read(node.out);
        else values["out:"] = n && n.result && out === true ? path(n.result) : null;
      }
      power.set(`out:${node.id}`, out);
      elements.set(node.id, { pin: pre, pout: out, cond, fail, values });
      return out;
    }

    for (const rung of project.rungs) {
      const P = rung.logic ? gen(rung.logic, true) : true;
      power.set(`rung:${rung.id}`, P);
      for (const out of rung.outputs) {
        const values = {};
        let cond = null;
        if (has(out, "coil")) cond = toBool(read(out.var));
        else if (has(out, "move")) values.to = read(out.to);
        else if (has(out, "func")) values.to = read(out.out);
        elements.set(out.id, { pin: P, pout: P, cond, fail: false, values });
      }
    }
    return { power, elements };
  }

  // ------------------------------------------------------------- drawing

  const FLAGS = ["pw-in", "pw-out", "cond-on", "cond-off", "fail"];

  function clip(text) {
    const t = String(text);
    return t.length > 12 ? `${t.slice(0, 11)}…` : t;
  }

  // Colours the diagram in place; result null removes the live colours.
  function apply(svgRoot, result) {
    if (!svgRoot) return;
    svgRoot.classList.toggle("live", Boolean(result));
    for (const w of svgRoot.querySelectorAll("[data-pw]")) {
      const on = result ? result.power.get(w.getAttribute("data-pw")) : null;
      w.classList.toggle("pw-on", on === true);
    }
    for (const g of svgRoot.querySelectorAll("g.ld-el[data-id]")) {
      const e = result ? result.elements.get(g.getAttribute("data-id")) : null;
      for (const f of FLAGS) g.classList.remove(f);
      if (e) {
        if (e.pin === true) g.classList.add("pw-in");
        if (e.pout === true) g.classList.add("pw-out");
        if (e.cond === true) g.classList.add("cond-on");
        if (e.cond === false) g.classList.add("cond-off");
        if (e.fail) g.classList.add("fail");
      }
      for (const t of g.querySelectorAll("text[data-pin]")) {
        if (t.dataset.text === undefined) t.dataset.text = t.textContent;
        const v = e ? e.values[t.getAttribute("data-pin")] : null;
        const base = t.dataset.text;
        const literal = base !== "" && classify(base).kind === "literal";
        t.textContent = v === null || v === undefined || literal ? base : base === "" ? clip(v) : `${base}=${clip(v)}`;
        t.classList.toggle("ld-liveval", !(v === null || v === undefined || literal));
      }
      const tip = g.querySelector("title");
      if (tip) {
        if (g.dataset.tip === undefined) g.dataset.tip = tip.textContent;
        const vals = e ? Object.keys(e.values).filter(k => e.values[k] !== null && e.values[k] !== undefined)
          .map(k => `${k.replace(/^(in|out):/, "")}${k.endsWith(":") ? "result" : ""} = ${e.values[k]}`) : [];
        tip.textContent = vals.length ? `${g.dataset.tip}\n\nLive: ${vals.join(", ")}` : g.dataset.tip;
      }
    }
  }

  return { evaluate, apply, toBool, toNumber };
});
