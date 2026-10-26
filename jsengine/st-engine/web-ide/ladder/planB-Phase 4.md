# Phase 4: Save and load ladder files

Status: **done** (2026-10-26).

## Decisions (2026-10-26)

1. **Save:** a real save back to the opened file where the browser allows it (File System Access API),
   a download elsewhere.
2. **Examples menu:** included, through a generated `examples/index.js`.
3. **Saving with problems:** allowed, with a warning.
4. **Persistence must not be tied to one target.** The system will later run on a microcontroller and
   save to its QSPI/OSPI flash, behind a platform layer for ESP32 / STM32 / RP2040 (Pico) / embedded
   Linux. Phase 4 therefore adds a **storage layer** (below) so the web IDE, the simulator and every
   future target save files the same way.

## 4a result

- `ld-io.js` (no DOM, runs in Node): `openText(text, name)` gives `{ ok, stage, title, errors }` for a
  rejected file (stage titles 1–4, plus "too large" over 2 MB) or `{ project, notes, compileErrors,
  upgradedFrom, savedText }` for an opened one; `saveText` (= `model.toJSON`); `saveWarnings` (decision 3);
  `fileName` / `baseName` / `isValidName` (the portable name rule); `isDirty`; `autosave(store)` with
  `loadProject` / `saveProject` / `loadFile` / `saveFile` (keys `st-ide.ladder.project`, `st-ide.ladder.file`).
- **Layout is not a change:** `savedText` is the canonical text of the opened project, so a hand-formatted
  file opens clean and is written in the canonical layout. A v1 file keeps its original text there, so it
  counts as unsaved until saved as v2.
- `ld-tab.js` uses `LD.io.autosave` (same keys and behaviour as before).
- The example `.ld.json` files are now stored in the saved (canonical) layout, same content, so each one
  opens and saves back to identical bytes.
- Tests: `test/ld-io.test.js` (7 tests; 110 pass). Browser smoke run: no console errors.

## 4b result

- `engine-js/files.js`: `FileService` answers `fsList` / `fsInfo` / `fsRead` / `fsWrite` / `fsRemove`
  (protocol table in the README) over the adapter given as `Runtime({ storage })`: portable names,
  16 KB chunks (`LIMITS.FILE_CHUNK_LENGTH`), files up to 256 KB (`FILE_MAX_LENGTH`), chunks in order,
  atomic save (`<name>.tmp` + rename; on failure the temporary copy is removed and the old file kept),
  errors with `code`, `ENODEV` without storage. Adapters may answer at once or later.
- **Changed from the plan:** the memory adapter is `files.createMemoryStorage({ capacity, load, save })`
  in the engine, not `platform/storage-memory.js`. It does no I/O, and being in the engine bundle lets
  the browser simulator use it. `platform/STORAGE.md` documents the adapter interface and the planned
  adapters per target (ESP32 LittleFS `plc` partition, STM32, RP2040, embedded Linux).
- **Simulator:** `ide.js` gives the simulated PLC a 1 MB *simulated flash* (memory adapter kept in
  `localStorage` key `st-ide.plcflash`), so PLC files survive a reload. The ESP32 firmware has no
  adapter yet and answers `ENODEV`.
- Tests: `test/files.js` (7 checks: names, chunks with non-ASCII text, order, atomic save on a full
  flash, remove / missing / info / no storage, persist hooks, asynchronous adapter); it is also bundled
  (`dist/files.bundle.js`) and run by `npm run test:portable`, the JerryScript-compatible way. 111 tests
  pass. In Chromium: write, list and read on the simulated PLC, also after a reload; no console errors.

## 4c result

- `ld-files.js`: the file bar (name, location, `•` for unsaved changes, New, Open…, Save, Save as…),
  `ComputerStore` (File System Access API: open and a real save back to the same file; otherwise a file
  input and a download), `PlcStore` (fs* commands, one request at a time, 5 s timeout), the error box,
  the Open dialog (this computer, the PLC's `.ld.json` files with size, Open / Delete, used and free
  space, *Clear simulated flash* in the simulator, Examples) and the Save as dialog (name, *Save to this
  computer* / *Save to PLC*, replace confirmation, the PLC's files). Ctrl+O, Ctrl+S, Ctrl+Shift+S while
  the Ladder tab is shown; a file dropped on the tab opens it. Discarding unsaved changes is confirmed.
- `ld-tab.js`: the open file `{ name, location, savedText }` is autosaved with the project (the write
  handle stays in memory, so after a reload Save asks for a place again); `replaceProject` clears the
  undo history and the selection and shows the PROGRAM tab.
- `tools/ladder-examples.js` writes `examples/index.js` (run by `npm run bundle`); a test checks it is
  up to date.
- **Behaviour to know:** a file saved with problems (decision 3) is refused when opened until it is
  fixed, as FORMAT-v2 §7 requires; the save itself warns about this in the console.
- **Checked:** 112 Node tests pass, portable bundles pass. In Chromium (Playwright), without the File
  System Access API: examples, unsaved mark, save to the PLC (name made portable), download with the
  same text, New, PLC file list, open from the PLC, the error box for a broken file with the diagram
  unchanged, file name after a reload. With a stand-in for the API: open from this computer, edit,
  Ctrl+S writes back to the same file without a dialog. No console errors.

## What Phase 4 was planned to do (planA.md §Phase 4, planB.md items 19–20)

19. `ld-io.js` provides **Download JSON**, **Open JSON** and **autosave**.
20. Loading checks the file in order: valid JSON, correct shape, correct meaning. If a check fails,
    an **error box** lists every problem with its path, for example
    `rungs[2].logic.series[0].var: undeclared variable "Strt"`. **The current diagram is not replaced.**

Notes left for it in `planB-Phase 3.md`: Open uses `LD.check.checkText`, never replaces the diagram
on stage 1–4 errors, and a successful open clears the undo history and the selection.

## What already exists

| Piece | Where | State |
|---|---|---|
| Load pipeline: JSON → format/version → shape → upgrade v1 → meaning → compile | `ld-check.js` (`checkText`, `formatErrors`) | done, tested |
| Save text: fixed key order, 2-space indent | `ld-model.js` `toJSON` | done |
| v1 → v2 upgrade | `ld-schema.js` `upgrade`, `ld-check` reports `upgradedFrom` | done |
| Autosave of the working project | `ld-tab.js` (`localStorage` `st-ide.ladder.project`) | done; moves to `ld-io.js` |
| Undo history clear | `ld-history.js` `clear()` | done |
| Example files | `examples/*.ld.json` (5) | only reachable from disk |

Phase 4 is therefore mostly **UI around a pipeline that already works**, plus the things a file
workflow needs that the old plan did not list: a New button, unsaved-change protection, a file name.

## Design

### File bar

A group on the right of the PROGRAM / FUNCTIONS strip:

```
[ PROGRAM Main ] [ FUNCTIONS (2) ]                     weigh.ld.json •   New  Open…  Save  Save as…  Examples ▾
```

- **File name** of the open file, `•` when there are unsaved changes (the text differs from what was
  last opened or saved). A new project is `Untitled.ld.json` until saved.
- **New**: an empty project (`PROGRAM Main`).
- **Open…**: file picker (`.ld.json`, `.json`). Dropping a file on the Ladder tab does the same.
- **Save**: writes the file (decision 1). **Save as…** always asks for a name.
- **Examples ▾**: opens one of `examples/*.ld.json` (decision 2).
- Keys while the Ladder tab is shown: **Ctrl+O** open, **Ctrl+S** save, **Ctrl+Shift+S** save as
  (the browser's own save-page / open-file is suppressed there).

### Opening a file

1. Read the text (FileReader). Files over 2 MB are refused before parsing.
2. `LD.check.checkText(text)`.
3. **Stages 1–4 fail →** an error box (`<dialog>`), the current diagram stays:
   ```
   Cannot open weigh.ld.json
   The file's meaning is wrong (stage 4 of 5): 2 problems
     rungs[2].logic.series[0].var: undeclared variable "Strt"
     pous[0].rungs[0].logic.series[1].args.IN: "@x" is not a function box earlier in this rung
   [Copy]  [Close]
   ```
   Stage titles: 1 *not valid JSON*, 2 *not a ladder file / unsupported version*, 3 *the file's shape
   is wrong*, 4 *the file's meaning is wrong*.
4. **Passes →** the project replaces the diagram: undo history cleared, selection cleared, PROGRAM tab
   shown, autosaved, file name set, not dirty.
   - A **version 1** file: console note "opened a version 1 file; it will be saved as version 2"; it is
     **dirty** right away, because saving changes it.
   - **Stage 5** (the generated ST does not compile, for example user-typed ST): opened anyway, as
     FORMAT-v2 §7 says; the errors are in the Problems list and a console warning says so.
5. Unsaved changes in the current diagram → `Discard the changes to <name>?` first (also for New and
   Examples).

### Saving

- Text = `LD.model.toJSON(project)`, so a saved file opens to the same diagram and saves to the same
  bytes again (round trip).
- Saving a project with problems is allowed (work in progress), with a console warning that the file
  will not open until they are fixed. (decision 3)
- After saving: name set, not dirty, autosaved.

### Autosave

Unchanged behaviour, moved from `ld-tab.js` into `ld-io.js`: every change writes
`st-ide.ladder.project`. New: `st-ide.ladder.file` keeps `{ name, savedText }`, so after a reload
the file name and the `•` dirty mark come back. Reload never loses work.

## Storage layer (decision 4)

### Where files can live

| Location | What it is | Phase 4 |
|---|---|---|
| **This computer** | a file on the PC, opened and saved by the browser | yes |
| **PLC** | files kept by the PLC itself: in the **simulator** a simulated flash in the browser, on hardware the target's flash | yes for the simulator; hardware later |

The file bar's Open / Save as ask *This computer* or *PLC*; Save writes back to where the file came from.

### Layers

```
web IDE (ld-files.js)          one Store interface: list / read / write / remove / info (async)
 ├─ ComputerStore              File System Access API (real save), else file input + download
 └─ PlcStore                   the JSON protocol over the device link: fsList / fsRead / fsWrite / fsRemove / fsInfo
        │                      (the same code for the simulator and for real hardware)
        ▼
engine (engine-js/protocol.js) the fs* commands call a storage ADAPTER passed in by the host;
        │                      the engine itself never touches files (as today: no I/O in engine-js)
        ▼
platform layer: storage adapters, one per target
 ├─ memory                     platform/storage-memory.js: Node tests
 ├─ simulated flash            web-ide: browser storage (localStorage), fixed capacity, survives reloads
 └─ later, per target          ESP32: LittleFS on a `plc` flash partition (QSPI/OSPI) through C natives
                               STM32: LittleFS or FatFS on OSPI · RP2040: LittleFS in QSPI flash
                               embedded Linux: a directory
```

Adding a target later means writing **one adapter** in its platform layer (plus its C natives on a
microcontroller). The IDE, the protocol and the engine do not change. This follows the rule the engine
already has: `engine-js/` never does I/O; `platform/` knows the hardware.

### Adapter interface (platform layer)

Callback style, so it fits synchronous C natives under JerryScript and asynchronous browser storage alike:

```
list(done(err, [{ name, size }]))      read(name, done(err, text))     write(name, text, done(err))
rename(from, to, done(err))            remove(name, done(err))          info(done(err, { total, used }))
```

### Rules every target can meet

- **Names:** flat, `[A-Za-z0-9_-]{1,32}` plus `.ld.json`; no folders, no `..`. This fits LittleFS,
  FatFS (long names) and Linux.
- **Text:** UTF-8 JSON.
- **Atomic save:** write `name.tmp`, then rename it over `name`, so a reset or power loss during a save
  never leaves a half-written file. Rename is atomic on LittleFS and POSIX (on FatFS it is
  delete + rename, which is documented as weaker).
- **Chunks:** a file travels in pieces of at most 16 KB per message. That is well under the firmware's
  128 KB WebSocket limit (`CONFIG_ST_WS_MAX_FRAME_LEN`) and suits small targets.
- **Errors:** `ENOENT` (no such file), `ENOSPC` (flash full), `EINVAL` (bad name), `EIO` (flash error).
- **Capacity:** `fsInfo` reports total and used bytes. The simulated flash defaults to **1 MB**, the
  size of a planned `plc` partition (the 16 MB module has room).

### Protocol commands (new, `engine-js/protocol.js`)

| Browser → PLC | PLC → browser |
|---|---|
| `{"cmd":"fsList"}` | `{"evt":"fsList","files":[{"name":"weigh.ld.json","size":2310}],"total":1048576,"used":2310}` |
| `{"cmd":"fsRead","name":"weigh.ld.json","offset":0}` | `{"evt":"fsData","name":…,"offset":0,"data":"…","size":2310,"last":true}` |
| `{"cmd":"fsWrite","name":…,"offset":0,"data":"…","last":false}` … `"last":true` | `{"evt":"fsWritten","name":…,"offset":…}`; on `last` the temporary file is renamed into place |
| `{"cmd":"fsRemove","name":…}` | `{"evt":"fsRemoved","name":…}` |
| any failure | `{"evt":"error","cmd":"fsWrite","code":"ENOSPC","msg":"…"}` |

### What the PLC will store later

Phase 4 stores **project files** (`.ld.json`). The same layer will later hold what the PLC needs at
power-up: the program to run and RETAIN data (Phase 6–7). Those are new names in the same storage,
not a new mechanism.

## Files

| File | Change |
|---|---|
| `engine-js/files.js` (new; was planned as `platform/storage-memory.js`) | the file service and a memory adapter; `platform/STORAGE.md` documents the interface |
| `engine-js/protocol.js`, `engine-js/runtime.js` | `fs*` commands with name rules, chunking and the atomic save, calling the adapter given in the options (`Runtime({ storage })`); without an adapter they answer `ENODEV` |
| `web-ide/ide.js` | the simulator passes a browser *simulated flash* adapter (localStorage, 1 MB, survives reloads); a *Clear simulated flash* action |
| `ld-io.js` (new, no DOM, Node-testable) | `openText(text, name)` → `{ ok, project, stage, title, errors, notes, compileErrors }`; `saveText(project)`; `fileName(project, current)`; `isDirty(project, savedText)`; autosave read/write with a storage adapter |
| `ld-files.js` (new, DOM) | file bar, `<dialog>` error box, `ComputerStore` (real save / download) and `PlcStore` (protocol), a PLC file dialog (list, open, delete, free space), drag and drop, keys, Examples menu |
| `ld-tab.js` | uses `ld-io` for autosave and project replacement (`replaceProject(project, name)`: history clear, selection, view) |
| `examples/index.js` (generated, decision 2) | the example files as a JS list, so they load from `file://` and from the device |
| `index.html`, `ladder.css` | script tags, file bar and dialog styles |
| tests | `test/storage.test.js`: the fs commands against the memory adapter (names, chunks, atomic save, ENOSPC, ENOENT), also in the portable bundle for JerryScript. `test/ld-io.test.js`: every example opens and saves to identical text; each rejection stage gives its title and paths; v1 opens upgraded and dirty; stage 5 opens with compile errors; size limit; dirty tracking. Browser run (Playwright): open via the file input, error box, New with unsaved changes, Save as download, drag and drop |
| docs | `planB.md` items 19–20 marked done, this file's result section, README ladder section |

## Phases and estimate

| Step | Content | Estimate |
|---|---|---|
| 4a | `ld-io.js` + autosave move + Node tests | ½ day |
| 4b | storage layer: adapter interface, memory adapter, `fs*` protocol commands, simulated flash in the simulator; Node and portable (JerryScript) tests | 1 day |
| 4c | `ld-files.js`: file bar, This computer / PLC, open, error box, save, PLC file dialog, examples, keys, drag and drop + browser test | 1–1½ days |

## Done when

- Every file in `examples/` opens from the IDE and saves back to identical text.
- A broken file shows every problem with its path and leaves the current diagram untouched.
- Unsaved work is never lost silently (confirm before New / Open, autosave on reload).

## Not in Phase 4

- **The hardware adapters**: the ESP32 `plc` partition and its `fs` C natives, and the STM32 / RP2040 /
  Linux adapters. They come with the platform layer; the IDE and the protocol are already prepared.
- **Generate ST / Run from the Ladder tab**: Phase 5.
