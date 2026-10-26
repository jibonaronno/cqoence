# PLC file storage: writing an adapter for a target

The engine's file service (`engine-js/files.js`) answers the IDE's `fsList`, `fsRead`, `fsWrite`,
`fsRemove` and `fsInfo` commands. It checks names, cuts files into 16 KB chunks for the protocol and
saves atomically. It never touches a file system itself: the host gives the `Runtime` a **storage
adapter** for its target.

```js
const runtime = new STEngine.Runtime({ clock, storage: adapter });
```

Without an adapter every file command answers `{ "evt": "error", "code": "ENODEV" }` (the ESP32
firmware today).

## The interface

Six functions. Each ends by calling `done`, either at once (C natives, browser storage) or later
(asynchronous storage, a flash task):

| Function | Calls back with |
|---|---|
| `list(done)` | `done(err, [{ name, size }])`: every file, including `*.tmp`; size in bytes |
| `read(name, done)` | `done(err, text)`: the whole file as a string (UTF-8 on the flash) |
| `write(name, text, done)` | `done(err)`: create or replace the whole file |
| `rename(from, to, done)` | `done(err)`: replace `to` if it exists; should be atomic |
| `remove(name, done)` | `done(err)` |
| `info(done)` | `done(err, { total, used })`: bytes of the partition |

Errors are `Error` objects with a `code`: `ENOENT` (no such file), `ENOSPC` (full), `EINVAL`,
`EIO` (anything else from the flash driver).

The service guarantees: names match `^[A-Za-z0-9_-]{1,32}(\.[A-Za-z0-9]{1,8}){1,2}$` (plus the
service's own `<name>.tmp`); a file is at most 256 KB of text (`LIMITS.FILE_MAX_LENGTH`); a save is
`write(name.tmp)` then `rename(name.tmp, name)`, so a reset during a save keeps the old file.

## Adapters

| Target | Adapter | Notes |
|---|---|---|
| Tests, browser simulator | `files.createMemoryStorage({ capacity, load, save })` in the engine | no I/O; the simulator keeps it in `localStorage` (`st-ide.plcflash`, 1 MB) |
| ESP32-S3 | LittleFS on a `plc` data partition in QSPI/OSPI flash (`esp_littlefs`, mounted e.g. at `/plc`); C natives in `js_bindings.c` called from `host.js` | later; `rename` is atomic on LittleFS; the existing `www` partition stays read-only |
| STM32 | LittleFS (or FatFS) on OSPI/QSPI flash | FatFS rename is delete + rename: not atomic |
| RP2040 (Pico) | LittleFS in the QSPI flash after the program image | small RAM: keep files small |
| Embedded Linux | a directory (e.g. `/var/lib/stplc`), `fs.rename` is atomic | Node or a native host |

A new target needs only its adapter; the IDE, the protocol and the engine stay the same.
