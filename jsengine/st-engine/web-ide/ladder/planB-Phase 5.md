# Plan B, Phase 5: connecting the ladder to ST and the runtime

Status: **answered, "proceed" (2026-10-27): 1a, 2a, 3a, 4a, 5 yes.** **Phase 5 done** (5a–5d, 2026-10-28).
Builds on Phase 4 (files), plan C (EN/ENO), plan D (LD functions) and Phase 4d (TEST01 / Annex F).
`planB.md` items 21–24 are the original outline; this plan replaces item 21 and the "each tab keeps
its own source" rule of item 10 with the decisions below.

## Today

- **The Ladder tab checks its diagram.** After every edit it generates ST and test-compiles it in the
  page (`ld-check` / `ld-codegen.compileCheck`). That is where *"No problems. The generated ST
  compiles."* comes from. The generated ST is not shown and not sent anywhere.
- **The toolbar runs the ST Editor.** Compile and Run always send the ST Editor's text
  (`ide.js` `compile()` → `{ cmd: "load", src: editor.value }`), whichever tab is open.

## Decisions (user, 2026-10-27)

1. **The ST Editor stays editable.** It is one program, and the ladder writes its generated ST into it.
   The user may edit that ST or write their own program.
2. **A flag** records where the ST Editor's text comes from. When the user edits ST that was generated
   from the ladder, warn that the way is **one-way**: ST edits are not carried back into the ladder
   diagram.
3. **ST edits are never lost silently.** When the ST Editor holds the user's own text, or edited
   generated ST, and the user then edits the ladder diagram, warn and ask whether to **lose the ST
   edits** (replace them with the ladder's ST) or keep them.

## Design

### 5.1 The ST origin flag (`ld-stsync.js`, no DOM, Node-tested)

One state, stored next to the ST source in `localStorage` (`st-ide.source.origin`), so it survives a
reload:

| `origin` | Meaning | Set when |
|---|---|---|
| `"user"` | The ST Editor holds the user's own program | default for existing text; *Keep my ST* (5.3) |
| `"ladder"` | The ST Editor holds exactly the ST generated from the current ladder project | the ladder writes its ST into the editor |
| `"ladder-edited"` | It was generated, then the user edited it | the first edit after `"ladder"` |

The state also keeps:
- `ladderFile`: the name of the ladder file it came from;
- `generatedText`: the text that was written, so "edited" is a real text difference, not a keystroke
  that was undone;
- `previousText`: the ST that a replacement overwrote, for one-step **Restore** (question 4).

Pure functions: `classify(editorText, state)`, `onLadderChange(state)`, `onStEdit(state, text)`,
`replace(state, generated)`, `keep(state)`. Node tests cover every transition.

### 5.2 Editing generated ST: warn, one-way (decision 2)

- **The first edit** of the ST Editor while `origin === "ladder"` shows a warning: *"This ST was generated
  from the ladder diagram F03_FWD_REV_MON.ld.json. Edits here are not carried back to the ladder
  diagram: the conversion is one-way, ladder → ST. If you edit the ladder later, you will be asked
  whether to replace these ST edits."* The buttons are **Edit ST anyway** and **Cancel** (question 2).
  - **Edit ST anyway:** `origin` becomes `"ladder-edited"`, and the edit goes through.
  - **Cancel:** the editor keeps the generated text.
- **While `"ladder-edited"`**, a small badge in the ST Editor header says *"Generated from ladder,
  edited"*. Nothing else is asked until the ladder changes.

### 5.3 Editing the ladder while the ST Editor holds ST edits (decision 3)

When the ladder project changes (any undoable ladder edit, opening a ladder file, or New) and
`origin` is `"user"` or `"ladder-edited"`, a dialog opens:

> The ST Editor holds **your own ST program** / **edits to the generated ST**. The ladder diagram
> cannot read them back. Do you want to replace the ST Editor's text with the ST generated from the
> ladder? **Your ST edits will be lost.**
>
> [**Replace ST (lose my ST edits)**] [**Keep my ST**]

- **Replace ST:** the ST Editor gets the generated ST, and `origin` becomes `"ladder"`. The old text is
  kept for **Restore previous ST** (question 4).
- **Keep my ST:**
  - the ladder edit is applied, but the ST Editor is not touched, and `origin` becomes / stays `"user"`;
  - the Ladder tab shows a badge, *"ST Editor not from this diagram"*, with a **Replace ST now** button;
  - the dialog is not shown again for every later ladder edit (question 3), only when Compile / Run
    is pressed on the Ladder tab (5.4).
- **The ladder edit itself is never refused or undone by this dialog.** The ladder file stays the
  source of the diagram, and ladder undo works as before.

While `origin === "ladder"`, every ladder edit rewrites the ST Editor silently: the text is still
exactly the generated ST, so nothing can be lost (question 1).

### 5.4 Compile and Run

- **From the Ladder tab:**
  - with `origin === "ladder"`: regenerate if needed, then send the ST Editor's text (= the
    generated ST) through the existing `load` command;
  - otherwise: the 5.3 dialog first. *Replace* sends the generated ST. *Keep* sends the ST Editor's
    text as it is, with a console note that the running program is not this diagram and has no live
    view.
- **From the ST Editor:** as today, its text. If `origin === "ladder"`, the ladder's line map still
  applies (5.5, 5.6).
- **Breakpoints:** breakpoints set in the ST Editor are kept only while the text is unchanged. A
  replacement clears them, with a console note.

### 5.5 Errors back to the rung (planB item 24)

With `origin === "ladder"`, a compile error or runtime error line (array index, division by zero,
watchdog, …) is mapped through `codegen.lookup(map, line)` to its rung, element, `expr` / `execute`
text or POU source:
- the Problems list shows it with its path;
- clicking it selects the element, switching scope for LD FUNCTIONs as today;
- the rung is marked red.

`converterBug` errors are reported as such. With any other `origin`, errors stay in the ST Editor
only.

### 5.6 Live view (planB item 23, ENO deferred from plan C)

With `origin === "ladder"` and the PLC running or paused, the existing `vars` poll reads:
- the variables used on the rungs;
- the hidden `LD_ENO_n` / `LD_P_n` / `LD_RT_n` values;
- block outputs (`T1.Q`), array elements (`STK[PTR]`), and `PTR` itself.

The canvas then colours:
- contacts that conduct;
- energised coils;
- power flow along each rung, worked out in the page from those values and the rung tree, so no
  extra ST is generated;
- the ENO of function boxes and blocks, with failing boxes in their own colour;
- the current values of box inputs and outputs, shown as small labels.

The poll covers only the visible rungs. While running it is read-only, and forcing stays in Watch.

### 5.7 Target

The same `load` command works for the simulator and the ESP32 (`/ws`). No firmware change is
expected; this is checked on the device if one is connected, otherwise on the simulator.

## Steps

| Step | Content | Checked by |
|---|---|---|
| **5a** | `ld-stsync.js` (5.1), writing the generated ST into the ST Editor, the warnings and dialogs (5.2, 5.3), the badges, Restore | Node (state machine), Chromium scripts for every dialog path |
| **5b** | Compile / Run from the Ladder tab (5.4), errors back to the rung (5.5) | Node (line map lookups on TEST01 files), Chromium |
| **5c** | Live view, including ENO (5.6) | Chromium with TEST01 F03, F04, F07 running in the simulator |
| **5d** | The README and `FORMAT-v2.md` notes, and the TEST01 README "run it" section | n/a |

## Questions

1. **When does the ladder write its ST into the ST Editor?** (a) On every ladder edit, while
   `origin === "ladder"`, so the ST Editor always shows the current diagram (proposed); or (b) only on
   Compile / Run from the Ladder tab or a **Generate ST** button.
2. **Editing generated ST:** a dialog at the first edit with **Edit ST anyway / Cancel** (proposed), or
   only a non-blocking banner and a console warning?
3. **After *Keep my ST*:** ask again only on Compile / Run from the Ladder tab and through the **Replace
   ST now** badge (proposed), or on every later ladder edit?
4. **Restore:** keep the text a replacement overwrote, so **Restore previous ST** can bring it back once
   (proposed, stored in `localStorage`)? Or no restore, since the dialog already warned?
5. **New program:** when the ST Editor holds the default example (never edited by the user), may the
   first ladder edit replace it without asking (proposed)?

## Answers (user, 2026-10-27)

1. **(a)** The ST Editor follows every ladder edit while it holds unedited generated ST.
2. **(a)** A dialog at the first edit of generated ST: **Edit ST anyway** / **Cancel** (Escape = Cancel).
3. **(a)** After **Keep my ST**, ask again only on Compile / Run from the Ladder tab and through
   **Replace ST now**.
4. **(a)** **Restore previous ST** brings back, once, the text a replacement overwrote (`localStorage`).
5. **Yes.** The untouched default example is replaced at the first ladder edit without asking.

## Step 5a: done

- **`ld-stsync.js`** (no DOM): the state machine. A fourth origin, **`"default"`**, marks the
  untouched example (answer 5); its first edit makes it `"user"`. `kept` records *Keep my ST*
  (answer 3). Tests: `test/ld-stsync.test.js`.
- **`ld-stlink.js`**: the dialogs, the **origin bar** above the ST Editor (*Generated from ladder* /
  *Generated from ladder, edited* / *Your own ST*, **Replace ST now**, **Restore previous ST**) and the
  Ladder tab badge *ST Editor not from this diagram* with **Replace ST now**.
- **`ld-tab.js`**: every real project change (edit, undo / redo, open, New) calls the link.
- **`ide.js`**: `app.setSource(text, options)` replaces the text from another tab (and clears
  breakpoints, with a console note); a typed edit is announced as `{ evt: "ide-source-edit" }`.
- **Rules chosen while building it:**
  - The ladder writes only ST that **compiles**. While the diagram has problems, the ST Editor keeps
    the last good version, and nothing is asked.
  - The first edit of generated ST is already in the text when the dialog opens; **Cancel** puts the
    generated text back (breakpoints kept).
  - **Restore** counts as *Keep my ST*. On edited generated ST it asks first (those edits would go).
  - Saved ST from before Phase 5 (no origin stored) is the user's (`"user"`), unless it is exactly the
    default example.

## Step 5b: done

- **Compile / Run in the Ladder tab** (`ide.js` `compileGate`, `ld-stlink.js` `beforeRun`):
  - ST Editor holds this diagram's ST, or the untouched default example: it is written if needed and
    sent, without a dialog;
  - your own ST or edited generated ST (also after *Keep my ST*): the dialog, with **Replace ST and
    run**, **Keep my ST and run** (console note: not this diagram) and **Cancel** (Escape = Cancel,
    nothing is sent);
  - the diagram has problems: nothing is sent; the console says why.
  - **Resume** (Run while paused) and the ST Editor tab's buttons are never gated.
- **Errors back to the rung** (`ld-codegen.explain`, `ld-tab.js`): when the text sent is exactly the
  diagram's generated ST (from either tab), its line map is kept. A PLC compile error or runtime error
  then becomes a problem *"PLC stopped: … (ST line n)"* at its rung, element, `expr` / `execute` line or
  POU source: listed in Problems, the rung is marked and selected. A compile error outside user text
  is reported as a converter bug. If the diagram was edited after it was sent, the problem has no path
  and says so. These problems clear on the next load and when the PLC runs again.
- Tests: `test/ld-runerrors.test.js` (an `STK[PTR]` index error in TEST01 F04 maps to its PUSH_STK
  rung; every map line of every TEST01 file resolves).

## Step 5c: done

- **When:** the PLC runs or is paused in exactly this diagram's ST (the text sent was the generated
  ST, and the diagram has not changed since), and the PROGRAM tab is shown. A **LIVE · read-only**
  badge is shown; edits, undo and redo are refused with a console note until Stop. Opening another
  file is still allowed (the live view then ends).
- **Values:** the existing `vars` poll (4 per second while running, once at a pause). It already
  returns every variable, so there is no separate poll of the visible rungs. Located variables are
  read under their address (`%IX0.2`), elements as `STK[3]` (the watch list holds the first 100).
- **Power** (`ld-live.js`, no DOM in `evaluate`): worked out in the page from the rung trees and those
  values, TRUE / FALSE / unknown:
  - NO / NC contacts from their variable, P / N contacts from the hidden `LD_RT_n.Q` / `LD_FT_n.Q`;
  - compare boxes evaluated in the page (numbers, TIME in ms, equal texts);
  - blocks: the power-out pin of the instance (`T1.Q`, `FWD_MON.ALRM`, `…ENO`);
  - function boxes: their `LD_ENO_n`; a box with power in and ENO FALSE is drawn as **failing** (red);
  - an ST condition (`expr`) from its hidden `LD_C_n` (fix 2, below).
  `ld-codegen` now returns `nodes` (node id → hidden names) for this.
- **Drawing:** each layout wire carries the power it shows (`rail`, `in:id`, `out:id`, `rung:id`).
  Powered wires are green and thick; a closed contact, a TRUE condition box and an energised coil are
  green; box pins show `operand=value` (result pins the value alone) in yellow; the tooltip lists the
  values. While live, the layout leaves room for 13 characters next to every box pin that names a
  variable (fix 5, below), so the diagram is wider; Stop brings the normal layout back.
- **Limits** (explained to the user 2026-10-27):
  1. Values are those at the end of the last scan: a rung that reads a variable written by a later
     rung can look inconsistent for one scan, and a one-scan pulse (P / N contact) is usually missed,
     because values are read 4 times a second and the PLC scans about 10 times a second.
  2. ~~ST conditions unknown~~ **fixed:** the generator stores each `expr` result in a hidden BOOL
     `LD_C_n` (`FORMAT-v2.md` §4.1, §5, §9 updated) and the live view reads it.
  3. LD FUNCTION bodies have no live view: a function keeps no values after its call.
  4. The watch list holds the first 100 elements of an array, so `STK[PTR]` has no value above 99.
  5. ~~Value labels running into the next element~~ **fixed:** room is left for the values while live.
- Tests: `test/ld-live.test.js` (F03 contacts / FB / coils, F04 edge contact, ADD box ENO and result,
  every layout wire of every TEST01 file has an evaluated power key).

## After 5c (user requests, 2026-10-28)

- **Fix:** a function box's result pin showed its hidden result (0 in a scan where the box did not
  run) under the name of its `out` variable; it now shows the `out` variable.
- **"What it does"** in the property panel (`ld-help.js`): operation, inputs and outputs with IEC types,
  connections and meanings. User POUs use their **Description** (the POU `comment`, now editable).
  Fixed on the way: function boxes threw `isValue is not defined` before *Result to*.
- **Collapsible panels** in the Ladder tab: properties, console / problems, side panels.

## Step 5d: done

- Repo `README.md`, *Ladder and ST together (Phase 5)*.
- `FORMAT-v2.md` §6 (the generator's `nodes` and what the line map is used for), §10 (live view).
- `tests/TEST01/README.md`, *Run it*, with F04 values checked in the engine.
