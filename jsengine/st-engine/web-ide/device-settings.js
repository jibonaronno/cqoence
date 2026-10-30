// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The Device settings page: the device configuration file of the connected
// device (device-config.json, sdk/config/FORMAT.md), or offline for the model
// chosen in the toolbar (save it to the PC, load it on a device later).
// The form is checked with CQSDK.config.check, the same check the device
// makes. Commands: cfgGet, cfgSet (restart: "Apply and restart"), cfgReset.
"use strict";

(function () {
  const $ = id => document.getElementById(id);

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const key of Object.keys(attrs || {})) {
      const v = attrs[key];
      if (v === undefined || v === null || v === false) continue;
      if (key === "text") node.textContent = v;
      else if (key === "className") node.className = v;
      else if (key === "value") node.value = v;
      else if (key === "checked") node.checked = Boolean(v);
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), v);
      else node.setAttribute(key, v === true ? "" : v);
    }
    for (const c of [].concat(children || [])) if (c !== null && c !== undefined) node.append(c);
    return node;
  }

  const button = (text, onclick, title) => el("button", { type: "button", text, onclick, title });

  class DeviceSettings {
    constructor(app) {
      this.app = app;
      this.dialog = null;
      this.waiting = null;          // { evt, resolve } for one device answer
      app.on(message => this.onMessage(message));
      const anchor = $("deviceUrl");
      this.openButton = button("Device…", () => this.open(), "Device settings: network, serial ports, Modbus slave, expansion modules");
      this.openButton.id = "deviceSettings";
      anchor.after(this.openButton);
    }

    onMessage(message) {
      if (!this.waiting) return;
      const w = this.waiting;
      if (message.evt === w.evt || (message.evt === "error" && message.cmd === w.cmd)) {
        this.waiting = null;
        w.resolve(message);
      }
    }

    // One command to the device and its answer (or null after 4 s).
    ask(message, evt) {
      return new Promise(resolve => {
        const timer = setTimeout(() => { this.waiting = null; resolve(null); }, 4000);
        this.waiting = { evt, cmd: message.cmd, resolve: m => { clearTimeout(timer); resolve(m); } };
        this.app.send(message);
      });
    }

    online() {
      return this.app.connected && this.app.target === "ws";
    }

    // The model's profile: the connected device's, else the toolbar's.
    profile() {
      const info = this.app.deviceInfo;
      const id = info && info.board && info.board.profile ? info.board.profile : $("hwModel").value;
      return (window.LD && LD.ioprofile && LD.ioprofile.find(id)) || (info && info.board) || null;
    }

    async open() {
      const profile = this.profile();
      if (!profile) {
        this.app.console.log("Device settings: choose a hardware model first.", "warn");
        return;
      }
      let answer = null;
      if (this.online()) {
        answer = await this.ask({ cmd: "cfgGet" }, "config");
        if (!answer || answer.evt === "error") {
          this.app.console.log("Device settings: this device does not answer cfgGet (older firmware); editing offline.", "warn");
          answer = null;
        }
      }
      const config = answer ? answer.config : CQSDK.config.defaults(profile);
      this.show(profile, JSON.parse(JSON.stringify(config)), answer);
    }

    show(profile, cfg, answer) {
      if (this.dialog) this.dialog.close();
      const online = Boolean(answer);
      this.loadedUsb = ((cfg.interfaces || []).find(i => i.name === "USB0") || {}).ip || null;
      const body = el("div", { className: "cfg-body" });
      const status = el("div", { className: "cfg-status" });
      const d = el("dialog", { className: "ld-dialog cfg-dialog" }, [
        el("h3", { text: `Device settings: ${profile.title || profile.profile}` }),
        el("p", { className: "ld-help", text: online
          ? `The device's configuration (device-config.json, format ${answer.version}). Source: ${answer.source}` +
            `${answer.restartNeeded ? ". Network changes are waiting for a restart." : "."}`
          : "Not connected to a device: these are the model's defaults. Edit them, save them to the PC, and load the file on a device later." }),
        body, status,
        el("div", { className: "ld-dialogbuttons" }, [
          online ? button("Reset to factory…", () => this.reset(), "Delete the device's configuration file and the NVRAM copy") : null,
          button("Load from PC…", () => this.loadFromPc(profile)),
          button("Save to PC…", () => this.saveToPc(profile)),
          online ? button("Save", () => this.save(profile, false)) : null,
          online && answer.restartSupported ? button("Apply and restart", () => this.save(profile, true),
            "Save, then restart the device so the network settings take effect") : null,
          button("Close", () => d.close())
        ])
      ]);
      d.addEventListener("close", () => { d.remove(); if (this.dialog === d) this.dialog = null; });
      document.body.append(d);
      this.dialog = d;
      this.cfg = cfg;
      this.body = body;
      this.status = status;
      this.render(profile);
      if (answer && answer.errors && answer.errors.length) {
        this.showErrors("The device's file has errors and is not applied:", answer.errors);
      }
      d.showModal();
    }

    showErrors(title, errors) {
      this.status.textContent = "";
      this.status.className = "cfg-status error";
      this.status.append(el("p", { text: title }), el("ul", {}, errors.map(e => el("li", { text: `${e.path || "(file)"}: ${e.msg}` }))));
    }

    note(text, level) {
      this.status.className = `cfg-status ${level || ""}`;
      this.status.textContent = text;
    }

    // ----------------------------------------------------------- the form

    render(profile) {
      const cfg = this.cfg;
      const body = this.body;
      body.textContent = "";
      const field = (label, input, hint) => el("label", { className: "cfg-field", title: hint }, [el("span", { text: label }), input]);
      const text = (obj, key, attrs) => el("input", Object.assign({ type: "text", value: obj[key] === undefined ? "" : String(obj[key]), spellcheck: "false",
        onchange: e => { const v = e.target.value.trim(); if (v === "") delete obj[key]; else obj[key] = v; } }, attrs || {}));
      const num = (obj, key, attrs) => el("input", Object.assign({ type: "number", value: obj[key] === undefined ? "" : String(obj[key]),
        onchange: e => { const v = e.target.value; if (v === "") delete obj[key]; else obj[key] = Number(v); } }, attrs || {}));
      const check = (obj, key) => el("input", { type: "checkbox", checked: obj[key] !== false, onchange: e => { obj[key] = e.target.checked; } });
      const select = (obj, key, options) => {
        const list = obj[key] !== undefined && options.map(String).indexOf(String(obj[key])) < 0 ? options.concat([obj[key]]) : options;
        return el("select", { onchange: e => { const v = e.target.value; obj[key] = /^\d+$/.test(v) ? Number(v) : v; } },
          list.map(o => el("option", { value: String(o), text: String(o), selected: String(obj[key]) === String(o) ? "selected" : null })));
      };

      cfg.device = cfg.device || {};
      body.append(el("h4", { text: "Device" }),
        el("div", { className: "cfg-row" }, [field("Name", text(cfg.device, "name", { maxlength: 64 })),
          field("Location", text(cfg.device, "location", { maxlength: 64 }))]));

      const links = {};
      for (const i of profile.interfaces || []) links[i.name] = i.link;
      if ((cfg.interfaces || []).length) {
        body.append(el("h4", { text: "Network interfaces" }));
        for (const i of cfg.interfaces) {
          const wifi = links[i.name] === "wifi";
          const pass = text(i, "password", { type: "password", maxlength: 64, autocomplete: "off" });
          body.append(el("div", { className: "cfg-row" }, [
            el("strong", { className: "cfg-name", text: i.name }),
            field("On", check(i, "enabled")),
            field("Mode", select(i, "mode", ["static", "dhcp"])),
            field("Address", text(i, "ip", { placeholder: "192.168.1.10", size: 14 })),
            field("Prefix", num(i, "prefix", { min: 0, max: 32, style: "width:5em" }), "24 = netmask 255.255.255.0"),
            field("Gateway", text(i, "gateway", { size: 14 })),
            field("DNS", el("input", { type: "text", size: 20, value: (i.dns || []).join(", "), spellcheck: "false",
              onchange: e => { const v = e.target.value.split(/[,\s]+/).filter(Boolean); if (v.length) i.dns = v; else delete i.dns; } })),
            wifi ? field("Role", select(i, "role", ["station", "access-point"])) : null,
            wifi ? field("Network (SSID)", text(i, "ssid", { maxlength: 32 })) : null,
            wifi ? field("Password", pass) : null,
            wifi ? button("show", e => { pass.type = pass.type === "password" ? "text" : "password"; e.target.textContent = pass.type === "password" ? "show" : "hide"; }) : null
          ]));
        }
        body.append(el("p", { className: "ld-help", text: "Network settings take effect at the next power-up or with Apply and restart. " +
          "USB0 has no DHCP server: after changing its address, give the PC's USB network adapter an address in the new network and change the IDE's device address." }));
      }

      const ports = profile.serialPorts || [];
      if ((cfg.serial || []).length) {
        body.append(el("h4", { text: "Serial ports" }));
        for (const s of cfg.serial) {
          const p = ports.find(x => x.name === s.name) || {};
          body.append(el("div", { className: "cfg-row" }, [
            el("strong", { className: "cfg-name", text: s.name }),
            p.console ? field("Used by", select(s, "role", ["plc", "console"]), "plc: programs may use it (FB_UART_PORT), the log stops meanwhile; console: kept for the log") : null,
            field("Baud", select(s, "baud", [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600])),
            field("Data bits", select(s, "dataBits", [7, 8])),
            field("Parity", select(s, "parity", ["none", "even", "odd"])),
            field("Stop bits", select(s, "stopBits", [1, 2])),
            p.rs485 ? el("span", { className: "ld-help", text: "RS-485" }) : null
          ]));
        }
      }

      cfg.modbus = cfg.modbus || {};
      const slave = cfg.modbus.slave = cfg.modbus.slave || { tcp: {}, rtu: {} };
      slave.tcp = slave.tcp || {};
      slave.rtu = slave.rtu || {};
      body.append(el("h4", { text: "Modbus slave (used from step S7)" }),
        el("div", { className: "cfg-row" }, [
          field("On", check(slave, "enabled")),
          field("Slave ID", num(slave, "unitId", { min: 1, max: 247, style: "width:5em" })),
          field("TCP", check(slave.tcp, "enabled")),
          field("TCP port", num(slave.tcp, "port", { min: 1, max: 65535, style: "width:6em" })),
          field("RTU", check(slave.rtu, "enabled")),
          ports.length ? field("RTU port", select(slave.rtu, "serial", [""].concat(ports.map(p => p.name)))) : null
        ]));

      cfg.expansions = cfg.expansions || [];
      const table = el("table", { className: "cfg-table" }, [el("thead", {}, el("tr", {},
        ["Name", "Kind", "IP address", "Port", "Protocol", "Unit ID", ""].map(h => el("th", { text: h }))))]);
      const rows = el("tbody");
      cfg.expansions.forEach((x, k) => {
        rows.append(el("tr", {}, [
          el("td", {}, text(x, "name", { size: 10, maxlength: 32 })),
          el("td", {}, select(x, "kind", ["io", "sensor", "console", "hmi", "other"])),
          el("td", {}, text(x, "ip", { size: 13 })),
          el("td", {}, num(x, "port", { min: 1, max: 65535, style: "width:6em" })),
          el("td", {}, text(x, "protocol", { size: 10 })),
          el("td", {}, num(x, "unitId", { min: 1, max: 247, style: "width:5em" })),
          el("td", {}, button("Remove", () => { cfg.expansions.splice(k, 1); this.render(profile); }))
        ]));
      });
      table.append(rows);
      body.append(el("h4", { text: "Expansion modules (a list in format 1.0; used from step S7)" }), table,
        button("+ Module", () => { cfg.expansions.push({ name: `Module${cfg.expansions.length + 1}`, kind: "io" }); this.render(profile); }));
    }

    // The form as a device-config.json document.
    collected() {
      const cfg = JSON.parse(JSON.stringify(this.cfg));
      cfg.format = CQSDK.config.FORMAT;
      if (!cfg.version) cfg.version = CQSDK.config.VERSION;
      return cfg;
    }

    // ------------------------------------------------------------ actions

    async save(profile, restart) {
      const doc = this.collected();
      const r = CQSDK.config.check(doc, profile);
      if (!r.ok) {
        this.showErrors("Not saved: please correct these first.", r.errors);
        return;
      }
      const usb = (r.config.interfaces || []).find(i => i.name === "USB0");
      const usbChanged = usb && this.loadedUsb && usb.ip !== this.loadedUsb;
      if (usbChanged && !window.confirm(`USB0 changes from ${this.loadedUsb} to ${usb.ip}. After the restart the IDE must connect to ` +
        `ws://${usb.ip}/ws, and the PC's USB network adapter needs an address in that network. Continue?`)) return;
      this.note("Saving…");
      const answer = await this.ask({ cmd: "cfgSet", config: doc, restart }, "configSaved");
      if (!answer) { this.note("The device did not answer.", "error"); return; }
      if (answer.evt === "error") { this.showErrors(answer.msg, answer.errors || []); return; }
      if (answer.restarting) {
        this.app.console.log("Device settings saved; the device restarts now.", "warn");
        if (usbChanged && $("deviceUrl").value.indexOf(this.loadedUsb) >= 0) {
          $("deviceUrl").value = `ws://${usb.ip}/ws`;
          this.app.console.log(`The device's address is now ${usb.ip}: set your PC's USB network adapter, then choose Target Device again.`, "warn");
        }
        this.dialog.close();
        return;
      }
      this.loadedUsb = usb ? usb.ip : this.loadedUsb;
      this.note(answer.restartNeeded ? "Saved. Network changes take effect after a restart (Apply and restart, or power the device off and on)."
        : "Saved.", answer.restartNeeded ? "warn" : "ok");
      this.app.console.log(`Device settings saved${answer.restartNeeded ? "; network changes wait for a restart" : ""}.`, "ok");
    }

    async reset() {
      if (!window.confirm("Delete the device's configuration and go back to the factory settings? Network settings return to the board's defaults after a restart.")) return;
      const answer = await this.ask({ cmd: "cfgReset" }, "configSaved");
      if (!answer || answer.evt === "error") { this.note(answer ? answer.msg : "The device did not answer.", "error"); return; }
      this.app.console.log("Device settings: back to the factory settings.", "warn");
      this.dialog.close();
      this.open();
    }

    saveToPc(profile) {
      const withPasswords = window.confirm("Include the Wi-Fi password in the file?\n\nOK: include it. Cancel: leave it out.");
      const doc = this.collected();
      const r = CQSDK.config.check(doc, profile);
      if (!r.ok) {
        this.showErrors("The form has errors; saved anyway so you can fix it later:", r.errors);
      }
      const out = withPasswords ? doc : CQSDK.config.withoutSecrets(doc);
      const blob = new Blob([JSON.stringify(out, null, 2) + "\n"], { type: "application/json" });
      const a = el("a", { href: URL.createObjectURL(blob), download: `device-config-${profile.profile}.json` });
      document.body.append(a);
      a.click();
      a.remove();
    }

    loadFromPc(profile) {
      const input = el("input", { type: "file", accept: ".json,application/json" });
      input.addEventListener("change", () => {
        const file = input.files[0];
        if (!file) return;
        file.text().then(text => {
          let doc;
          try {
            doc = JSON.parse(text);
          } catch (error) {
            this.showErrors("Not a JSON file:", [{ path: file.name, msg: error.message }]);
            return;
          }
          const r = CQSDK.config.check(doc, profile);
          if (!r.ok) {
            this.showErrors(`${file.name} does not fit this model:`, r.errors);
            return;
          }
          this.cfg = r.config;
          this.render(profile);
          this.note(`Loaded ${file.name}. ${this.online() ? "Save to send it to the device." : ""}`, "ok");
        });
      });
      input.click();
    }
  }

  function start() {
    if (!window.ideApp || !window.CQSDK || !CQSDK.config) return;
    window.deviceSettings = new DeviceSettings(window.ideApp);
  }

  // ide.js makes window.ideApp in a window DOMContentLoaded listener; this one runs after it.
  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", start);
  else start();
})();
