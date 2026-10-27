// Ladder project -> ST text plus a line map (FORMAT-v2.md §4-§6).
// Run it only on a project that passed ld-schema.js and ld-validate.js.
//
// Code is made per scope: the PROGRAM and every LD FUNCTION body (§2) get their
// own statements, hidden LD_ variables and numbering. Each rung is a series/parallel tree. gen() walks it left to right and returns
// the rung power as an ST expression; block calls and edge triggers are emitted
// as statements on the way, in drawing order. Expressions carry a precedence
// (p: 0 = OR, 1 = AND, 2 = NOT x, 3 = atom) so parentheses are only added where needed.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../../engine-js/index"), require("./ld-catalog"), require("./ld-validate"));
  } else {
    root.LD = root.LD || {};
    root.LD.codegen = factory(root.STEngine, root.LD.catalog, root.LD.validate);
  }
})(typeof self !== "undefined" ? self : this, function (E, catalog, validate) {
  const { has } = catalog;
  const INDENT = "  ";
  const OPEN = "\u0001";          // placeholder for user expr text, see emit()
  const CLOSE = "\u0002";

  // Text safe inside (* ... *) on one line.
  const commentText = text => String(text).replace(/\(\*/g, "( *").replace(/\*\)/g, "* )").replace(/\s*[\r\n]+\s*/g, " ");
  const wrap = (e, min) => (e.p < min ? `(${e.t})` : e.t);
  const atom = (t, stable) => ({ t, p: 3, stable: Boolean(stable) });
  const countLines = text => text.split("\n").length;
  const bare = error => String(error.message).replace(/\s*\(line \d+\)$/, "").replace(/ at \d+:\d+$/, "");

  // Splits text into lines of at most `width` characters at spaces.
  function wrapWords(text, width) {
    const lines = [];
    let line = "";
    for (const word of commentText(text).split(" ")) {
      if (line && line.length + 1 + word.length > width) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    return lines;
  }

  function andJoin(a, b) {
    if (!a) return b;
    return { t: `${wrap(a, 1)} AND ${wrap(b, 1)}`, p: 1 };
  }

  function orJoin(list) {
    return { t: list.map(e => wrap(e, 2)).join(" OR "), p: 0 };
  }

  // Blocks and function boxes are statements with side effects (calls).
  function containsBlock(node) {
    if (has(node, "block") || has(node, "call")) return true;
    const list = node.series || node.parallel;
    return Array.isArray(list) && list.some(containsBlock);
  }

  // Declaration lines of one VAR block with comments lined up.
  function declBlock(header, entries) {
    const texts = entries.map(d => {
      const at = d.address ? ` AT ${d.address}` : "";
      const init = d.init !== undefined ? ` := ${d.init}` : "";
      return `${INDENT}${d.name}${at} : ${d.type}${init};`;
    });
    const width = Math.max(0, ...texts.map((t, i) => (entries[i].comment ? t.length : 0)));
    const lines = texts.map((t, i) => (entries[i].comment ? `${t.padEnd(width)}  (* ${commentText(entries[i].comment)} *)` : t));
    return [header, ...lines, "END_VAR"];
  }

  function generate(project) {
    const pous = catalog.pouTable(project);
    const exprs = [];               // registered user expr texts, see emit()

    // Statements of one scope. scope: { rungs, prefix (path of the scope, "" or
    // "pous[i]."), varTypes (UPPER name -> type), callable (POUs it may call) }.
    function scopeCode(scope) {
      const { varTypes, callable } = scope;
      const body = [];                // body lines, numbered from 1 until placed
      const entries = [];             // line map entries for the body
      const hidden = [];
      const nodes = {};               // node id -> hidden names it uses, for the live view
      const counters = { P: 0, RT: 0, FT: 0, ENO: 0, R: 0, C: 0 };
      let results = new Map();        // call box id -> { name, type }, current rung

      // An operand as ST: `@id` is the hidden result of that function box (§4.1).
      function operand(text) {
        const t = String(text).trim();
        if (!t.startsWith("@")) return text;
        // A box calling a FUNCTION that does not parse has no result: a placeholder
        // that still lexes, so the compile reports that POU's own error first.
        const r = results.get(t.slice(1));
        return r ? r.name : "0";
      }

      function operandType(text) {
        const op = validate.classifyOperand(text);
        if (op.kind === "wire") return results.has(op.id) ? results.get(op.id).type : null;
        if (op.kind === "var") return varTypes.get(catalog.upper(op.name)) || null;
        if (op.kind === "member") {
          const out = catalog.blockOutput(varTypes.get(catalog.upper(op.instance)), op.pin, pous);
          return out ? out.type : null;
        }
        if (op.kind === "element") {
          const array = catalog.parseArrayType(varTypes.get(catalog.upper(op.array)));
          return array && !array.error ? array.elem : null;
        }
        return op.kind === "literal" ? op.type : null;
      }

      function hiddenVar(kind, type, comment) {
        const name = `${catalog.HIDDEN_PREFIX}${kind}_${++counters[kind]}`;
        hidden.push({ name, type, comment: `hidden: ${comment}` });
        return name;
      }

      // Appends one statement. User expr text inside it is stored as a placeholder
      // so its exact lines can be recorded once the statement's position is known.
      function emit(text) {
        const start = body.length + 1;
        let result = "";
        let rest = text;
        for (let i = rest.indexOf(OPEN); i !== -1; i = rest.indexOf(OPEN)) {
          const j = rest.indexOf(CLOSE, i);
          const expr = exprs[Number(rest.slice(i + 1, j))];
          result += rest.slice(0, i);
          const line = start + countLines(result) - 1;
          entries.push({ kind: "expr", id: expr.id, path: expr.path, rung: expr.rung, user: true,
            start: line, end: line + countLines(expr.text) - 1 });
          result += expr.text;
          rest = rest.slice(j + 1);
        }
        result += rest;
        for (const l of result.split("\n")) body.push(l);
      }

      function materialize(e, why) {
        const name = hiddenVar("P", "BOOL", why);
        emit(`${name} := ${e.t};`);
        return atom(name, true);
      }

      function gen(node, pre, path, rung) {
        if (has(node, "series")) {
          let acc = pre;
          node.series.forEach((child, i) => { acc = gen(child, acc, `${path}.series[${i}]`, rung); });
          return acc;
        }

        if (has(node, "parallel")) {
          const branches = node.parallel.map((child, i) => ({ child, path: `${path}.parallel[${i}]` }));
          if (!containsBlock(node)) {
            return andJoin(pre, orJoin(branches.map(b => gen(b.child, null, b.path, rung))));
          }
          // A block in a branch must be called with the power before the parallel,
          // and branches already evaluated must not see what that call changes.
          const base = pre && !pre.stable ? materialize(pre, `power into a parallel of rung ${rung.id}`) : pre;
          let acc = null;
          for (const b of branches) {
            if (acc && !acc.stable && containsBlock(b.child)) acc = materialize(acc, `parallel branches of rung ${rung.id}`);
            const e = gen(b.child, base, b.path, rung);
            acc = acc ? orJoin([acc, e]) : e;
          }
          return acc;
        }

        if (has(node, "contact")) {
          let term;
          if (node.contact === "NO") term = atom(node.var);
          else if (node.contact === "NC") term = { t: `NOT ${node.var}`, p: 2 };
          else {
            const rising = node.contact === "P";
            const name = hiddenVar(rising ? "RT" : "FT", rising ? "R_TRIG" : "F_TRIG", `${node.contact} contact on ${node.var}`);
            emit(`${name}(CLK := ${node.var});`);
            nodes[node.id] = { trig: name };
            term = atom(`${name}.Q`, true);
          }
          return andJoin(pre, term);
        }

        if (has(node, "compare")) {
          return andJoin(pre, atom(`(${operand(node.left)} ${catalog.COMPARE_OPS[node.compare]} ${operand(node.right)})`));
        }

        // The condition goes into LD_C_n first, so the live view (ld-live.js) can
        // read its result; the page does not evaluate ST.
        if (has(node, "expr")) {
          exprs.push({ id: node.id, path: `${path}.expr`, rung: rung.id, text: node.expr });
          const name = hiddenVar("C", "BOOL", `ST condition in rung ${rung.id}`);
          emit(`${name} := (${OPEN}${exprs.length - 1}${CLOSE});`);
          nodes[node.id] = { cond: name };
          return andJoin(pre, atom(name, true));
        }

        if (has(node, "block")) {
          // def is null for a user FUNCTION_BLOCK whose ST does not parse: the pins are
          // written as given, and the compile (stage 5) reports the POU's own error.
          const def = catalog.blockDef(node.block, pous);
          const pinName = (group, name) => (def ? catalog.findPin(def[group], name) || name : name);
          const powerIn = def ? catalog.powerPin(def, node, "in") : node.powerIn || catalog.EN;
          const powerOut = def ? catalog.powerPin(def, node, "out") : node.powerOut || catalog.ENO;
          const args = [`${powerIn} := ${pre ? pre.t : "TRUE"}`];
          for (const key of Object.keys(node.pins || {})) args.push(`${pinName("inputs", key)} := ${operand(node.pins[key])}`);
          emit(`${node.instance}(${args.join(", ")});`);
          for (const key of Object.keys(node.outs || {})) emit(`${node.outs[key]} := ${node.instance}.${pinName("outputs", key)};`);
          return atom(`${node.instance}.${powerOut}`, true);
        }

        // Function box: power into EN, the rung continues from ENO (FORMAT-v2 §4.2).
        // The result goes into LD_R_n, which `@id` wires read; `out` gets it only
        // when the box ran without error. Outputs connected with => follow the
        // engine (not written when EN is FALSE).
        if (has(node, "call")) {
          const keys = Object.keys(node.args);
          const fn = catalog.functionDef(node.call, keys.length, callable);
          // fn.error: a user FUNCTION whose ST does not parse; the call is written as
          // given, without a result, and the compile reports the POU's own error.
          const ordered = fn.error ? [] : fn.params.map(p => operandType(node.args[keys.find(k => catalog.upper(k) === catalog.upper(p.name))]));
          const type = fn.error ? null : catalog.callResultType(fn.name, ordered, callable);
          const eno = hiddenVar("ENO", "BOOL", `ENO of ${node.call} in rung ${rung.id}`);
          nodes[node.id] = { eno };
          const args = [`EN := ${pre ? pre.t : "TRUE"}`];
          for (const key of keys) args.push(`${key} := ${operand(node.args[key])}`);
          for (const key of Object.keys(node.outs || {})) args.push(`${key} => ${node.outs[key]}`);
          args.push(`ENO => ${eno}`);
          const callText = `${node.call}(${args.join(", ")})`;
          if (type) {
            const result = hiddenVar("R", type, `result of ${node.call} in rung ${rung.id}`);
            emit(`${result} := ${callText};`);
            if (has(node, "out")) emit(`IF ${eno} THEN ${node.out} := ${result}; END_IF;`);
            results.set(node.id, { name: result, type });
            nodes[node.id].result = result;
          } else {
            emit(`${callText};`);
          }
          return atom(eno, true);
        }

        throw new Error(`ld-codegen: unknown logic node at ${path}`);
      }

      // `IF P THEN <statement> END_IF;`, or the bare statement when the rung is always powered.
      function guarded(P, statement) {
        emit(P ? `IF ${P.t} THEN ${statement} END_IF;` : statement);
      }

      function output(out, P, path, rung) {
        if (has(out, "coil")) {
          const v = out.var;
          if (out.coil === "normal") emit(`${v} := ${P ? P.t : "TRUE"};`);
          else if (out.coil === "negated") emit(`${v} := ${P ? `NOT ${wrap(P, 3)}` : "FALSE"};`);
          else guarded(P, `${v} := ${out.coil === "set" ? "TRUE" : "FALSE"};`);
        } else if (has(out, "move")) {
          guarded(P, `${out.to} := ${operand(out.move)};`);
        } else if (has(out, "func")) {
          guarded(P, `${out.out} := ${out.func}(${out.args.map(operand).join(", ")});`);
        } else if (has(out, "execute")) {
          const lines = out.execute.split(/\r?\n/);
          if (P) emit(`IF ${P.t} THEN`);
          const start = body.length + 1;
          for (const l of lines) body.push(P && l !== "" ? INDENT + l : l);
          entries.push({ kind: "execute", id: out.id, path: `${path}.execute`, rung: rung.id, user: true,
            start, end: body.length, indent: P ? INDENT.length : 0 });
          if (P) emit("END_IF;");
        } else {
          throw new Error(`ld-codegen: unknown output at ${path}`);
        }
      }

      scope.rungs.forEach((rung, i) => {
        const path = `${scope.prefix}rungs[${i}]`;
        const start = body.length + 1;
        results = new Map();
        body.push(`(* Rung ${commentText(rung.id)}${rung.comment ? `: ${commentText(rung.comment)}` : ""} *)`);
        let P = rung.logic === null ? null : gen(rung.logic, null, `${path}.logic`, rung);
        if (P && rung.outputs.length > 1 && !(P.stable && P.t.startsWith(`${catalog.HIDDEN_PREFIX}P_`))) {
          P = materialize(P, `power of rung ${rung.id}`);
        }
        rung.outputs.forEach((out, j) => output(out, P, `${path}.outputs[${j}]`, rung));
        entries.push({ kind: "rung", id: rung.id, path, rung: rung.id, user: false, start, end: body.length });
        body.push("");
      });
      return { body, entries, hidden, nodes };
    }

    // ------------------------------------------------- assemble the text

    const lines = [];
    const map = [];
    lines.push(`(* Generated from ladder program ${commentText(project.program)} (format v${catalog.VERSION}) *)`);
    if (project.comment) {
      for (const para of String(project.comment).split(/\r?\n/)) {
        for (const l of wrapWords(para, 74)) lines.push(`(* ${l} *)`);
      }
    }
    lines.push("");

    function pushDecls(header, list, prefix) {
      if (list.length === 0) return;
      const start = lines.length + 2;
      declBlock(header, list.map(x => x.v)).forEach(l => lines.push(l));
      list.forEach((x, k) => {
        if (x.index !== undefined) {
          map.push({ kind: "variable", id: x.v.name, path: `${prefix}variables[${x.index}]`, user: false, start: start + k, end: start + k });
        }
      });
    }

    function placeBody(code) {
      const offset = lines.length;
      for (const l of code.body) lines.push(l);
      for (const e of code.entries) map.push(Object.assign(e, { start: e.start + offset, end: e.end + offset }));
    }

    const section = (variables, name) => variables.map((v, index) => ({ v, index })).filter(x => x.v.section === name);
    const typeMap = variables => new Map(variables.map(v => [catalog.upper(v.name), v.type]));

    (project.pous || []).forEach((pou, i) => {
      const start = lines.length + 1;
      if (catalog.isLadderPou(pou)) {
        // An LD FUNCTION: its own declarations and rungs (FORMAT-v2 §2).
        const prefix = `pous[${i}].`;
        const varTypes = typeMap(pou.variables);
        if (pou.returnType) varTypes.set(catalog.upper(pou.name), pou.returnType);
        varTypes.set(catalog.ENO, "BOOL");
        const code = scopeCode({ rungs: pou.rungs, prefix, varTypes, callable: catalog.pousBefore(pous, i) });
        if (pou.comment) lines.push(`(* ${commentText(pou.comment)} *)`);
        lines.push(pou.returnType ? `FUNCTION ${pou.name} : ${pou.returnType}` : `FUNCTION ${pou.name}`);
        pushDecls("VAR_INPUT", section(pou.variables, "VAR_INPUT"), prefix);
        pushDecls("VAR_OUTPUT", section(pou.variables, "VAR_OUTPUT"), prefix);
        pushDecls("VAR", section(pou.variables, "VAR").concat(code.hidden.map(v => ({ v }))), prefix);
        lines.push("");
        placeBody(code);
        lines.push("END_FUNCTION");
        map.push({ kind: "pou", id: pou.id, path: `pous[${i}]`, user: false, start, end: lines.length });
      } else {
        for (const l of pou.source.split(/\r?\n/)) lines.push(l);
        map.push({ kind: "pou", id: pou.id, path: `pous[${i}].source`, user: true, start, end: lines.length });
      }
      lines.push("");
    });

    const program = scopeCode({ rungs: project.rungs, prefix: "", varTypes: typeMap(project.variables), callable: pous });
    const globals = section(project.variables, "VAR_GLOBAL");
    pushDecls("VAR_GLOBAL", globals, "");
    if (globals.length) lines.push("");

    lines.push(`PROGRAM ${project.program}`);
    pushDecls("VAR_INPUT", section(project.variables, "VAR_INPUT"), "");
    pushDecls("VAR_OUTPUT", section(project.variables, "VAR_OUTPUT"), "");
    pushDecls("VAR", section(project.variables, "VAR").concat(program.hidden.map(v => ({ v }))), "");
    lines.push("");
    placeBody(program);
    lines.push("END_PROGRAM");

    return { st: lines.join("\n") + "\n", map, hidden: program.hidden, nodes: program.nodes };
  }

  // The most specific map entry for an ST line: user text first, then the smallest range.
  function lookup(map, line) {
    const hits = map.filter(e => line >= e.start && line <= e.end);
    hits.sort((a, b) => (b.user - a.user) || ((a.end - a.start) - (b.end - b.start)));
    return hits[0] || null;
  }

  // An ST line of the generated program back in the file (planB-Phase 5.md,
  // 5.5): { path, entry, userLine }, path "" when the line is outside the map.
  function explain(map, line) {
    const entry = typeof line === "number" ? lookup(map, line) : null;
    return {
      path: entry ? entry.path : "",
      entry,
      userLine: entry && entry.user ? line - entry.start + 1 : null
    };
  }

  // Stage 5: compile the generated ST. Errors point back into the file through the map.
  // `converterBug` is true when the error is not inside user-typed ST text.
  function compileCheck(project, generated) {
    const g = generated || generate(project);
    try {
      E.compile(g.st);
      return { ok: true, errors: [], generated: g };
    } catch (error) {
      const line = typeof error.line === "number" ? error.line : null;
      const entry = line === null ? null : lookup(g.map, line);
      const userLine = entry && entry.user ? line - entry.start + 1 : null;
      return {
        ok: false,
        generated: g,
        errors: [{
          message: bare(error), line, entry,
          path: entry ? entry.path : null,
          userLine,
          converterBug: !(entry && entry.user)
        }]
      };
    }
  }

  return { generate, lookup, explain, compileCheck };
});
