# Phase 4: Save and load ladder files

Status: **plan, not started** (2026-10-26).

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
- **Save**: writes the file (see question 1). **Save as…** always asks for a name.
- **Examples ▾**: opens one of `examples/*.ld.json` (see question 2).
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
  will not open until they are fixed. (Alternative: refuse; see question 3.)
- After saving: name set, not dirty, autosaved.

### Autosave

Unchanged behaviour, moved from `ld-tab.js` into `ld-io.js`: every change writes
`st-ide.ladder.project`. New: `st-ide.ladder.file` keeps `{ name, savedText }`, so after a reload
the file name and the `•` dirty mark come back. Reload never loses work.

## Files

| File | Change |
|---|---|
| `ld-io.js` (new, no DOM, Node-testable) | `openText(text, name)` → `{ ok, project, stage, title, errors, notes, compileErrors }`; `saveText(project)`; `fileName(project, current)`; `isDirty(project, savedText)`; autosave read/write with a storage adapter |
| `ld-files.js` (new, DOM) | file bar, `<dialog>` error box, file picker, drag and drop, keys, Save / Save as (question 1), Examples menu |
| `ld-tab.js` | uses `ld-io` for autosave and project replacement (`replaceProject(project, name)`: history clear, selection, view) |
| `examples/index.js` (generated, question 2) | the example files as a JS list, so they load from `file://` and from the device |
| `index.html`, `ladder.css` | script tags, file bar and dialog styles |
| tests | `test/ld-io.test.js`: every example opens and saves to identical text; each rejection stage gives its title and paths; v1 opens upgraded and dirty; stage 5 opens with compile errors; size limit; dirty tracking. Browser run (Playwright): open via the file input, error box, New with unsaved changes, Save as download, drag and drop |
| docs | `planB.md` items 19–20 marked done, this file's result section, README ladder section |

## Phases and estimate

| Step | Content | Estimate |
|---|---|---|
| 4a | `ld-io.js` + autosave move + Node tests | ½ day |
| 4b | `ld-files.js`: file bar, open, error box, save, examples, keys, drag and drop + browser test | 1 day |

## Done when

- Every file in `examples/` opens from the IDE and saves back to identical text.
- A broken file shows every problem with its path and leaves the current diagram untouched.
- Unsaved work is never lost silently (confirm before New / Open, autosave on reload).

## Not in Phase 4

- **Saving to the ESP32** (LittleFS on the device): later, with persistence (Phase 6–7).
- **Generate ST / Run from the Ladder tab**: Phase 5.

## Questions

1. **Save:** Chromium can write back to the opened file (File System Access API), so Save is a real
   save; elsewhere, and when the IDE is served from the device over plain `http://`, the browser only
   allows a **download**. Recommended: use the real save where the browser allows it, otherwise download.
   Alternative: always download.
2. **Examples menu:** include it, with a generated `examples/index.js` so it works from `file://` and the
   device (recommended; handy for the IEC tests), or leave it out?
3. **Saving with problems:** allow it with a warning (recommended: work in progress can be saved), or
   refuse to save until the file validates?
