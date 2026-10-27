// Draws a layout from ld-layout.js as SVG: rails, wires, contacts, coils,
// boxes, blocks, function boxes and the data wires (links) between them. Each element is a <g class="ld-el" data-id> so the editor
// can hit-test it; rungs get a background <rect class="ld-rungbg" data-rung>.
// No event handling here (ld-editor.js) and no state beyond what is passed in.
"use strict";

(function (root) {
  const LD = root.LD;
  const NS = "http://www.w3.org/2000/svg";

  function svg(tag, attrs, parent) {
    const node = document.createElementNS(NS, tag);
    for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key]);
    if (parent) parent.append(node);
    return node;
  }

  function text(parent, x, y, value, cls, anchor) {
    const t = svg("text", { x, y, class: cls || "", "text-anchor": anchor || "middle" }, parent);
    t.textContent = value;
    return t;
  }

  const line = (parent, x1, y1, x2, y2, cls) => svg("line", { x1, y1, x2, y2, class: cls || "wire" }, parent);

  // state: { selection: { id } | null, problems: Map(id -> [message]), selectedRung }
  function render(layout, state) {
    const C = layout.constants;
    const root = svg("svg", {
      class: "ld-diagram", width: layout.width, height: layout.height,
      viewBox: `0 0 ${layout.width} ${layout.height}`, role: "img", "aria-label": "Ladder diagram"
    });
    const problems = state.problems || new Map();
    const selected = state.selection ? state.selection.id : null;

    // Rung backgrounds, numbers and comments.
    for (const r of layout.rungs) {
      const bg = svg("rect", {
        x: 0, y: r.y, width: layout.width, height: r.h - 4, "data-rung": r.id,
        class: `ld-rungbg${state.selectedRung === r.id ? " selected" : ""}${problems.has(r.id) ? " bad" : ""}`
      }, root);
      if (problems.has(r.id)) svg("title", {}, bg).textContent = problems.get(r.id).join("\n");
      text(root, layout.rails.left - 10, r.wy + 4, String(r.index + 1), "ld-rungno", "end");
      if (r.comment) text(root, layout.rails.left + 8, r.y + 15, r.comment.replace(/\s*[\r\n]+\s*/g, " "), "ld-comment", "start");
    }

    // Rails.
    if (layout.rungs.length) {
      const { left, right, top, bottom } = layout.rails;
      line(root, left, top, left, bottom - C.RUNG_GAP, "rail");
      line(root, right, top, right, bottom - C.RUNG_GAP, "rail");
    }

    for (const w of layout.wires) {
      const l = line(root, w[0], w[1], w[2], w[3]);
      if (w[4]) l.setAttribute("data-pw", w[4]);       // the power it carries, for ld-live.js
    }
    for (const l of layout.links || []) {
      svg("polyline", { points: l.points.map(p => p.join(",")).join(" "), class: "wire data", "data-from": l.from, "data-to": l.to }, root);
    }

    // Groups first (only visible when selected or faulty), then elements on top.
    const ordered = layout.items.filter(i => i.kind === "group").concat(layout.items.filter(i => i.kind !== "group"));
    for (const item of ordered) {
      const g = svg("g", { class: `ld-el k-${item.kind}`, "data-id": item.id, "data-rung": item.rung }, root);
      const bad = problems.get(item.id);
      if (item.kind === "group") {
        g.setAttribute("class", `ld-group${item.id === selected ? " selected" : ""}${bad ? " bad" : ""}`);
        svg("rect", { x: item.x - 3, y: item.y + 4, width: item.w + 6, height: item.h - 4, rx: 4, class: "outline" }, g);
        if (bad) svg("title", {}, g).textContent = bad.join("\n");
        continue;
      }
      if (item.id === selected) g.classList.add("selected");
      if (bad) g.classList.add("bad");
      svg("rect", { x: item.x, y: item.y + 2, width: item.w, height: item.h - 4, rx: 4, class: "hit" }, g);
      DRAW[item.kind](g, item, C);
      const tip = describe(item);
      svg("title", {}, g).textContent = bad ? `${tip}\n\n${bad.join("\n")}` : tip;
    }
    return root;
  }

  function describe(item) {
    const n = item.node;
    switch (item.kind) {
      case "contact": return `${n.contact} contact ${n.var || "(no variable)"}${item.address ? ` at ${item.address}` : ""}`;
      case "coil": return `${n.coil} coil ${n.var || "(no variable)"}${item.address ? ` at ${item.address}` : ""}`;
      case "compare": return `compare ${n.left} ${n.compare} ${n.right}`;
      case "expr": return `ST condition:\n${n.expr}`;
      case "block": return `${n.block} ${n.instance}`;
      case "call": {
        const args = Object.keys(n.args || {}).map(k => `${k} := ${n.args[k] || "?"}`);
        return `${n.out ? `${n.out} := ` : ""}${n.call}(EN := power, ${args.join(", ")}${args.length ? ", " : ""}ENO => rung)`;
      }
      case "move": return `move ${n.move} to ${n.to}`;
      case "func": return `${n.out} := ${n.func}(${(n.args || []).join(", ")})`;
      case "execute": return `ST statements:\n${n.execute}`;
      case "placeholder": return "This rung has no output yet: select it and add a coil or box from the palette";
      default: return item.id;
    }
  }

  function contactLike(g, item, coil) {
    const cx = item.x + item.w / 2;
    const y = item.wy;
    const half = coil ? 10 : 6;
    line(g, item.x, y, cx - half, y, "wire w-in");
    line(g, cx + half, y, item.x + item.w, y, "wire w-out");
    if (coil) {
      svg("path", { d: `M${cx - 6} ${y - 12} Q${cx - 14} ${y} ${cx - 6} ${y + 12}`, class: "sym" }, g);
      svg("path", { d: `M${cx + 6} ${y - 12} Q${cx + 14} ${y} ${cx + 6} ${y + 12}`, class: "sym" }, g);
    } else {
      line(g, cx - 6, y - 12, cx - 6, y + 12, "sym");
      line(g, cx + 6, y - 12, cx + 6, y + 12, "sym");
    }
    const mode = item.mode;
    if (mode === "NC" || mode === "negated") line(g, cx - 7, y + 10, cx + 7, y - 10, "sym");
    const letter = { P: "P", N: "N", set: "S", reset: "R" }[mode];
    if (letter) text(g, cx, y + 4, letter, "ld-letter");
    text(g, cx, item.y + 14, item.label || "???", item.label ? "ld-label" : "ld-label missing");
    if (item.address) text(g, cx, item.y + item.h - 8, item.address, "ld-addr");
  }

  function textBox(g, item, C, cls) {
    const b = item.box;
    line(g, item.x, item.wy, b.x, item.wy, "wire w-in");
    line(g, b.x + b.w, item.wy, item.x + item.w, item.wy, "wire w-out");
    svg("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 3, class: `box ${cls || ""}` }, g);
    let ty = b.y + 15;
    if (item.title) {
      text(g, b.x + b.w / 2, ty, item.title, "ld-boxtitle");
      ty += C.LINE;
    }
    item.lines.forEach((l, i) => text(g, b.x + 8, ty + i * C.LINE, l, "ld-code", "start"));
  }

  const DRAW = {
    contact: (g, item) => contactLike(g, item, false),
    coil: (g, item) => contactLike(g, item, true),
    compare: (g, item, C) => textBox(g, item, C, "cmp"),
    expr: (g, item, C) => {
      textBox(g, item, C, "st");
      text(g, item.box.x, item.box.y - 4, "ST", "ld-tag", "start");
    },
    move: (g, item, C) => textBox(g, item, C),
    func: (g, item, C) => textBox(g, item, C),
    execute: (g, item, C) => textBox(g, item, C, "st"),
    unknown: (g, item, C) => textBox(g, item, C, "unknown"),
    placeholder: (g, item) => {
      line(g, item.x, item.wy, item.x + 8, item.wy);
      svg("rect", { x: item.x + 8, y: item.wy - 14, width: item.w - 16, height: 28, rx: 4, class: "box placeholder" }, g);
      text(g, item.x + item.w / 2, item.wy + 4, "+ output", "ld-help-svg");
      line(g, item.x + item.w - 8, item.wy, item.x + item.w, item.wy);
    },
    block: (g, item) => pinBox(g, item, "block"),
    call: (g, item) => pinBox(g, item, "call")
  };

  // A block or function box with its pins. Inputs fed by a data wire draw no
  // stub; the link line (drawn under the elements) reaches the pin. Every
  // operand text carries data-pin ("in:NAME" / "out:NAME", "out:" for the
  // result) so the live view can add the current value.
  function pinBox(g, item, kind) {
    const b = item.box;
    const pinText = (x, y, p, side, anchor) => {
      text(g, x, y, p.value || "", "ld-pinval", anchor).setAttribute("data-pin", `${side}:${String(p.name).toUpperCase()}`);
    };
    for (const p of item.inputs) {
      if (p.wire && !p.value) continue;
      if (p.power) line(g, item.x, p.y, b.x, p.y, "wire w-in");
      else {
        line(g, b.x - 6, p.y, b.x, p.y, "pin");
        pinText(b.x - 8, p.y + 4, p, "in", "end");
      }
    }
    for (const p of item.outputs) {
      if (p.power) line(g, b.x + b.w, p.y, item.x + item.w, p.y, "wire w-out");
      else {
        line(g, b.x + b.w, p.y, b.x + b.w + 6, p.y, "pin");
        pinText(b.x + b.w + 8, p.y + 4, p, "out", "start");
      }
    }
    if (item.inputs.length === 0) line(g, item.x, item.wy, b.x, item.wy, "wire w-in");
    if (item.outputs.length === 0) line(g, b.x + b.w, item.wy, item.x + item.w, item.wy, "wire w-out");
    svg("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 3, class: `box ${kind}${item.known ? "" : " unknown"}` }, g);
    // Pin names go on top of the box fill.
    for (const p of item.inputs) text(g, b.x + 4, p.y + 4, p.name, "ld-pin", "start");
    for (const p of item.outputs) text(g, b.x + b.w - 4, p.y + 4, p.name, "ld-pin", "end");
    text(g, b.x + b.w / 2, item.wy + 4, item.title, "ld-boxtitle");
    if (kind === "block") text(g, b.x + b.w / 2, b.y - 5, item.instance || "???", item.instance ? "ld-label" : "ld-label missing");
  }

  LD.render = render;
})(typeof self !== "undefined" ? self : this);
