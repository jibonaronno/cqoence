// PLC file service: the fsList / fsRead / fsWrite / fsRemove / fsInfo protocol
// commands (web-ide/ladder/planB-Phase 4.md, "Storage layer").
//
// The engine does no I/O. The host passes a storage ADAPTER for its target
// (Runtime option `storage`); the service checks names, cuts files into
// chunks for the protocol, and saves atomically (write "<name>.tmp", then
// rename it over the name). An adapter therefore only moves whole files:
//
//   list(done(err, [{ name, size }]))   read(name, done(err, text))
//   write(name, text, done(err))        rename(from, to, done(err))
//   remove(name, done(err))             info(done(err, { total, used }))
//
// `done` may be called at once (C natives, browser storage) or later (async
// storage). Errors carry `code`: ENOENT, ENOSPC, EINVAL, EIO; without an
// adapter every command answers ENODEV. Sizes are UTF-8 bytes.
//
// createMemoryStorage() is a complete adapter with no I/O: tests use it, and
// the browser simulator uses it as its "simulated flash" with persist hooks.

const LIMITS = require("./limits");

const CHUNK = LIMITS.FILE_CHUNK_LENGTH;
const MAX_LENGTH = LIMITS.FILE_MAX_LENGTH;
const MAX_WRITES = 4;                         // files being received at the same time
const TMP = ".tmp";

// Portable names (LittleFS, FatFS long names, Linux): a base of
// [A-Za-z0-9_-]{1,32} and one or two extensions, e.g. "weigh.ld.json".
const NAME = /^[A-Za-z0-9_-]{1,32}(\.[A-Za-z0-9]{1,8}){1,2}$/;

function validName(name) {
  return typeof name === "string" && NAME.test(name) && name.slice(-TMP.length).toLowerCase() !== TMP;
}

function fsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// UTF-8 size of a string, without TextEncoder (JerryScript).
function byteLength(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
  }
  return n;
}

class FileService {
  // storage: an adapter or null; emit(event) sends protocol events.
  constructor(storage, emit) {
    this.storage = storage || null;
    this.emit = emit;
    this.writes = new Map();     // name -> { parts: [text], length }
    this.cache = null;           // { name, text } of the file being read in chunks
  }

  // Runs fn(storage) with errors turned into { evt: "error", cmd, code, msg }.
  _do(cmd, fn) {
    const fail = error => this.emit({ evt: "error", cmd, code: error.code || "EIO", msg: error.message });
    if (!this.storage) return fail(fsError("ENODEV", "This PLC has no file storage"));
    try {
      fn(this.storage, fail);
    } catch (error) {
      fail(error);
    }
  }

  _name(message) {
    if (!validName(message.name)) {
      throw fsError("EINVAL", `Invalid file name ${JSON.stringify(message.name)}: use letters, digits, _ or - (at most 32) and an extension`);
    }
    return message.name;
  }

  list() {
    this._do("fsList", (storage, fail) => {
      storage.list((err, files) => {
        if (err) return fail(err);
        storage.info((err2, info) => {
          if (err2) return fail(err2);
          this.emit({ evt: "fsList", files: files.filter(f => validName(f.name)), total: info.total, used: info.used });
        });
      });
    });
  }

  info() {
    this._do("fsInfo", (storage, fail) => {
      storage.info((err, info) => (err ? fail(err) : this.emit({ evt: "fsInfo", total: info.total, used: info.used })));
    });
  }

  // { name, offset } -> { evt: "fsData", name, offset, data, length, last }
  read(message) {
    this._do("fsRead", (storage, fail) => {
      const name = this._name(message);
      const offset = message.offset === undefined ? 0 : message.offset;
      if (!Number.isInteger(offset) || offset < 0) throw fsError("EINVAL", "offset must be an integer >= 0");
      const send = text => {
        if (offset > text.length) return fail(fsError("EINVAL", `offset ${offset} is past the end (${text.length})`));
        const data = text.slice(offset, offset + CHUNK);
        const last = offset + data.length >= text.length;
        this.cache = last ? null : { name, text };
        this.emit({ evt: "fsData", name, offset, data, length: text.length, last });
      };
      if (offset > 0 && this.cache && this.cache.name === name) return send(this.cache.text);
      storage.read(name, (err, text) => (err ? fail(err) : send(text)));
    });
  }

  // { name, offset, data, last } -> { evt: "fsWritten", name, offset, last }.
  // Chunks arrive in order; offset 0 starts the file again. On `last` the
  // whole text is written to "<name>.tmp" and renamed over the name, so the
  // old file stays intact until the new one is complete.
  write(message) {
    this._do("fsWrite", (storage, fail) => {
      const name = this._name(message);
      const offset = message.offset === undefined ? 0 : message.offset;
      if (typeof message.data !== "string") throw fsError("EINVAL", "fsWrite needs a data string");
      if (message.data.length > CHUNK) throw fsError("EINVAL", `A chunk may have at most ${CHUNK} characters`);
      if (offset === 0) {
        this.writes.delete(name);
        if (this.writes.size >= MAX_WRITES) throw fsError("EINVAL", `At most ${MAX_WRITES} files can be received at once`);
        this.writes.set(name, { parts: [], length: 0 });
      }
      const w = this.writes.get(name);
      if (!w || offset !== w.length) {
        throw fsError("EINVAL", `Chunk at offset ${offset} of ${name} is out of order (expected ${w ? w.length : 0})`);
      }
      if (w.length + message.data.length > MAX_LENGTH) {
        this.writes.delete(name);
        throw fsError("EINVAL", `A file may have at most ${MAX_LENGTH} characters`);
      }
      w.parts.push(message.data);
      w.length += message.data.length;
      if (!message.last) return this.emit({ evt: "fsWritten", name, offset, last: false });

      this.writes.delete(name);
      if (this.cache && this.cache.name === name) this.cache = null;
      const text = w.parts.join("");
      const tmp = name + TMP;
      // Errors name the file being saved, not its temporary copy.
      const undo = err => storage.remove(tmp, () => fail(fsError(err.code || "EIO", String(err.message).split(tmp).join(name))));
      storage.write(tmp, text, err => {
        if (err) return undo(err);
        storage.rename(tmp, name, err2 => {
          if (err2) return undo(err2);
          this.emit({ evt: "fsWritten", name, offset, last: true, size: byteLength(text) });
        });
      });
    });
  }

  remove(message) {
    this._do("fsRemove", (storage, fail) => {
      const name = this._name(message);
      if (this.cache && this.cache.name === name) this.cache = null;
      storage.remove(name, err => (err ? fail(err) : this.emit({ evt: "fsRemoved", name })));
    });
  }
}

// An adapter that keeps files in a JS object. options:
//   capacity: bytes (default 1 MB); write / rename beyond it fail with ENOSPC
//   load(): { name: text } to start from (e.g. read from browser storage)
//   save(files): called after every change (e.g. write to browser storage)
function createMemoryStorage(options) {
  const opts = options || {};
  const capacity = opts.capacity || 1024 * 1024;
  const files = Object.create(null);
  const initial = opts.load ? opts.load() : null;
  if (initial) for (const k of Object.keys(initial)) if (typeof initial[k] === "string") files[k] = initial[k];
  const used = () => Object.keys(files).reduce((n, k) => n + byteLength(files[k]), 0);
  const changed = () => { if (opts.save) opts.save(Object.assign({}, files)); };
  const missing = name => fsError("ENOENT", `No file ${name}`);
  return {
    list(done) {
      done(null, Object.keys(files).sort().map(name => ({ name, size: byteLength(files[name]) })));
    },
    read(name, done) {
      if (!(name in files)) return done(missing(name));
      done(null, files[name]);
    },
    write(name, text, done) {
      const before = name in files ? byteLength(files[name]) : 0;
      if (used() - before + byteLength(text) > capacity) return done(fsError("ENOSPC", `Not enough space for ${name}`));
      files[name] = text;
      changed();
      done(null);
    },
    rename(from, to, done) {
      if (!(from in files)) return done(missing(from));
      files[to] = files[from];
      delete files[from];
      changed();
      done(null);
    },
    remove(name, done) {
      if (!(name in files)) return done(missing(name));
      delete files[name];
      changed();
      done(null);
    },
    info(done) {
      done(null, { total: capacity, used: used() });
    }
  };
}

module.exports = { FileService, createMemoryStorage, validName, byteLength, CHUNK, MAX_LENGTH };
