// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// The board files (sdk/boards/*/board.json) and their generator
// (sdk/tools/cq-board.js). Run by jsengine/st-engine/test/sdk.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const tool = require("../../tools/cq-board");

const entries = tool.loadBoards();
const board = id => JSON.parse(JSON.stringify(entries.find(e => e.board.board === id).board));
const errorsOf = b => tool.check(b).errors.map(e => `${e.path}: ${e.message}`);

test("every board file is valid", () => {
  assert.deepEqual(entries.map(e => e.board.board), ["hlpd-v1", "hlpd-v2", "hlpd-v3", "hlpd-v4", "hlpd-v5"]);
  for (const e of entries) assert.deepEqual(e.errors, [], e.dir);
});

test("generated files are up to date (run node sdk/tools/cq-board.js)", () => {
  const files = tool.outputs(entries);
  for (const file of Object.keys(files)) {
    assert.ok(fs.existsSync(file), `missing ${file}: run node sdk/tools/cq-board.js`);
    assert.equal(fs.readFileSync(file, "utf8"), files[file], `${file} is out of date: run node sdk/tools/cq-board.js`);
  }
  // Planned models get only their IDE entry.
  assert.equal(Object.keys(files).filter(f => f.includes("hlpd-v3")).length, 0);
});

test("the checker catches wiring mistakes", () => {
  const b = board("hlpd-v1");
  b.digitalInputs[1].pin = "GPIO8";                    // used twice
  b.digitalInputs[2].pin = "GPIO19";                   // reserved (USB)
  b.digitalInputs[3].pin = "GPIO23";                   // does not exist on the ESP32-S3
  b.digitalOutputs[0].address = "%QX0.1";              // overlaps DO1
  b.analogInputs[0].adc = "ADC1_CH5";                  // GPIO1 is ADC1_CH0
  b.analogInputs[1].address = "%IW3";                  // fine
  b.analogInputs[2].address = "%IX4.0";                // not a word
  b.digitalOutputs[1].safe = "off";
  assert.deepEqual(errorsOf(b), [
    "digitalInputs[1].pin: GPIO8 is also used by DI0 (%IX0.0)",
    "digitalInputs[2].pin: GPIO19 is reserved: Native USB (D− / D+)",
    'digitalInputs[3].pin: "GPIO23" is not a ESP32-S3 pin',
    "digitalOutputs[1].address: %QX0.1 overlaps DO0 (%QX0.1)",
    "digitalOutputs[1].safe: must be true or false",
    "analogInputs[0].adc: ADC1_CH5 is GPIO6, not GPIO1",
    "analogInputs[2].address: AI channels need %IW addresses"
  ]);
});

test("the checker catches bus and expander mistakes", () => {
  const b = board("hlpd-v2");
  b.digitalInputs[0].pin = "P20";                      // TCA9555 has P00..P17
  b.digitalInputs[1].pin = "P00";                      // free again: DI0 is now invalid
  b.digitalInputs[2].pin = "P00";                      // used by DI1
  b.digitalOutputs[0].expander = "RTC";                // not an expander
  b.peripherals[2].address = 32;                       // EXP_DO at the address of EXP_DI
  b.peripherals[8].fd = true;
  b.peripherals[7].fd = true;                          // CAN1 is the TWAI: no CAN FD
  delete b.network[2].cs;                              // W5500 without chip select
  b.peripherals.push({ name: "X", kind: "rtc", chip: "W5500", bus: "I2C0", address: 9 });
  assert.deepEqual(errorsOf(b), [
    "peripherals[2].address: address 32 on I2C0 is also used by EXP_DI",
    "peripherals[7].fd: this controller does not do CAN FD",
    "peripherals[9].chip: W5500 is not a rtc chip",
    "network[2].cs: a chip on SPI needs its chip select pin",
    "digitalInputs[0].pin: TCA9555 pins are P00..P07, P10..P17",
    "digitalInputs[2].pin: EXP_DI P00 is also used by DI1",
    'digitalOutputs[0].expander: "RTC" is not an I/O expander'
  ]);
});

test("the IDE profiles come from the board files", () => {
  const profiles = require(tool.PROFILES);
  assert.deepEqual(profiles.map(p => [p.profile, p.title, p.status]), [
    ["hlpd-v1", "cQoence HLPD-V1", "available"],
    ["hlpd-v2", "cQoence HLPD-V2", "available"],
    ["hlpd-v3", "cQoence HLPD-V3", "planned"],
    ["hlpd-v4", "cQoence HLPD-V4", "planned"],
    ["hlpd-v5", "cQoence HLPD-V5", "planned"]
  ]);
  assert.deepEqual(profiles[0].aliases, ["esp32s3-devkitc-1"]);
  assert.deepEqual(profiles[0].digitalInputs[0], { name: "DI0", address: "%IX0.0", pin: "GPIO8", gpio: 8 });
  assert.deepEqual(profiles[1].digitalOutputs[9], { name: "DO9", address: "%QX1.1", pin: "EXP_DO P11" });
});

function haveGcc() {
  try {
    execFileSync("gcc", ["--version"], { stdio: "ignore" });
    return true;
  } catch (_error) {
    return false;
  }
}

test("the generated board tables compile and hold the right rows", { skip: !haveGcc() && "gcc not installed" }, () => {
  const include = path.join(__dirname, "..", "..", "include");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cq-board-"));
  const main = path.join(dir, "main.c");
  fs.writeFileSync(main, `
#include <stdio.h>
#include <string.h>
#include "cq_port.h"
int main(void) {
    const cq_board_t *b = &cq_board;
    int di = 0, do_ = 0, ai = 0, exp = 0;
    for (int i = 0; i < b->channel_count; i++) {
        const cq_channel_t *c = &b->channels[i];
        if (c->index != i) return 10;
        if (c->kind == CQ_CH_DI) di++;
        if (c->kind == CQ_CH_DO) do_++;
        if (c->kind == CQ_CH_AI) ai++;
        if (c->expander) {
            const cq_periph_t *e = &b->periphs[c->expander - 1];
            if (e->kind != CQ_PERIPH_IOEXP) return 11;
            exp++;
        }
    }
    printf("%s %s abi=%d di=%d do=%d ai=%d exp=%d periphs=%d nets=%d I=%d Q=%d json=%d\\n",
        b->name, b->port, b->abi, di, do_, ai, exp, b->periph_count, b->net_count,
        b->image_i_bytes, b->image_q_bytes, b->json[0] == '{');
    return 0;
}
`);
  const run = id => {
    const exe = path.join(dir, id);
    execFileSync("gcc", ["-std=c99", "-Wall", "-Wextra", "-pedantic", "-Werror", "-I", include, main,
      path.join(tool.BOARDS, id, "board.c"), "-o", exe]);
    return execFileSync(exe, { encoding: "utf8" }).trim();
  };
  assert.equal(run("hlpd-v1"), "hlpd-v1 esp32s3 abi=1 di=8 do=10 ai=6 exp=0 periphs=3 nets=1 I=16 Q=2 json=1", "UART0 (console shared), RGB0");
  assert.equal(run("hlpd-v2"), "hlpd-v2 esp32s3 abi=1 di=8 do=10 ai=6 exp=18 periphs=12 nets=3 I=16 Q=2 json=1");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("HLPD-V1's UART0 is shared with the console; `console` is refused on other kinds", () => {
  const v1 = JSON.parse(fs.readFileSync(path.join(tool.BOARDS, "hlpd-v1", "board.json"), "utf8"));
  const uart0 = v1.peripherals.find(p => p.name === "UART0");
  assert.deepEqual([uart0.kind, uart0.unit, uart0.tx, uart0.rx, uart0.console], ["uart", 0, "GPIO43", "GPIO44", true]);
  assert.match(fs.readFileSync(path.join(tool.BOARDS, "hlpd-v1", "board.c"), "utf8"), /CQ_PERIPH_UART, .unit = 0[\s\S]*?CQ_PERIPH_CONSOLE/);
  const bad = JSON.parse(JSON.stringify(v1));
  bad.peripherals.push({ name: "I2C9", kind: "i2c", unit: 1, sda: "GPIO35", scl: "GPIO36", console: true });
  assert.ok(errorsOf(bad).some(e => /\.console: only a UART can be shared with the console/.test(e)), errorsOf(bad).join("\n"));
});

test("HLPD-V1: RGB0 is the on-board RGB LED on GPIO48 and DO9 moved to GPIO38", () => {
  const v1 = JSON.parse(fs.readFileSync(path.join(tool.BOARDS, "hlpd-v1", "board.json"), "utf8"));
  assert.deepEqual(v1.peripherals.find(p => p.name === "RGB0"), { name: "RGB0", kind: "rgbled", data: "GPIO48", count: 1 });
  assert.equal(v1.digitalOutputs.find(c => c.name === "DO9").pin, "GPIO38");
  assert.match(fs.readFileSync(path.join(tool.BOARDS, "hlpd-v1", "board.c"), "utf8"), /CQ_PERIPH_RGBLED, \.unit = 0, \.index = \d+, \.pins = \{ 48,[\s\S]*?\.address = 0x0001,/);
  const bad = JSON.parse(JSON.stringify(v1));
  bad.peripherals.find(p => p.name === "RGB0").count = 0;
  assert.ok(errorsOf(bad).some(e => /count: must be the number of LEDs on the line/.test(e)), errorsOf(bad).join("\n"));
});
