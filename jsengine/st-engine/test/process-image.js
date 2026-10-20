// Process image: byte-addressed %I / %Q / %M areas shared by the program and the host.
// Portable: runs under Node (`node test/process-image.js`) and, bundled, under JerryScript.

const { check, equal, near, equalList, throws, finish } = require("./harness");
const { compile } = require("../engine-js/compiler");
const { VirtualMachine } = require("../engine-js/vm");
const { Runtime } = require("../engine-js/runtime");
const { Protocol } = require("../engine-js/protocol");
const { ProcessImage, parseAddress } = require("../engine-js/image");

function run(source, io, options) {
  const vm = new VirtualMachine(source, options);
  vm.scan(io || {}, { now: 0 });
  return vm;
}

check("address parsing: word-indexed, little-endian layout", () => {
  equalList(parseAddress("%IX0.3"), { area: "I", size: "X", byte: 0, bit: 3, bytes: 1 }, "bit");
  equalList(parseAddress("%QX10"), { area: "Q", size: "X", byte: 1, bit: 2, bytes: 1 }, "bit without byte part");
  equal(parseAddress("%MW10").byte, 20, "%MW10 starts at byte 20");
  equal(parseAddress("%MD5").byte, 20, "%MD5 starts at byte 20");
  equal(parseAddress("%ML2").byte, 16, "%ML2 starts at byte 16");
  throws(() => parseAddress("%IX0.8"), /bit number must be 0..7/);
  throws(() => parseAddress("%MW1.2"), /only X \(bit\) addresses/);
});

check("overlapping addresses share memory inside one scan", () => {
  const vm = run(`
    VAR b0, b1, x0, x15 : BOOL; lo, hi : BYTE; d : DWORD; END_VAR
    %MW10 := 16#8001;
    lo := %MB20; hi := %MB21;
    x0 := %MX20.0; x15 := %MX21.7; b1 := %MX20.1;
    %MW11 := 16#1234;
    d := %MD5;
    %MX22.0 := FALSE;
    b0 := %MX22.0;
  `);
  equal(vm.get("lo"), 0x01, "low byte");
  equal(vm.get("hi"), 0x80, "high byte");
  equal(vm.get("x0"), true, "bit 0");
  equal(vm.get("x15"), true, "bit 15");
  equal(vm.get("b1"), false, "bit 1");
  equal(vm.get("d"), 0x12348001, "%MD5 = %MW11:%MW10");
  equal(vm.get("%MW11"), 0x1234, "bit write leaves the other bits");
  equalList(vm.image.readWords("M", 10, 2), [0x8001, 0x1234], "host word view");
});

check("typed located variables encode into the image", () => {
  const vm = run(`
    VAR
      i AT %MW0 : INT; u AT %MW1 : UINT; di AT %MD1 : DINT; r AT %MD2 : REAL;
      lr AT %ML2 : LREAL; li AT %ML3 : LINT; t AT %MD8 : TIME; s AT %MB40 : SINT;
    END_VAR
    i := -2; u := 65535; di := -100000; r := 1.5; lr := 0.1; li := -5; t := T#2s; s := -1;
  `);
  equalList(vm.image.readWords("M", 0, 2), [65534, 65535], "INT -2 / UINT 65535");
  equal(vm.get("%MD1"), -100000, "DINT round trip");
  equalList(vm.image.readWords("M", 4, 2), [0x0000, 0x3FC0], "REAL 1.5 = 16#3FC00000, low word first");
  equal(vm.get("%ML2"), 0.1, "LREAL round trip");
  equal(vm.get("%ML3"), -5, "LINT round trip");
  equalList(vm.image.readWords("M", 12, 4), [65531, 65535, 65535, 65535], "LINT two's complement");
  equal(vm.get("%MD8"), 2000, "TIME in ms");
  equal(vm.image.get("%MB40"), 255, "SINT -1 as byte");
});

check("REAL is stored in 32 bits", () => {
  const vm = run("VAR r AT %MD0 : REAL; END_VAR r := 1.1;");
  near(vm.get("%MD0"), 1.100000023841858, "float32 precision");
});

check("host writes are visible to the program (Modbus-style access)", () => {
  const vm = new VirtualMachine(`
    VAR setpoint AT %MW100 : INT; out : INT; coil : BOOL; END_VAR
    out := setpoint * 2;
    coil := %QX0.3;
    %IW0 := 7;
  `);
  vm.image.writeWords("M", 100, [21]);
  vm.image.writeBits("Q", 3, [true]);
  vm.scan({}, { now: 0 });
  equal(vm.get("out"), 42, "holding register read by the program");
  equal(vm.get("coil"), true, "coil bit");
  equalList(vm.image.readBits("Q", 0, 5), [false, false, false, true, false], "bit view");
  equal(vm.image.get("%IW0"), 7, "image get by address text");
  vm.image.set("%MW100", 5);
  vm.scan({}, { now: 0 });
  equal(vm.get("out"), 10, "image set by address text");
});

check("io map, VAR_IN_OUT and debugger forcing use the image", () => {
  const vm = run(`
    FUNCTION Inc
      VAR_IN_OUT n : WORD; END_VAR
      n := n + 1;
    END_FUNCTION
    VAR start AT %IX0.0 : BOOL; lamp AT %QX0.1 : BOOL; END_VAR
    lamp := start;
    Inc(%MW3);
  `, { "%IX0.0": true });
  equal(vm.image.get("%IB0"), 1, "input from io map lands in %IB0");
  equal(vm.image.get("%QB0"), 2, "output bit in %QB0");
  equal(vm.image.get("%MW3"), 1, "VAR_IN_OUT reference to a located word");
  vm.set("%MW3", 300);
  equal(vm.image.readWords("M", 3, 1)[0], 300, "vm.set writes the image");
});

check("located types must fit the address size", () => {
  throws(() => compile("VAR a AT %MW0 : BOOL; END_VAR"), /%MW0 cannot hold BOOL/);
  throws(() => compile("VAR a AT %MD0 : INT; END_VAR"), /%MD0 cannot hold INT/);
  throws(() => compile("VAR a AT %IX0.0 : INT; END_VAR"), /%IX0.0 cannot hold INT/);
  throws(() => compile("VAR a AT %MB0 : STRING; END_VAR"), /cannot hold STRING/);
  throws(() => compile("VAR x : BOOL; END_VAR x := %IX0.9;"), /bit number must be 0..7/);
  compile("VAR a AT %MD0 : REAL; b AT %ML1 : LREAL; c AT %MB9 : USINT; d AT %IW1 : INT; END_VAR");
});

check("image size: 4000 words by default, configurable per area", () => {
  const image = new ProcessImage();
  equalList([image.words.I, image.words.Q, image.words.M], [4000, 4000, 4000], "default");
  run("%MW3999 := 1; %QX7999.7 := TRUE;");
  throws(() => run("%MW4000 := 1;"), /%MW4000 is outside the process image \(M: 4000 words\)/);
  throws(() => run("%MD1999 := 1; %MD2000 := 1;"), /%MD2000 is outside/);
  const big = run("%MW7999 := 9;", {}, { imageSize: { M: 8000 } });
  equal(big.image.words.M, 8000, "custom M size");
  equal(big.image.words.I, 4000, "other areas keep the default");
  equal(run("%IW9 := 1;", {}, { imageSize: 10 }).image.words.Q, 10, "one size for all areas");
  throws(() => new ProcessImage({ M: -1 }), /must be 0..65536 words/);
  throws(() => image.readWords("M", 3999, 2), /outside the process image/);
});

check("reset clears %Q and %M, keeps %I", () => {
  const vm = run("%QW0 := 1; %MW0 := 2;");
  vm.image.set("%IW0", 3);
  vm.reset();
  equalList([vm.image.get("%IW0"), vm.image.get("%QW0"), vm.image.get("%MW0")], [3, 0, 0], "after reset");
});

check("Runtime: shared image, size option, error with line, deferred host writes", () => {
  let now = 0;
  const events = [];
  const runtime = new Runtime({ clock: () => now, cycleTimeMs: 10, budget: 2, imageSize: { M: 50 }, onEvent: e => events.push(e) });
  const image = runtime.image;
  equal(image.words.M, 50, "imageSize option");

  const bad = runtime.load("VAR x : INT; END_VAR\nx := 1;\n%MW50 := x;");
  equal(bad.ok, false, "outside the image is a load error");
  equal(bad.errors[0].line, 3, "error line");

  const ok = runtime.load("VAR a, b : INT; END_VAR\na := %MW1;\nb := a;\n%MW2 := b;");
  equal(ok.ok, true, "loads");
  equal(runtime.image, image, "image kept across loads");
  runtime.run();
  runtime.tick();                                   // budget 2: the cycle is still active
  equal(runtime.scheduler.cycleActive, true, "cycle in progress");
  runtime.writeImage("M", 1, [5]);
  equal(image.readWords("M", 1, 1)[0], 0, "write deferred during the cycle");
  for (let i = 0; i < 20 && runtime.scheduler.cycleActive; i++) runtime.tick();
  equal(runtime.get("b"), 0, "running cycle saw the old value");
  now = 10;
  for (let i = 0; i < 20; i++) runtime.tick();
  equal(image.readWords("M", 2, 1)[0], 5, "applied at the next cycle start");
  throws(() => runtime.writeImage("M", 49, [1, 2]), /outside the process image/);
});

check("protocol: imgRead / imgWrite", () => {
  const out = [];
  const runtime = new Runtime({ clock: () => 0 });
  const protocol = new Protocol(runtime, text => out.push(JSON.parse(text)));
  protocol.handle(JSON.stringify({ cmd: "imgWrite", area: "M", start: 10, words: [1, 65535, -1] }));
  protocol.handle(JSON.stringify({ cmd: "imgRead", area: "M", start: 10, count: 3 }));
  equalList(out[out.length - 1], { evt: "image", area: "M", start: 10, words: [1, 65535, 65535] }, "read back");
  protocol.handle(JSON.stringify({ cmd: "imgRead", area: "X", start: 0, count: 1 }));
  equal(out[out.length - 1].msg, "area must be I, Q or M", "bad area");
  protocol.handle(JSON.stringify({ cmd: "imgRead", area: "M", start: 0, count: 126 }));
  equal(out[out.length - 1].msg, "imgRead count must be 1..125", "count limit");
  protocol.handle(JSON.stringify({ cmd: "imgWrite", area: "Q", start: 3999, words: [1, 2] }));
  equal(out[out.length - 1].evt, "error", "out of range");
});

finish();
