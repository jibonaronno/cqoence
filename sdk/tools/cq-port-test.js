// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// cq-port-test: the port conformance kit. It talks to a CQOENCE device over
// the IDE protocol (WebSocket) and checks what every port must do the same
// way: it reports its model, compiles, runs and stops, keeps time, pauses
// timers while stopped, keeps the process image, stores files (with
// non-ASCII text), and drives its outputs safe on STOP and on a PLC error.
//
//   node sdk/tools/cq-port-test.js --url ws://192.168.20.1/ws [--loopback DO0=DI0 ...] [--uart UART0]
//   node sdk/tools/cq-port-test.js --pc sdk/ports/posix/build/hlpd-v1/cq-plc [--http 18090]
//
// --pc starts the PC port itself (its UARTs in loopback) and also checks the
// I/O through its simulated pins and FB_UART_PORT on every UART. On a real
// board, --loopback DO0=DI0 checks I/O through a wire from an output to an
// input, and --uart UART0 checks FB_UART_PORT through a wire from the port's
// TX to its RX. FB_ADC_READ is checked on every device with analog inputs.
// Needs Node.js 22 or newer (WebSocket).
// Exit code 0 when every check passes.

"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const BOARDS = path.join(__dirname, "..", "boards");

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

class Device {
  constructor(url) {
    this.url = url;
    this.events = [];
    this.waiters = [];
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(`cannot connect to ${this.url}`));
      this.ws.onmessage = m => {
        const event = JSON.parse(String(m.data));
        this.events.push(event);
        for (const w of this.waiters.slice()) {
          if (w.match(event)) {
            this.waiters.splice(this.waiters.indexOf(w), 1);
            w.resolve(event);
          }
        }
      };
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  // The next event matching pred (events before this call do not count).
  next(pred, ms = 3000, what = "an answer") {
    return new Promise((resolve, reject) => {
      const w = { match: pred, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) {
          this.waiters.splice(i, 1);
          reject(new Error(`no ${what} within ${ms} ms`));
        }
      }, ms);
    });
  }

  async ask(message, pred, what) {
    const answer = this.next(e => pred(e) || (e.evt === "error" && e.cmd === message.cmd), 3000, what);
    this.send(message);
    const event = await answer;
    if (event.evt === "error" && !pred(event)) throw Object.assign(new Error(`${message.cmd}: ${event.msg}`), { code: event.code });
    return event;
  }

  async load(src) {
    const r = await this.ask({ cmd: "load", src }, e => e.evt === "compiled", "compile result");
    if (!r.ok) throw new Error(`compile failed: ${r.errors.map(e => `${e.line}: ${e.msg}`).join("; ")}`);
    return r;
  }

  async run() {
    await this.ask({ cmd: "run" }, e => e.evt === "running", "running");
  }

  async stop() {
    await this.ask({ cmd: "stop" }, e => e.evt === "stopped", "stopped");
  }

  async words(area, start, count) {
    const r = await this.ask({ cmd: "imgRead", area, start, count }, e => e.evt === "image" && e.area === area && e.start === start, "image");
    return r.words;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

// The PC port, started by the kit: inputs through its console, outputs from its "OUT" lines.
class PcPort {
  constructor(exe, port) {
    this.exe = exe;
    this.port = port;
    this.lines = [];
    this.data = fs.mkdtempSync(path.join(os.tmpdir(), "cq-port-test-"));
  }

  start() {
    return new Promise((resolve, reject) => {
      this.proc = spawn(this.exe, ["--http", String(this.port), "--data", this.data, "--uart-loopback"],
        { stdio: ["pipe", "pipe", "pipe"] });
      let log = "";
      const timer = setTimeout(() => reject(new Error(`the PC port did not start:\n${log}`)), 8000);
      const onData = chunk => {
        log += chunk;
        for (const line of String(chunk).split("\n")) if (line.trim()) this.lines.push(line.trim());
        if (/PLC ready/.test(log)) { clearTimeout(timer); resolve(); }
        if (/start failed|PLC runtime not available/.test(log)) { clearTimeout(timer); reject(new Error(log)); }
      };
      this.proc.stdout.on("data", onData);
      this.proc.stderr.on("data", onData);
      this.proc.on("exit", code => { clearTimeout(timer); if (code) reject(new Error(`the PC port exited (${code}):\n${log}`)); });
    });
  }

  setInput(name, value) {
    this.proc.stdin.write(`${name}=${value}\n`);
  }

  // Waits for an "OUT NAME=VALUE" line printed after `since` lines.
  async output(name, value, since, ms = 2000) {
    const want = `OUT ${name}=${value}`;
    for (let t = 0; t < ms; t += 20) {
      if (this.lines.slice(since).includes(want)) return true;
      await wait(20);
    }
    throw new Error(`expected "${want}" from the PC port`);
  }

  stop() {
    if (this.proc) this.proc.kill();
    fs.rmSync(this.data, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const args = { loopback: [], uarts: [], http: 18090 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") args.url = argv[++i];
    else if (a === "--pc") args.pc = argv[++i];
    else if (a === "--http") args.http = Number(argv[++i]);
    else if (a === "--loopback") {
      const [out, input] = String(argv[++i]).split("=");
      args.loopback.push({ out, input });
    } else if (a === "--uart") args.uarts.push(String(argv[++i]));
    else if (a === "--help" || a === "-h") args.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return args;
}

function channel(board, name) {
  for (const key of ["digitalInputs", "digitalOutputs", "analogInputs"]) {
    const c = (board[key] || []).find(ch => ch.name === name);
    if (c) return c;
  }
  return null;
}

// Bit of a %IX / %QX address in the words imgRead returns (16-bit, low byte first).
function bitOf(words, address, start) {
  const m = /^%[IQ]X(\d+)\.(\d)$/.exec(address);
  const byte = Number(m[1]);
  const word = words[(byte >> 1) - start];
  return Boolean((word >> ((byte % 2) * 8 + Number(m[2]))) & 1);
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help || (!args.url && !args.pc)) {
    console.log("usage: cq-port-test.js --url ws://HOST/ws [--loopback DO0=DI0 ...] [--uart UART0 ...] | --pc PATH/cq-plc [--http PORT]");
    return args.help ? 0 : 2;
  }
  if (typeof WebSocket !== "function") {
    console.error("cq-port-test needs Node.js 22 or newer (global WebSocket)");
    return 2;
  }

  let pc = null;
  const results = [];
  const check = async (name, fn) => {
    try {
      const note = await fn();
      results.push(true);
      console.log(`ok - ${name}${note ? ` (${note})` : ""}`);
    } catch (error) {
      results.push(false);
      console.log(`not ok - ${name}: ${error.message}`);
    }
  };

  if (args.pc) {
    pc = new PcPort(args.pc, args.http);
    await pc.start();
    args.url = `ws://127.0.0.1:${args.http}/ws`;
  }
  const dev = new Device(args.url);
  let board = null;
  let peripherals = [];
  try {
    await dev.open();

    await check("reports its device and hardware model (info)", async () => {
      const info = await dev.ask({ cmd: "info" }, e => e.evt === "info", "info");
      if (!info.device || info.device.abi !== 1) throw new Error(`device ABI ${info.device && info.device.abi}, expected 1`);
      if (!info.board || !info.board.profile) throw new Error("no board in the answer");
      board = info.board;
      peripherals = info.peripherals || [];
      const known = fs.existsSync(path.join(BOARDS, board.profile, "board.json"));
      return `${board.title}, port ${info.device.port}, last reset: ${info.device.resetReason || "?"}` +
        `${known ? "" : "; not a model of sdk/boards"}`;
    });

    await check("reports a compile error with its line", async () => {
      const r = await dev.ask({ cmd: "load", src: "VAR a : INT; END_VAR\na := ;" }, e => e.evt === "compiled", "compile result");
      if (r.ok || !r.errors.length || r.errors[0].line !== 2) throw new Error(JSON.stringify(r.errors));
    });

    await check("runs scan cycles at the configured rate and stops", async () => {
      await dev.load("VAR n AT %MW0 : INT; END_VAR n := n + 1;");
      await dev.run();
      await wait(1000);
      await dev.stop();
      const [n] = await dev.words("M", 0, 1);
      if (n < 7 || n > 13) throw new Error(`${n} cycles in 1 s, expected about 10 (100 ms cycle)`);
      return `${n} cycles in 1 s`;
    });

    await check("TON keeps time, and pauses while the PLC is stopped", async () => {
      await dev.load("VAR t : TON; q AT %MX0.0 : BOOL; END_VAR t(IN := TRUE, PT := T#800ms); q := t.Q;");
      await dev.run();
      await wait(400);
      await dev.stop();
      await wait(900);                                    // stopped: must not count
      await dev.run();
      await wait(150);
      const early = (await dev.words("M", 0, 1))[0] & 1;
      await wait(600);
      const late = (await dev.words("M", 0, 1))[0] & 1;
      await dev.stop();
      if (early) throw new Error("Q came on early: the time stopped was counted");
      if (!late) throw new Error("Q did not come on after 800 ms of running");
    });

    await check("keeps the process image (imgWrite / imgRead)", async () => {
      dev.send({ cmd: "imgWrite", area: "M", start: 10, words: [1234, 65535, 0] });
      const words = await dev.words("M", 10, 3);
      if (words.join() !== "1234,65535,0") throw new Error(`read back ${words}`);
    });

    await check("stores files, with non-ASCII text over 255 bytes", async () => {
      const info = await dev.ask({ cmd: "fsInfo" }, e => e.evt === "fsInfo" || (e.evt === "error" && e.cmd === "fsInfo"), "fsInfo");
      if (info.evt === "error") {
        if (info.code === "ENODEV") return "skipped: this device has no file store";
        throw new Error(info.msg);
      }
      const text = "PLC ফাইল পরীক্ষা ✓ 😀 ".repeat(40);
      await dev.ask({ cmd: "fsWrite", name: "porttest.txt", offset: 0, data: text, last: true }, e => e.evt === "fsWritten" && e.last, "fsWritten");
      const r = await dev.ask({ cmd: "fsRead", name: "porttest.txt", offset: 0 }, e => e.evt === "fsData", "fsData");
      await dev.ask({ cmd: "fsRemove", name: "porttest.txt" }, e => e.evt === "fsRemoved", "fsRemoved");
      if (r.data !== text) throw new Error(`read back ${r.data.length} characters, wrote ${text.length}`);
      return `${Buffer.byteLength(text)} bytes`;
    });

    const di = board && (board.digitalInputs || [])[0];
    const dout = board && (board.digitalOutputs || [])[0];
    if (pc && di && dout) {
      await check(`I/O: ${di.name} drives ${dout.name} through the program; STOP drives it safe`, async () => {
        await dev.load(`VAR x AT ${di.address} : BOOL; y AT ${dout.address} : BOOL; END_VAR y := x;`);
        await dev.run();
        let since = pc.lines.length;
        pc.setInput(di.name, 1);
        await pc.output(dout.name, 1, since);
        const words = await dev.words("I", 0, 1);
        if (!bitOf(words, di.address, 0)) throw new Error(`${di.address} does not show the input`);
        since = pc.lines.length;
        await dev.stop();
        await pc.output(dout.name, 0, since);
        pc.setInput(di.name, 0);
      });

      await check(`a PLC error drives ${dout.name} safe`, async () => {
        await dev.load(`VAR y AT ${dout.address} : BOOL; n, d : INT; END_VAR y := TRUE; n := n + 1; IF n > 3 THEN n := 10 / d; END_IF;`);
        const since = pc.lines.length;
        const failed = dev.next(e => e.evt === "error" && !e.cmd, 3000, "a PLC error");
        await dev.run();
        await pc.output(dout.name, 1, since);
        await failed;
        await pc.output(dout.name, 0, since);
      });
    }

    await check("device configuration: cfgGet, cfgSet keeps it, info shows it", async () => {
      const got = await dev.ask({ cmd: "cfgGet" }, e => e.evt === "config", "config");
      if (got.version !== "1.0") throw new Error(`format version ${got.version}, expected 1.0`);
      const before = got.config;
      // Change only the device's location, so the network stays as it is.
      const changed = JSON.parse(JSON.stringify(before));
      changed.device = Object.assign({}, changed.device, { location: "cq-port-test" });
      const saved = await dev.ask({ cmd: "cfgSet", config: changed }, e => e.evt === "configSaved", "configSaved");
      const info = await dev.ask({ cmd: "info" }, e => e.evt === "info", "info");
      const after = await dev.ask({ cmd: "cfgGet" }, e => e.evt === "config", "config");
      if (got.source === "file") await dev.ask({ cmd: "cfgSet", config: before }, e => e.evt === "configSaved", "configSaved");
      else await dev.ask({ cmd: "cfgReset" }, e => e.evt === "configSaved", "configSaved");
      if (!info.config || info.config.location !== "cq-port-test") throw new Error("info does not show the saved location");
      if (after.source !== "file" || after.config.device.location !== "cq-port-test") throw new Error("cfgGet does not return the saved file");
      const bad = await dev.ask({ cmd: "cfgSet", config: { format: "cq-device-config", version: "1.0", interfaces: [{ name: "NOPE0" }] } },
        e => e.evt === "error" && e.cmd === "cfgSet", "the refusal").catch(err => err);
      if (!bad.errors || bad.errors[0].path !== "interfaces[0].name") throw new Error("a bad file was not refused with its path");
      return `source ${got.source}${saved.restartNeeded ? ", a restart is pending" : ""}`;
    });

    const ai = board && (board.analogInputs || [])[0];
    if (ai) {
      await check(`FB_ADC_READ reads ${ai.name} like its %IW word`, async () => {
        if (pc) pc.setInput(ai.name, 1234);
        await dev.load(`VAR a : FB_ADC_READ; w AT ${ai.address} : INT; raw AT %MW20 : INT; img AT %MW21 : INT;
          ok AT %MX44.0 : BOOL; END_VAR a(CH := 0, SCALE_GAIN := 1.0); raw := DINT_TO_INT(a.RAW); img := w; ok := a.OK;`);
        await dev.run();
        await wait(400);
        await dev.stop();
        const [raw, img, flags] = await dev.words("M", 20, 3);
        if (!(flags & 1)) throw new Error("OK is FALSE");
        if (pc && raw !== 1234) throw new Error(`RAW ${raw}, expected 1234 (set on the PC port)`);
        if (Math.abs(raw - img) > 40) throw new Error(`RAW ${raw}, the %IW word ${img}`);
        return `RAW ${raw}`;
      });
    }

    const uarts = pc ? peripherals.filter(p => p.kind === "uart" && p.available).map(p => p.name) : args.uarts;
    for (const name of uarts) {
      await check(`FB_UART_PORT ${name}: sends, receives its own text (TX wired to RX), EN = FALSE frees the port`, async () => {
        const text = `cq-port-test ${name} 0123456789`;
        await dev.load(`VAR u, v : FB_UART_PORT; go, run : BOOL; acc : STRING;
            rx AT %MX46.0 : BOOL; done AT %MX46.1 : BOOL; busy AT %MX46.2 : BOOL; took AT %MX46.3 : BOOL;
            err AT %MW24 : UINT; n AT %MW25 : INT; END_VAR
          n := n + 1; go := n > 2; run := n < 12;
          u(EN := run, PORT := '${name}', BAUD := 115200, TX := '${text}', TX_TRIG := go);
          IF u.RX_RDY THEN acc := CONCAT(acc, u.RX); END_IF;
          v(EN := TRUE, PORT := '${name}');
          IF n = 6 THEN busy := v.ERR = 4; END_IF;
          IF n > 14 THEN took := v.OK; END_IF;
          IF u.TX_DONE THEN done := TRUE; END_IF;
          rx := acc = '${text}'; err := u.ERR;`);
        await dev.run();
        await wait(2200);
        await dev.stop();
        const [flags, err] = await dev.words("M", 23, 2);       // %MX46.x is the low byte of %MW23
        const bits = flags & 0xFF;
        if (err) throw new Error(`ERR ${err}`);
        if (!(bits & 1)) throw new Error("RX did not bring back the text sent");
        if (!(bits & 2)) throw new Error("no TX_DONE");
        if (!(bits & 4)) throw new Error("a second block on the port did not get ERR 4");
        if (!(bits & 8)) throw new Error("the port was not freed by EN = FALSE");
      });
    }

    const rgb = peripherals.find(p => p.kind === "rgbled" && p.available);
    if (rgb) {
      await check(`FB_RGB_LED ${rgb.name}: sets a colour, EN = FALSE and STOP switch it off`, async () => {
        const since = pc ? pc.lines.length : 0;
        await dev.load(`VAR led : FB_RGB_LED; n : INT; ok AT %MX48.0 : BOOL; err AT %MW25 : UINT; END_VAR
          n := n + 1; led(EN := n < 6, LED := '${rgb.name}', R := 255, G := 0, B := 0); IF n = 3 THEN ok := led.OK; err := led.ERR; END_IF;`);
        await dev.run();
        await wait(1000);
        const [flags] = await dev.words("M", 24, 1);
        const [err] = await dev.words("M", 25, 1);
        await dev.stop();
        if (!(flags & 1)) throw new Error(`OK is FALSE (ERR ${err})`);
        if (pc) {
          const lines = pc.lines.slice(since);
          const red = lines.indexOf(`RGB ${rgb.name}=#FF0000`);
          if (red < 0) throw new Error("the PC port did not show the red colour");
          if (lines.indexOf(`RGB ${rgb.name}=#000000`, red) < 0) throw new Error("EN = FALSE did not switch it off");
        }
        return pc ? "red, then off" : "look at the LED: red for about half a second";
      });
    }

    for (const { out, input } of args.loopback) {
      await check(`loopback ${out} -> ${input}`, async () => {
        const o = board && channel(board, out);
        const i = board && channel(board, input);
        if (!o || !i) throw new Error("unknown channel name");
        for (const value of [true, false]) {
          await dev.load(`VAR y AT ${o.address} : BOOL; END_VAR y := ${value ? "TRUE" : "FALSE"};`);
          await dev.run();
          await wait(300);
          const words = await dev.words("I", 0, 2);
          await dev.stop();
          if (bitOf(words, i.address, 0) !== value) throw new Error(`${input} reads ${!value} with ${out} ${value}`);
        }
      });
    }
  } finally {
    dev.close();
    if (pc) pc.stop();
  }

  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { main };
