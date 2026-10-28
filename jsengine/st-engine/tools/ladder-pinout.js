// Writes web-ide/ladder/docs/ESP32S3-Wroom-1-devkitC-1-HLPD-v1-pinout.md from the
// I/O profile web-ide/ladder/io-profiles/esp32s3-devkitc-1.js, so the pinout page
// and the map the IDE uses cannot drift apart. After changing the profile, run:
//   node tools/ladder-pinout.js            (from jsengine/st-engine/)
// test/ld-ioprofile.test.js fails while the page is out of date.
const fs = require("fs");
const path = require("path");

const LADDER = path.join(__dirname, "..", "web-ide", "ladder");
const PROFILE = path.join(LADDER, "io-profiles", "esp32s3-devkitc-1.js");
const OUT = path.join(LADDER, "docs", "ESP32S3-Wroom-1-devkitC-1-HLPD-v1-pinout.md");

// The DevKitC-1 v1.1 pin headers (board facts, not in the profile): J1 on the left,
// J3 on the right, pin 1 at the antenna end. From Espressif's DevKitC-1 v1.1 user
// guide; not re-checked against the guide when this page was written.
const J1 = ["3V3", "3V3", "RST", 4, 5, 6, 7, 15, 16, 17, 18, 8, 3, 46, 9, 10, 11, 12, 13, 14, "5V", "GND"];
const J3 = ["GND", 43, 44, 1, 2, 42, 41, 40, 39, 38, 37, 36, 35, 0, 45, 48, 47, 21, 20, 19, "GND", "GND"];

// Pins the profile leaves free, and why (the profile's own comment, as a table).
const RESERVED = [
  [[19, 20], "Native USB (D− / D+): the USB-NCM link to the IDE"],
  [[43, 44], "UART0 TX / RX: the serial console"],
  [[0, 3, 45, 46], "Strapping pins: they set the boot mode, so the PLC must not drive them at reset"],
  [[35, 36, 37], "Octal PSRAM on the N8R8 / N16R8 modules"],
  [[38], "The on-board RGB LED (board v1.1; on v1.0 it is GPIO48)"]
];

// "%IX0.3" -> { area, byte, bit, word, wordBit } in the process image (16-bit words,
// little-endian: byte 0 is the low byte of word 0).
function where(address) {
  const bit = /^%([IQ])X(\d+)\.(\d)$/.exec(address);
  if (bit) {
    const byte = Number(bit[2]);
    return { area: bit[1], byte, bit: Number(bit[3]), word: byte >> 1, wordBit: (byte % 2) * 8 + Number(bit[3]) };
  }
  const word = /^%([IQ])W(\d+)$/.exec(address);
  if (word) return { area: word[1], word: Number(word[2]), bytes: [Number(word[2]) * 2, Number(word[2]) * 2 + 1] };
  return null;
}

function build() {
  delete require.cache[require.resolve(PROFILE)];
  const p = require(PROFILE);
  const role = new Map();
  for (const c of p.digitalInputs) role.set(c.gpio, `${c.name} (${c.address})`);
  for (const c of p.digitalOutputs) role.set(c.gpio, `${c.name} (${c.address})`);
  for (const c of p.analogInputs) role.set(c.gpio, `${c.name} (${c.address})`);
  const reserved = new Map();
  for (const [pins, why] of RESERVED) for (const g of pins) reserved.set(g, why.split(":")[0]);
  const used = [...p.digitalInputs, ...p.digitalOutputs, ...p.analogInputs].map(c => c.gpio);
  const header = list => list.map((x, i) => {
    const name = typeof x === "number" ? `GPIO${x}` : x;
    const use = typeof x === "number" ? (role.get(x) || (reserved.has(x) ? `reserved: ${reserved.get(x)}` : "unused"))
      : x === "RST" ? "board reset (EN)" : "power";
    return `| ${i + 1} | ${name} | ${use} |`;
  }).join("\n");
  // GPIOs on the headers that are neither used nor reserved.
  const free = J1.concat(J3).filter(x => typeof x === "number" && !used.includes(x) && !reserved.has(x));

  return `# ${p.model}: pinout on the ${p.title}

**Generated, do not edit:** written by \`tools/ladder-pinout.js\` from the I/O profile
\`web-ide/ladder/io-profiles/esp32s3-devkitc-1.js\`. To change the pinout, edit the profile and run
\`node tools/ladder-pinout.js\` (from \`jsengine/st-engine/\`); \`npm test\` fails while this page is
out of date.

> **For information only.** This is the current layout of the HLPD v1 model. It may change for
> new features: the hardware layer is kept abstract, and the ladder file never holds pins (only PLC
> addresses such as \`%IX0.0\`), so a new layout is a new or changed profile file, not a change to
> programs. The IDE uses this map for the I/O panel, address suggestions and the simulator; the
> firmware (\`espusbncm/\`) does not drive these GPIOs yet: that is part of the v1.1 hardware
> integration.

- **Board:** ${p.title}, board v1.1 (profile id \`${p.profile}\`).
- **I/O:** ${p.digitalInputs.length} digital inputs, ${p.digitalOutputs.length} digital outputs, ${p.analogInputs.length} analog inputs.
- **Logic level:** the ESP32-S3 pins are 3.3 V. A PLC input or output stage (24 V signals, relays,
  optocouplers, transistor drivers) has to sit between the field wiring and these pins.

## Digital inputs

| Channel | PLC address | GPIO | Process image |
|---|---|---|---|
${p.digitalInputs.map(c => { const w = where(c.address); return `| ${c.name} | \`${c.address}\` | ${c.gpio} | %I byte ${w.byte} bit ${w.bit} (word ${w.word} bit ${w.wordBit}) |`; }).join("\n")}

## Digital outputs

| Channel | PLC address | GPIO | Process image |
|---|---|---|---|
${p.digitalOutputs.map(c => { const w = where(c.address); return `| ${c.name} | \`${c.address}\` | ${c.gpio} | %Q byte ${w.byte} bit ${w.bit} (word ${w.word} bit ${w.wordBit}) |`; }).join("\n")}

- **Board v1.0:** GPIO48 also drives the on-board RGB LED there, so DO9 would light it. Board v1.1
  moved the LED to GPIO38.

## Analog inputs

All on **ADC1**: ADC2 cannot be used while Wi-Fi is running. Raw values are 12-bit.

| Channel | PLC address | GPIO | ADC channel | Raw range | Process image |
|---|---|---|---|---|---|
${p.analogInputs.map(c => { const w = where(c.address); return `| ${c.name} | \`${c.address}\` | ${c.gpio} | ${c.adc} | ${c.raw[0]}..${c.raw[1]} | %I word ${w.word} (bytes ${w.bytes[0]}–${w.bytes[1]}) |`; }).join("\n")}

## Process image layout

| Area | Bytes | Holds |
|---|---|---|
| %I | 0–3 (\`%IX0.0\`–\`%IX3.7\`) | digital inputs: room for 32, ${p.digitalInputs.length} used (byte 0) |
| %I | 4–15 (\`%IW2\`–\`%IW7\`) | analog inputs, one 16-bit word each |
| %Q | 0–1 (\`%QX0.0\`–\`%QX1.7\`) | digital outputs: ${p.digitalOutputs.length} used (\`%QX0.0\`–\`%QX1.1\`) |

Words are 16 bits, little-endian: byte 0 is the low byte of word 0, so \`%QX1.1\` is bit 9 of
\`%QW0\`. The analog words start at \`%IW2\`, after the 4 bytes kept for digital inputs, so the two
never overlap.

## Pins kept free, and why

| GPIO | Why |
|---|---|
${RESERVED.map(([pins, why]) => `| ${pins.join(", ")} | ${why} |`).join("\n")}

- **GPIO39–42** are the JTAG pins; they are used as outputs here because JTAG goes over USB.
- **Unused header pins:** ${free.length ? `GPIO ${free.join(", ")}` : "none: every GPIO on the headers is either used above or reserved"}. More I/O for later
  features would come from a reserved pin that a feature does not need (for example the RGB LED's
  GPIO38 or the console's GPIO43 / 44), or from an expansion bus (I²C, SPI, Modbus RTU on a UART).

## Pin headers of the DevKitC-1 v1.1

Pin 1 is at the antenna end of each header. Header positions are from Espressif's DevKitC-1 v1.1
user guide and were not re-checked when this page was generated: check them against your board's
silkscreen.

### J1 (left header)

| Pin | Name | HLPD use |
|---|---|---|
${header(J1)}

### J3 (right header)

| Pin | Name | HLPD use |
|---|---|---|
${header(J3)}
`;
}

if (require.main === module) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, build());
  console.log(`wrote ${path.relative(path.join(__dirname, ".."), OUT)}`);
}

module.exports = { build, OUT };
