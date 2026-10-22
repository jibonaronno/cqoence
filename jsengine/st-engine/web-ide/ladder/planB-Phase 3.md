# Phase 3: drawing and editing rungs

Status: done. The Ladder tab now draws the project as a ladder diagram and edits it:
- the palette;
- selection with the mouse and keyboard;
- insert in series or parallel;
- delete and rung moves;
- a property panel;
- a POU panel;
- undo/redo.

Every edit is checked as you go (Problems list and red outlines) and autosaved in the browser until Phase 4 adds files.
Compile/Run still use the ST Editor program until Phase 5.

## How to use it

1. **Start a rung:** with nothing selected, click a palette item. A contact starts a rung; a coil or box starts an always-powered rung.
2. **Insert next to the selection:** pick **Insert: After / Before / Branch** in the canvas toolbar, then click a palette item.
   - **After/Before** puts it in series, right or left of the selected element.
   - **Branch** puts it in a new parallel branch below.
   - With a **rung** selected, logic goes to the right end (Before: left end) and outputs to the end of the output list.
   - With an **output** selected, outputs go after (Before: before) it; logic goes to the end of the rung's logic.
3. **Branch around several elements:** select one element, press **Esc** (or **Parent**) to select its series or parallel group, then insert with **Branch**. For example, select `Start`, Esc, then Branch → `Start` and the new element in parallel. Select a parallel and insert **After** to add in series behind the whole group.
4. **Fill in the properties** in the panel under the diagram.
   - Variable fields suggest declared variables of a fitting type.
   - If you type a new name, a **Declare Name : BOOL** button creates it.
   - Placing a block (TON, CTU, a user FB) declares a fresh instance variable (`TON1`, `CTU1`, …). **New instance** makes another.

### Mouse and keyboard

| Action | Mouse | Keys (diagram focused) |
|---|---|---|
| Select an element or rung | click (the rung background selects the rung) | ←/→ within the rung, ↑/↓ between rungs |
| Select the enclosing group, then the rung | **Parent** | Esc |
| Edit in the property panel | double-click | Enter |
| Delete the selection | **Delete** | Delete / Backspace |
| Move the rung | **↑ / ↓** | Alt+↑ / Alt+↓ |
| New rung after the selection | **+ Rung** | Insert |
| Undo / redo | **Undo / Redo** | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) |

Text areas (ST condition, ST statements, POU source) apply on leaving the field or with Ctrl+Enter. Inside them, Ctrl+Enter no longer compiles the ST Editor program, and Ctrl+Z is the text area's own undo.

## Files

| File | Job | Tested in Node |
|---|---|---|
| `ld-layout.js` | Tree → positioned items and wires (FORMAT §10). Pure geometry. | `test/ld-layout.test.js` |
| `ld-render.js` | Layout → SVG. Each element is `<g class="ld-el" data-id>`; rungs have `<rect class="ld-rungbg" data-rung>`. | in the browser |
| `ld-edit.js` | `create` a palette element, `insert` relative to the selection, `remove`, `parent`, `moveRung`. | `test/ld-edit.test.js` |
| `ld-history.js` | Undo/redo snapshots. Each snapshot is the `model.toJSON` file text. | `test/ld-edit.test.js` |
| `ld-editor.js` | Canvas toolbar, selection, mouse and keyboard. Calls `ld-edit` inside `LadderTab.change()`. | in the browser |
| `ld-props.js` | Property panel for rungs, groups and every node kind, including block pins and power pins. | in the browser |
| `ld-pous.js` | **POUs** side tab: the file's own FUNCTION_BLOCKs/FUNCTIONs in ST (add from a template, rename, reorder, delete). | in the browser |
| `ld-model.js` | New `locatePath(project, path)`: maps a validation path to its rung and element. | `test/ld-edit.test.js` |
| `ld-tab.js` | Owns `selection` and `history`. `change(label, fn, after)` is one undoable step; a throwing `fn` is rolled back. Maps problems to element ids for the outlines. | in the browser |

Script order in `index.html`:
1. The Phase 1 modules, `ld-ioprofile`, and the profiles.
2. `ld-layout`, `ld-render`, `ld-history`, `ld-edit`, `ld-editor`, `ld-props`, `ld-pous`, `ld-vars`, `ld-ioview`, `ld-tab`.
3. `ide.js`, `tabs.js`.

The device build picks the new files up through its `ladder/*.js` glob.

## Drawing rules (`ld-layout.js`)

- **Shared wire height:** every element keeps its rung wire 32 px below its top edge, so series neighbours line up whatever their height.
- **Series** are laid left to right with a short wire between elements.
- **Parallel** branches stack downwards. Each one is padded with wire to the widest branch, and vertical rails join them on both sides.
- **Rails:** one left rail for all rungs. The right rail sits after the widest rung's logic, plus a gap, plus the widest output.
- **Outputs:**
  - Every rung's outputs are right-aligned to the right rail.
  - Several outputs stack downwards from one split point.
  - A rung with no output shows a dashed **+ output** placeholder.
- **Boxes:**
  - Text boxes (compare, ST condition, move, function, ST statements) grow with their text.
  - Lines longer than 40 characters are cut with "…"; after 8 lines the rest is replaced by "…". The full text is in the property panel and the tooltip.
- **Blocks:**
  - The power pins are on the rung wire, inputs on the left, outputs on the right.
  - Wired operands and targets are shown next to their pins, and the instance name above the box.
- **Labels:** contacts and coils show their variable above the symbol and its address (if any) below. A missing variable shows as red `???`.
- **Problems:** elements with problems get a red dashed outline. Their tooltip and the property panel list the messages. Clicking a problem selects its element (or the variable or POU it names).

`LD.layout.order(layout, rungId)` gives the left-to-right order used by the arrow keys.

## Autosave

The autosave (`localStorage` key `st-ide.ladder.project`) is written by this editor and often holds work in progress, such as a rung without an output yet. On reload it only needs a ladder header and the `variables`/`rungs` lists; everything else shows in the Problems list. Phase 4's **Open JSON** keeps the strict checks of FORMAT §7.

## Tests

- **Node:** `npm test` → 78 tests pass. New in this phase:
  - `ld-layout.test.js`: every element placed once, right-aligned outputs, no overlaps, shared wire heights, parallel padding and rails, text-box growth and clipping, block pins, empty rungs, arrow-key order.
  - `ld-edit.test.js`: building the motor latch through the editor's operations (it generates `Motor := (Start OR Motor) AND NOT Stop;` and passes all five load stages), insert positions, block instances, remove/parent/moves, history limits, `locatePath`.
- **Browser (Chromium, by hand, not in the repo):**
  - drawing the FORMAT §9 example;
  - building that rung entirely through the palette, Branch, Esc→parent, Declare and the property panel;
  - inserting a TON and wiring `PT`;
  - Ctrl+Z / Ctrl+Y;
  - arrow-key selection and Delete;
  - Insert and Alt+↑;
  - rung comments and ST statements with Ctrl+Enter (no stray compile);
  - clicking a problem to select its element;
  - adding an FB on the POUs tab, which then appears in the palette;
  - unfinished work surviving a reload.

  The Phase 2 checks still pass. No page errors.

## Notes for later phases

- **Phase 4 (`ld-io.js`):** Download/Open JSON. Open uses `LD.check.checkText` and never replaces the diagram on stages 1–4 errors. A successful open should `history.clear()` and reset the selection.
- **Phase 5:**
  - **Run:** Compile/Run on the Ladder tab sends `LD.codegen.generate(project).st`.
  - **Live view:** `ld-render.render(layout, state)` can take the `vars` poll values and add an `on` class to contacts and coils whose variable is TRUE; each item has `node.var`.
  - **Errors:** the line map plus `locatePath` already points compile errors at elements.
- **Not in v1 of the editor:** copy/paste and drag-and-drop. Both fit `ld-edit.js` (copy = clone a node with fresh ids from `model.newId`).
