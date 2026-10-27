// Rung layout (FORMAT-v2.md §10): turns the series/parallel trees of a project
// into positioned items and connecting wires. Pure geometry, no DOM, so it can
// be tested in Node; ld-render.js draws the result as SVG.
//
// Rules: one left rail for all rungs; the right rail sits after the widest rung
// and every rung's outputs are right-aligned to it; shorter rungs and shorter
// parallel branches are padded with wire; text boxes grow to fit their text.
// Every element keeps its wire at the same height (WIRE) above its top edge so
// series neighbours line up. Function boxes follow IEC 61131-3 2.5.1.1 rules 10
// and 11: EN / ENO on the top row, the result on the row below ENO with no pin
// name; `@id` operands become data wires (links) between boxes of a rung.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./ld-catalog"));
  } else {
    root.LD = root.LD || {};
    root.LD.layout = factory(root.LD.catalog);
  }
})(typeof self !== "undefined" ? self : this, function (catalog) {
  const { has } = catalog;

  const C = {
    CH: 7.2,            // width of one character of the 12px monospace font
    WIRE: 32,           // wire height inside an element
    ROW: 64,            // minimum element height
    GAP: 10,            // wire between series neighbours
    PAD: 14,            // wire inside a parallel, left and right of the branches
    VGAP: 4,            // between parallel branches
    BOX_TOP: 20,        // top of boxes inside an element
    PIN: 16,            // pin row spacing in blocks
    LINE: 14,           // text line height in ST boxes
    MAX_CHARS: 40,      // longer box lines are cut with "…" (full text in the property panel)
    MAX_LINES: 8,
    RUNG_HEAD: 22,      // comment line above each rung
    RUNG_GAP: 12,
    LIVE_CHARS: 13,     // room for "=value" next to box pins in the live view (ld-live.js clips to 12)
    LEFT: 56,           // left rail x (rung numbers sit left of it)
    STUB: 12,           // wire from a rail to the first / last element
    OUT_GAP: 36,        // minimum wire between logic and outputs
    TOP: 8
  };

  const tw = text => String(text).length * C.CH;
  // Literal operands, which have no live value: numbers, TRUE / FALSE, strings, typed literals (T#5s, INT#3).
  const LITERAL = /^(?:[-+]?\d|TRUE$|FALSE$|['"]|[A-Za-z_]+#)/i;
  const COMPARE = { GT: ">", GE: ">=", EQ: "=", NE: "<>", LT: "<", LE: "<=" };

  function clip(line) {
    return line.length > C.MAX_CHARS ? `${line.slice(0, C.MAX_CHARS - 1)}…` : line;
  }

  function boxLines(text) {
    const lines = String(text).split(/\r?\n/).map(clip);
    if (lines.length > C.MAX_LINES) return lines.slice(0, C.MAX_LINES - 1).concat(["…"]);
    return lines;
  }

  // options.live: leave room next to every operand pin of a box for the live
  // value, so the "=value" text cannot run into the next element.
  function layoutProject(project, options) {
    const live = Boolean(options && options.live);
    const pous = catalog.pouTable(project);
    const addressOf = new Map(project.variables.map(v => [catalog.upper(v.name), v.address || ""]));
    const address = name => (typeof name === "string" && addressOf.get(catalog.upper(name))) || "";
    const items = [];
    const wires = [];
    // A wire's fifth entry names the power it carries, for the live view (ld-live.js):
    // "rail", "in:<id>" / "out:<id>" (into / out of a node) or "rung:<id>" (the rung's power).
    const wire = (x1, y1, x2, y2, pw) => { if (x1 !== x2 || y1 !== y2) wires.push([x1, y1, x2, y2, pw]); };

    // ------------------------------------------------------------ measure
    // measure(node) -> { w, h, py (wire y from top), place(x, y, rung) }

    function element(kind, node, w, h, extra) {
      return {
        w, h, py: C.WIRE,
        place(x, y, rung) {
          items.push(Object.assign({ kind, id: node.id, node, rung, x, y, w, h, wy: y + C.WIRE }, extra(x, y)));
        }
      };
    }

    function measureContact(node, kind) {
      const label = node.var || "";
      const addr = address(node.var);
      const w = Math.max(56, tw(label) + 16, tw(addr) + 16);
      return element(kind, node, w, C.ROW, () => ({ label, address: addr, mode: node[kind] }));
    }

    function measureTextBox(kind, node, title, lines) {
      const boxW = Math.max(60, Math.max(tw(title), ...lines.map(tw)) + 16);
      const boxH = Math.max(24, (title ? C.LINE : 0) + lines.length * C.LINE + 10);
      const w = boxW + 2 * C.STUB;
      const h = Math.max(C.ROW, C.BOX_TOP + boxH + 10);
      return element(kind, node, w, h, (x, y) => ({
        title, lines, box: { x: x + C.STUB, y: y + C.BOX_TOP, w: boxW, h: boxH }
      }));
    }

    // Value of a pin in a { pin: value } map, matched case-insensitively.
    function wired(map, pin) {
      for (const key of Object.keys(map || {})) if (catalog.upper(key) === catalog.upper(pin)) return map[key];
      return "";
    }

    // A box with pin rows: inputs on the left, outputs on the right, row 0 on the
    // rung wire. A pin is { name, value, power?, wire?, result? }.
    function measureBox(kind, node, title, instance, known, inputs, outputs) {
      const rows = Math.max(1, inputs.length, outputs.length);
      // A live value is shown at every pin with a variable (not a literal, which
      // ld-live.js leaves as it is; not an input fed by a data wire) and at the result.
      const extra = p => (live && !p.power && !(p.wire && !p.value) && !LITERAL.test(String(p.value).trim()) ? C.LIVE_CHARS * C.CH : 0);
      const leftW = Math.max(C.STUB, ...inputs.map(p => tw(p.value) + extra(p) + 8));
      const rightW = Math.max(C.STUB, ...outputs.map(p => tw(p.value) + extra(p) + 8));
      const pinL = Math.max(0, ...inputs.map(p => tw(p.name)));
      const pinR = Math.max(0, ...outputs.map(p => tw(p.name)));
      const boxW = Math.max(70, pinL + tw(title) + pinR + 24);
      const midW = Math.max(boxW, tw(instance) + 4);
      const w = leftW + midW + rightW;
      const boxH = (rows - 1) * C.PIN + 24;
      const h = Math.max(C.ROW, C.BOX_TOP + boxH + 10);
      return element(kind, node, w, h, (x, y) => {
        const bx = x + leftW + (midW - boxW) / 2;
        const rowY = i => y + C.WIRE + i * C.PIN;
        return {
          title, instance, known,
          box: { x: bx, y: y + C.BOX_TOP, w: boxW, h: boxH },
          inputs: inputs.map((p, i) => Object.assign({ y: rowY(i), x: bx, from: x }, p)),
          outputs: outputs.map((p, i) => Object.assign({ y: rowY(i), x: bx + boxW, to: x + w }, p))
        };
      });
    }

    function measureBlock(node) {
      const def = catalog.blockDef(node.block, pous);
      const inputs = [];
      const outputs = [];
      if (def) {
        const powerIn = catalog.powerPin(def, node, "in");
        const powerOut = catalog.powerPin(def, node, "out");
        if (powerIn) inputs.push({ name: powerIn, value: "", power: true });
        for (const pin of Object.keys(def.inputs)) if (pin !== powerIn) inputs.push({ name: pin, value: wired(node.pins, pin) });
        if (powerOut) outputs.push({ name: powerOut, value: "", power: true });
        for (const pin of Object.keys(def.outputs)) if (pin !== powerOut) outputs.push({ name: pin, value: wired(node.outs, pin) });
      }
      return measureBox("block", node, node.block, node.instance || "", Boolean(def), inputs, outputs);
    }

    // Function box: EN / ENO on the rung wire, inputs below EN, the result
    // below ENO (no pin name), then the outputs of a user FUNCTION.
    function measureCall(node) {
      const args = node.args || {};
      const keys = Object.keys(args);
      const { fn, names } = catalog.callParams(node.call || "", keys.length, pous);
      const shown = names.slice();
      for (const k of keys) if (!shown.some(n => catalog.upper(n) === catalog.upper(k))) shown.push(k);
      const inputs = [{ name: catalog.EN, value: "", power: true }];
      for (const name of shown) {
        const value = wired(args, name);
        const wire = typeof value === "string" && value.trim().startsWith("@") ? value.trim().slice(1) : null;
        inputs.push(wire ? { name, value: "", wire } : { name, value });
      }
      const outputs = [{ name: catalog.ENO, value: "", power: true }];
      if (!fn || fn.error || !fn.user || fn.result) outputs.push({ name: "", value: node.out || "", result: true });
      for (const name of Object.keys((fn && fn.outputs) || {})) outputs.push({ name, value: wired(node.outs, name) });
      return measureBox("call", node, node.call || "?", "", Boolean(fn && !fn.error), inputs, outputs);
    }

    function measureGroup(node, key, rung) {
      const children = node[key].map(child => measure(child, rung));
      if (key === "series") {
        const py = Math.max(...children.map(c => c.py));
        const w = children.reduce((sum, c) => sum + c.w, 0) + C.GAP * (children.length - 1);
        const h = Math.max(...children.map(c => py - c.py + c.h));
        return {
          w, h, py,
          place(x, y, r) {
            items.push({ kind: "group", group: "series", id: node.id, node, rung: r, x, y, w, h, wy: y + py });
            let cx = x;
            children.forEach((c, i) => {
              if (i > 0) wire(cx - C.GAP, y + py, cx, y + py, `out:${node[key][i - 1].id}`);
              c.place(cx, y + py - c.py, r);
              cx += c.w + C.GAP;
            });
          }
        };
      }
      const inner = Math.max(...children.map(c => c.w));
      const w = inner + 2 * C.PAD;
      let h = 0;
      const offsets = children.map((c, i) => {
        const off = h;
        h += c.h + (i < children.length - 1 ? C.VGAP : 0);
        return off;
      });
      return {
        w, h, py: children[0].py,
        place(x, y, r) {
          items.push({ kind: "group", group: "parallel", id: node.id, node, rung: r, x, y, w, h, wy: y + children[0].py });
          const ys = children.map((c, i) => y + offsets[i] + c.py);
          children.forEach((c, i) => {
            c.place(x + C.PAD, y + offsets[i], r);
            wire(x, ys[i], x + C.PAD, ys[i], `in:${node.id}`);
            wire(x + C.PAD + c.w, ys[i], x + w, ys[i], `out:${node[key][i].id}`);
          });
          wire(x, ys[0], x, ys[ys.length - 1], `in:${node.id}`);
          wire(x + w, ys[0], x + w, ys[ys.length - 1], `out:${node.id}`);
        }
      };
    }

    function measure(node, rung) {
      if (has(node, "series")) return measureGroup(node, "series", rung);
      if (has(node, "parallel")) return measureGroup(node, "parallel", rung);
      if (has(node, "contact")) return measureContact(node, "contact");
      if (has(node, "compare")) {
        return measureTextBox("compare", node, "", [`${node.left || "?"} ${COMPARE[node.compare] || "?"} ${node.right || "?"}`]);
      }
      if (has(node, "expr")) return measureTextBox("expr", node, "", boxLines(node.expr));
      if (has(node, "block")) return measureBlock(node);
      if (has(node, "call")) return measureCall(node);
      return measureTextBox("unknown", node, "?", [""]);
    }

    function measureOutput(out) {
      if (has(out, "coil")) return measureContact(out, "coil");
      if (has(out, "move")) return measureTextBox("move", out, "MOVE", [clip(`${out.move || "?"} → ${out.to || "?"}`)]);
      if (has(out, "func")) {
        return measureTextBox("func", out, out.func || "?", [clip(`(${(out.args || []).join(", ")}) → ${out.out || "?"}`)]);
      }
      if (has(out, "execute")) return measureTextBox("execute", out, "ST", boxLines(out.execute));
      return measureTextBox("unknown", out, "?", [""]);
    }

    // --------------------------------------------------------------- rungs

    const measured = project.rungs.map(rung => {
      const logic = rung.logic ? measure(rung.logic, rung.id) : null;
      const outs = rung.outputs.map(measureOutput);
      if (outs.length === 0) {
        const placeholder = { id: `${rung.id}:add-output`, rung: rung.id };
        outs.push(Object.assign(element("placeholder", placeholder, 96, C.ROW, () => ({})), { placeholder: true }));
      }
      return { rung, logic, outs };
    });

    const logicW = Math.max(0, ...measured.map(m => (m.logic ? m.logic.w : 0)));
    const outW = Math.max(56, ...measured.map(m => Math.max(...m.outs.map(o => o.w))));
    const left = C.LEFT;
    const right = left + C.STUB + logicW + C.OUT_GAP + outW + C.STUB;
    const rungs = [];
    let y = C.TOP;

    measured.forEach((m, index) => {
      const top = y;
      const y0 = top + C.RUNG_HEAD;
      const py = m.logic ? m.logic.py : C.WIRE;
      const wy = y0 + py;
      const logicEnd = m.logic ? left + C.STUB + m.logic.w : left;

      if (m.logic) {
        wire(left, wy, left + C.STUB, wy, "rail");
        m.logic.place(left + C.STUB, y0, m.rung.id);
      }

      // Outputs stack downwards from the rung's wire, right-aligned to the right rail.
      const widest = Math.max(...m.outs.map(o => o.w));
      const split = right - C.STUB - widest - C.STUB;
      let oy = y0 + py - C.WIRE;
      let bottom = y0 + (m.logic ? m.logic.h : C.ROW);
      const outWires = [];
      m.outs.forEach(o => {
        const ox = right - C.STUB - o.w;
        o.place(ox, oy, m.rung.id);
        const owy = oy + C.WIRE;
        outWires.push(owy);
        wire(split, owy, ox, owy, `rung:${m.rung.id}`);
        wire(ox + o.w, owy, right, owy, `rung:${m.rung.id}`);
        bottom = Math.max(bottom, oy + o.h);
        oy += o.h + C.VGAP;
      });
      wire(logicEnd, wy, split, wy, `rung:${m.rung.id}`);
      wire(split, outWires[0], split, outWires[outWires.length - 1], `rung:${m.rung.id}`);

      const h = bottom - top + C.RUNG_GAP;
      rungs.push({ id: m.rung.id, index, rung: m.rung, y: top, h, wy, comment: m.rung.comment || "" });
      y += h;
    });

    // Data wires: from the result pin of box `@id` to the input that names it,
    // straight when both are on the same row, else with one vertical step.
    // A wire whose source is not an earlier box of the rung shows "@id" as text.
    const links = [];
    for (const item of items) {
      if (item.kind !== "call") continue;
      for (const pin of item.inputs) {
        if (!pin.wire) continue;
        const src = items.find(i => i.kind === "call" && i.rung === item.rung && i.id === pin.wire);
        const res = src && src.x < item.x ? src.outputs.find(o => o.result) : null;
        if (!res) {
          pin.value = `@${pin.wire}`;
          continue;
        }
        const x1 = src.box.x + src.box.w;
        const x2 = pin.x;
        const mid = Math.round((Math.max(x1, res.to) + Math.min(x2, pin.from)) / 2);
        links.push({ from: src.id, to: item.id, pin: pin.name, rung: item.rung,
          points: res.y === pin.y ? [[x1, res.y], [x2, pin.y]] : [[x1, res.y], [mid, res.y], [mid, pin.y], [x2, pin.y]] });
      }
    }

    return {
      constants: C,
      width: right + 24,
      height: Math.max(y + C.TOP, 80),
      rails: { left, right, top: C.TOP, bottom: y },
      rungs, items, wires, links
    };
  }

  // Leaves and outputs of a rung in drawing order (for arrow-key selection).
  function order(layout, rungId) {
    return layout.items
      .filter(i => i.rung === rungId && i.kind !== "group" && i.kind !== "placeholder")
      .sort((a, b) => (a.x - b.x) || (a.y - b.y))
      .map(i => i.id);
  }

  return { C, layoutProject, order, measureText: tw };
});
