// PLC file service (engine-js/files.js): the fs* protocol commands over a
// storage adapter. Portable: runs under Node (`node test/files.js`) and,
// bundled, under JerryScript, the same way a target would run it.

const { check, equal, equalList, finish } = require("./harness");
const { Runtime } = require("../engine-js/runtime");
const { Protocol } = require("../engine-js/protocol");
const files = require("../engine-js/files");

// A PLC with a storage adapter; returns { send(cmd), events, last() }.
function plc(storage) {
  const events = [];
  const runtime = new Runtime({ clock: () => 0, storage });
  const protocol = new Protocol(runtime, text => events.push(JSON.parse(text)));
  return {
    events,
    send(message) { protocol.handle(JSON.stringify(message)); },
    last() { return events[events.length - 1]; }
  };
}

// Writes `text` in chunks of `size` characters, the way the IDE does.
function upload(p, name, text, size) {
  let offset = 0;
  do {
    const data = text.slice(offset, offset + size);
    p.send({ cmd: "fsWrite", name, offset, data, last: offset + data.length >= text.length });
    offset += data.length;
  } while (offset < text.length);
  return p.last();
}

check("names: portable rule, no paths, no .tmp", () => {
  equal(files.validName("weigh.ld.json"), true);
  equal(files.validName("Line_2-B.ld.json"), true);
  equal(files.validName("boot.st"), true);
  for (const bad of ["../x.ld.json", "a/b.ld.json", "noext", "x.ld.json.tmp", "a b.ld.json", "", "x".repeat(33) + ".st", "x.toolongext1"]) {
    equal(files.validName(bad), false, bad);
  }
  const p = plc(files.createMemoryStorage());
  p.send({ cmd: "fsWrite", name: "../etc.ld.json", offset: 0, data: "x", last: true });
  equal(p.last().code, "EINVAL");
  equal(p.last().cmd, "fsWrite");
});

check("write in chunks, list, read back in chunks", () => {
  const storage = files.createMemoryStorage({ capacity: 200000 });
  const p = plc(storage);
  const text = JSON.stringify({ text: "é".repeat(20000) + "x".repeat(15000) });     // > 2 chunks, non-ASCII
  const done = upload(p, "big.ld.json", text, files.CHUNK);
  equal(done.evt, "fsWritten");
  equal(done.last, true);
  equal(done.size, files.byteLength(text));
  equal(p.events.filter(e => e.evt === "fsWritten").length, 3, "one reply per chunk");

  p.send({ cmd: "fsList" });
  equalList(p.last().files.map(f => `${f.name}:${f.size}`), [`big.ld.json:${files.byteLength(text)}`], "no .tmp left");
  equal(p.last().used, files.byteLength(text));
  equal(p.last().total, 200000);

  let back = "";
  let offset = 0;
  let last = false;
  while (!last) {
    p.send({ cmd: "fsRead", name: "big.ld.json", offset });
    const e = p.last();
    equal(e.evt, "fsData");
    equal(e.length, text.length);
    back += e.data;
    offset += e.data.length;
    last = e.last;
  }
  equal(back, text, "read back the same text");
});

check("chunks out of order and too large are refused", () => {
  const p = plc(files.createMemoryStorage());
  p.send({ cmd: "fsWrite", name: "a.ld.json", offset: 0, data: "abc", last: false });
  p.send({ cmd: "fsWrite", name: "a.ld.json", offset: 5, data: "def", last: true });
  equal(p.last().code, "EINVAL");
  p.send({ cmd: "fsWrite", name: "b.ld.json", offset: 3, data: "def", last: true });
  equal(p.last().code, "EINVAL", "no offset 0 first");
  p.send({ cmd: "fsWrite", name: "c.ld.json", offset: 0, data: "x".repeat(files.CHUNK + 1), last: true });
  equal(p.last().code, "EINVAL");
});

check("atomic save: when the flash is full the old file stays intact", () => {
  const storage = files.createMemoryStorage({ capacity: 100 });
  const p = plc(storage);
  upload(p, "plant.ld.json", "x".repeat(60), 1000);
  equal(p.last().last, true);
  upload(p, "plant.ld.json", "y".repeat(70), 1000);          // needs old + new while the .tmp exists
  equal(p.last().code, "ENOSPC");
  equal(p.last().msg, "Not enough space for plant.ld.json", "names the file, not its temporary copy");
  p.send({ cmd: "fsRead", name: "plant.ld.json" });
  equal(p.last().data, "x".repeat(60), "old content kept");
  p.send({ cmd: "fsList" });
  equalList(p.last().files.map(f => f.name), ["plant.ld.json"], "the temporary copy was removed");
  equal(p.last().used, 60);
});

check("remove, missing files, info, no storage", () => {
  const p = plc(files.createMemoryStorage({ capacity: 4096 }));
  upload(p, "a.ld.json", "{}", 1000);
  p.send({ cmd: "fsRemove", name: "a.ld.json" });
  equal(p.last().evt, "fsRemoved");
  p.send({ cmd: "fsRemove", name: "a.ld.json" });
  equal(p.last().code, "ENOENT");
  p.send({ cmd: "fsRead", name: "a.ld.json" });
  equal(p.last().code, "ENOENT");
  p.send({ cmd: "fsInfo" });
  equal(p.last().evt, "fsInfo");
  equal(p.last().total, 4096);
  equal(p.last().used, 0);

  const none = plc(null);
  none.send({ cmd: "fsList" });
  equal(none.last().code, "ENODEV");
});

check("persist hooks: a reloaded simulated flash keeps its files", () => {
  let saved = null;
  const options = { capacity: 4096, load: () => saved, save: map => { saved = map; } };
  const p = plc(files.createMemoryStorage(options));
  upload(p, "keep.ld.json", "{\"a\":1}", 1000);
  equalList(Object.keys(saved), ["keep.ld.json"]);
  const again = plc(files.createMemoryStorage(options));
  again.send({ cmd: "fsRead", name: "keep.ld.json" });
  equal(again.last().data, "{\"a\":1}");
});

check("asynchronous adapters: replies come when the storage calls back", () => {
  // Wraps the memory adapter so every callback waits in a queue (like IndexedDB or a flash task).
  const inner = files.createMemoryStorage();
  const queue = [];
  const later = fn => function () {
    const args = Array.prototype.slice.call(arguments);
    const done = args.pop();
    queue.push(() => fn.apply(inner, args.concat([function () {
      const result = arguments;
      queue.push(() => done.apply(null, result));
    }])));
  };
  const storage = {};
  for (const k of ["list", "read", "write", "rename", "remove", "info"]) storage[k] = later(inner[k]);
  const p = plc(storage);
  p.send({ cmd: "fsWrite", name: "slow.ld.json", offset: 0, data: "{}", last: true });
  equal(p.events.length, 0, "nothing yet");
  while (queue.length) queue.shift()();
  equal(p.last().evt, "fsWritten");
  p.send({ cmd: "fsRead", name: "slow.ld.json" });
  while (queue.length) queue.shift()();
  equal(p.last().data, "{}");
});

finish();
