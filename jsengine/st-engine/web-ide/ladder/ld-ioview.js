// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// I/O view of the Ladder tab: an SVG drawing of a DIN-rail PLC built from the
// active I/O profile (terminals, channel LEDs, analog bars, status LEDs) and a
// channel table below it. ld-tab.js feeds it values from the process image;
// in the simulator, inputs can be changed here (click = toggle, Shift+click =
// push button, drag on an analog bar or use its slider).
"use strict";

(function (root) {
  const LD = root.LD;
  const { ioprofile } = LD;
  const SVG = "http://www.w3.org/2000/svg";

  const PITCH = 26;          // terminal spacing
  const MARGIN = 20;
  const GAP = 16;            // between terminal groups
  // Vertical layout (SVG units).
  const Y = {
    topStrip: 14, topLabel: 27, topScrew: 42, topCaption: 68,
    diLed: 84, aiBar: 74, aiBarH: 28, aiValue: 112,
    face: 122, faceH: 78, statusLed: 142, statusLabel: 160, rail: 152,
    doCaption: 218, doLed: 234, bottomStrip: 246, bottomScrew: 262, bottomLabel: 284
  };
  const H = 300;

  function svg(tag, attrs, parent) {
    const node = document.createElementNS(SVG, tag);
    for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key]);
    if (parent) parent.append(node);
    return node;
  }

  function text(parent, x, y, value, cls, anchor) {
    const t = svg("text", { x, y, class: cls || "", "text-anchor": anchor || "middle" }, parent);
    t.textContent = value;
    return t;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "className") node.className = attrs[key];
      else if (attrs[key] !== undefined && attrs[key] !== false) node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
    }
    for (const child of children || []) node.append(child);
    return node;
  }

  // Lays terminal groups out left to right: [{ label, terminals: [{ id, label }] }]
  function layout(groups) {
    let x = MARGIN;
    const out = [];
    groups.forEach((g, gi) => {
      if (gi > 0) x += GAP;
      const start = x;
      const terminals = g.terminals.map(t => {
        const pos = Object.assign({ x: x + PITCH / 2 }, t);
        x += PITCH;
        return pos;
      });
      out.push(Object.assign({}, g, { x0: start, x1: x, terminals }));
    });
    return { groups: out, width: x + MARGIN };
  }

  const range = list => (list.length ? `${list[0].address}–${list[list.length - 1].address}` : "");

  class IOView {
    // ctx: { profile, isSim(), value(ch), touched(name), setInput(name, value), variablesAt(ch), status }
    constructor(container, ctx) {
      this.container = container;
      this.ctx = ctx;
      this.refs = new Map();       // channel name -> { led, bar, valueText, cell, slider, group }
      this.status = {};
      this.momentary = null;
    }

    render() {
      const profile = this.ctx.profile;
      this.container.textContent = "";
      this.refs.clear();
      if (!profile) {
        this.container.append(el("p", { className: "ld-note", text: "No I/O profile loaded." }));
        return;
      }
      const channels = ioprofile.channels(profile);
      const di = channels.filter(c => c.kind === "DI");
      const ai = channels.filter(c => c.kind === "AI");
      const dout = channels.filter(c => c.kind === "DO");

      // The model is chosen in the IDE toolbar; this only names it.
      const name = el("span", { className: "ld-iomodel", text: profile.title,
        title: [profile.summary, profile.processor].filter(Boolean).join(" · ") });
      const help = el("span", { className: "ld-help", text: this.ctx.isSim()
        ? "Simulator: click an input to toggle it, Shift+click for a push button, drag an analog bar."
        : "Device: inputs show the real pins." });
      this.container.append(el("div", { className: "ld-iohead" }, [name, help]));

      this.container.append(this.drawing(profile, di, ai, dout));
      this.container.append(this.table(di, ai, dout));
      this.update();
    }

    drawing(profile, di, ai, dout) {
      const top = layout([
        { label: `DIGITAL IN  ${range(di)}`, kind: "DI", terminals: [{ label: "COM" }].concat(di.map(c => ({ ch: c, label: c.name.replace(/^DI/, "I") }))) },
        ai.length ? { label: `ANALOG IN  ${range(ai)}`, kind: "AI", terminals: [{ label: "AGND" }].concat(ai.map(c => ({ ch: c, label: c.name.replace(/^AI/, "A") }))) } : null
      ].filter(Boolean));
      const bottom = layout([
        { label: "POWER", kind: "PWR", terminals: [{ label: "L+" }, { label: "M" }] },
        { label: `DIGITAL OUT  ${range(dout)}`, kind: "DO", terminals: [{ label: "COM" }].concat(dout.map(c => ({ ch: c, label: c.name.replace(/^DO/, "Q") }))) }
      ]);
      const W = Math.max(top.width, bottom.width, 360);

      const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "plc", role: "img",
        "aria-label": `${profile.model || "PLC"} with ${di.length} digital inputs, ${dout.length} digital outputs and ${ai.length} analog inputs` });

      // DIN rail behind the housing, then the housing.
      svg("rect", { x: 0, y: Y.rail, width: W, height: 20, class: "plc-rail" }, root);
      svg("rect", { x: 6, y: 6, width: W - 12, height: H - 12, rx: 10, class: "plc-body" }, root);
      svg("rect", { x: 14, y: Y.face, width: W - 28, height: Y.faceH, rx: 6, class: "plc-face" }, root);

      // Top terminal strip with input groups.
      svg("rect", { x: 12, y: Y.topStrip, width: W - 24, height: 40, rx: 4, class: "plc-strip" }, root);
      for (const g of top.groups) {
        text(root, g.x0 + 2, Y.topCaption, g.label, "plc-caption", "start");
        for (const t of g.terminals) {
          text(root, t.x, Y.topLabel, t.label, "plc-tlabel");
          this.screw(root, t.x, Y.topScrew);
          if (t.ch && g.kind === "DI") this.digitalIn(root, t);
          if (t.ch && g.kind === "AI") this.analogIn(root, t);
        }
      }

      // Face: model name and status LEDs.
      // Product label only; the board name stays in the profile selector.
      text(root, W - 28, Y.statusLed + 10, profile.model || "PLC", "plc-model", "end");
      ["PWR", "RUN", "ERR", "COM"].forEach((name, i) => {
        const x = 36 + i * 40;
        const led = svg("circle", { cx: x, cy: Y.statusLed, r: 5, class: `led st-${name.toLowerCase()}` }, root);
        text(root, x, Y.statusLabel, name, "plc-tlabel");
        this.refs.set(`status:${name}`, { led });
      });
      for (let i = 0; i < 8; i++) {
        svg("rect", { x: 36 + i * 12, y: Y.statusLabel + 14, width: 5, height: 16, rx: 2, class: "plc-vent" }, root);
      }

      // Bottom: output LEDs over the terminal strip.
      svg("rect", { x: 12, y: Y.bottomStrip, width: W - 24, height: 46, rx: 4, class: "plc-strip" }, root);
      for (const g of bottom.groups) {
        text(root, g.x0 + 2, Y.doCaption, g.label, "plc-caption", "start");
        for (const t of g.terminals) {
          if (t.ch) this.digitalOut(root, t);
          this.screw(root, t.x, Y.bottomScrew);
          text(root, t.x, Y.bottomLabel, t.label, "plc-tlabel");
        }
      }
      return el("div", { className: "plc-wrap" }, [root]);
    }

    screw(parent, x, y) {
      svg("circle", { cx: x, cy: y, r: 7, class: "screw" }, parent);
      svg("line", { x1: x - 4, y1: y + 4, x2: x + 4, y2: y - 4, class: "screw-slot" }, parent);
    }

    tooltip(ch) {
      const vars = this.ctx.variablesAt(ch);
      const label = ioprofile.pinLabel(ch);
      const pin = label ? ` · ${label}` : "";
      const adc = ch.adc ? ` (${ch.adc})` : "";
      return `${ch.name} · ${ch.address}${pin}${adc}${vars.length ? ` · ${vars.join(", ")}` : ""}`;
    }

    digitalIn(root, t) {
      const ch = t.ch;
      const g = svg("g", { class: "ch di", "data-ch": ch.name }, root);
      svg("title", {}, g).textContent = this.tooltip(ch);
      svg("rect", { x: t.x - PITCH / 2 + 1, y: Y.topStrip, width: PITCH - 2, height: Y.diLed + 10 - Y.topStrip, class: "hit" }, g);
      const ring = svg("circle", { cx: t.x, cy: Y.diLed, r: 8.5, class: "touched" }, g);
      const led = svg("circle", { cx: t.x, cy: Y.diLed, r: 5, class: "led di" }, g);
      this.refs.set(ch.name, { ch, led, ring, group: g });
      this.makeInteractive(g, ch);
    }

    analogIn(root, t) {
      const ch = t.ch;
      const g = svg("g", { class: "ch ai", "data-ch": ch.name }, root);
      svg("title", {}, g).textContent = this.tooltip(ch);
      const top = Y.aiBar;
      const height = Y.aiBarH;
      const bg = svg("rect", { x: t.x - 6, y: top, width: 12, height, rx: 2, class: "bar-bg" }, g);
      const bar = svg("rect", { x: t.x - 6, y: top + height, width: 12, height: 0, rx: 2, class: "bar" }, g);
      const ring = svg("rect", { x: t.x - 9, y: top - 3, width: 18, height: height + 6, rx: 4, class: "touched" }, g);
      const valueText = text(g, t.x, Y.aiValue, "0", "plc-value");
      this.refs.set(ch.name, { ch, bar, ring, valueText, group: g, top, height });
      if (!this.ctx.isSim()) return;
      g.classList.add("interactive");
      const hit = svg("rect", { x: t.x - PITCH / 2 + 1, y: top - 4, width: PITCH - 2, height: height + 8, class: "hit" }, g);
      const set = event => {
        const box = bg.getBoundingClientRect();
        const f = 1 - (event.clientY - box.top) / box.height;
        const [lo, hi] = ch.raw;
        this.ctx.setInput(ch.name, Math.round(lo + Math.max(0, Math.min(1, f)) * (hi - lo)));
      };
      hit.addEventListener("pointerdown", event => {
        hit.setPointerCapture(event.pointerId);
        set(event);
      });
      hit.addEventListener("pointermove", event => { if (hit.hasPointerCapture(event.pointerId)) set(event); });
    }

    digitalOut(root, t) {
      const ch = t.ch;
      const g = svg("g", { class: "ch do", "data-ch": ch.name }, root);
      svg("title", {}, g).textContent = this.tooltip(ch);
      const led = svg("circle", { cx: t.x, cy: Y.doLed, r: 5, class: "led do" }, g);
      this.refs.set(ch.name, { ch, led, group: g });
    }

    // Click toggles; Shift+press is a push button (ON while held). Keyboard: Enter / Space.
    makeInteractive(g, ch) {
      if (!this.ctx.isSim()) return;
      g.classList.add("interactive");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "switch");
      g.addEventListener("pointerdown", event => {
        if (!event.shiftKey) return;
        event.preventDefault();
        g.setPointerCapture(event.pointerId);
        this.momentary = ch.name;
        this.ctx.setInput(ch.name, true);
      });
      const release = () => {
        if (this.momentary !== ch.name) return;
        this.momentary = null;
        this.ctx.setInput(ch.name, false);
      };
      g.addEventListener("pointerup", release);
      g.addEventListener("pointercancel", release);
      g.addEventListener("click", event => {
        if (event.shiftKey) return;
        this.ctx.setInput(ch.name, !this.ctx.value(ch));
      });
      g.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        this.ctx.setInput(ch.name, !this.ctx.value(ch));
      });
    }

    table(di, ai, dout) {
      const head = el("tr", {}, ["Ch", "Address", "Pin", "Variable", "Value"].map(t => el("th", { text: t })));
      const body = el("tbody");
      for (const ch of di.concat(ai, dout)) {
        const vars = this.ctx.variablesAt(ch);
        const tr = el("tr", { className: `k-${ch.kind.toLowerCase()}` }, [
          el("td", { text: ch.name }),
          el("td", { text: ch.address }),
          el("td", { text: ioprofile.pinLabel(ch) }),
          el("td", { className: vars.length ? "" : "muted", text: vars.length ? vars.join(", ") : "—" })
        ]);
        const cell = el("td", { className: "v" });
        const ref = this.refs.get(ch.name) || {};
        ref.cell = cell;
        if (this.ctx.isSim() && ch.kind === "DI") {
          const button = el("button", { type: "button", className: "small io-toggle", "aria-label": `${ch.name} input` });
          button.addEventListener("click", () => this.ctx.setInput(ch.name, !this.ctx.value(ch)));
          cell.append(button);
          ref.button = button;
        } else if (this.ctx.isSim() && ch.kind === "AI") {
          const slider = el("input", { type: "range", min: ch.raw[0], max: ch.raw[1], step: 1, "aria-label": `${ch.name} value` });
          const number = el("span", { className: "num" });
          slider.addEventListener("input", () => this.ctx.setInput(ch.name, Number(slider.value)));
          cell.append(slider, number);
          ref.slider = slider;
          ref.number = number;
        }
        this.refs.set(ch.name, ref);
        tr.append(cell);
        body.append(tr);
      }
      return el("div", { className: "ld-tablewrap io-table" }, [el("table", {}, [el("thead", {}, [head]), body])]);
    }

    // Redraws values and LEDs; cheap, called on every image reply.
    update() {
      for (const [name, ref] of this.refs) {
        if (name.startsWith("status:") || !ref.ch) continue;
        const value = this.ctx.value(ref.ch);
        const touched = this.ctx.touched(name);
        if (ref.ring) ref.ring.classList.toggle("on", touched);
        if (ref.ch.size === "X") {
          const on = value === true;
          if (ref.led) ref.led.classList.toggle("on", on);
          if (ref.group && ref.ch.kind === "DI") ref.group.setAttribute("aria-checked", String(on));
          if (ref.button) {
            ref.button.textContent = on ? "ON" : "OFF";
            ref.button.classList.toggle("on", on);
          } else if (ref.cell) {
            ref.cell.textContent = value === null ? "—" : on ? "ON" : "OFF";
            ref.cell.className = `v${on ? " on" : ""}`;
          }
        } else {
          const n = value === null ? 0 : value;
          const [lo, hi] = ref.ch.raw;
          const f = Math.max(0, Math.min(1, (n - lo) / (hi - lo)));
          if (ref.bar) {
            ref.bar.setAttribute("height", String(f * ref.height));
            ref.bar.setAttribute("y", String(ref.top + ref.height * (1 - f)));
          }
          if (ref.valueText) ref.valueText.textContent = value === null ? "—" : String(n);
          if (ref.slider) {
            if (document.activeElement !== ref.slider) ref.slider.value = String(n);
            ref.number.textContent = String(n);
          } else if (ref.cell) ref.cell.textContent = value === null ? "—" : String(n);
        }
      }
      this.updateStatus(this.status);
    }

    // status: { connected, state, comPulse }
    updateStatus(status) {
      this.status = status;
      const set = (name, cls) => {
        const ref = this.refs.get(`status:${name}`);
        if (ref) ref.led.setAttribute("class", `led st-${name.toLowerCase()} ${cls}`);
      };
      set("PWR", status.connected ? "on" : "");
      set("RUN", status.state === "running" ? "on" : status.state === "paused" ? "blink" : "");
      set("ERR", status.state === "error" ? "on" : "");
      set("COM", status.comPulse ? "on" : "");
    }
  }

  LD.IOView = IOView;
})(typeof self !== "undefined" ? self : this);
