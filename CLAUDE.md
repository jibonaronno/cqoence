<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# Notes for coding sessions in this repository

## Licensing and file headers (decided by the project owner, 2026-10-29)

- **Software** (engine, IDE, firmware, SDK, tools, tests, docs): **Apache-2.0** (`LICENSE`).
- **Hardware** (everything in `hardware/`): **CERN-OHL-P-2.0** (`hardware/LICENSE`).
- **CQOENCE** is the owner's software and product **trademark**: not licensed (`TRADEMARKS.md`).
- The project will be published as open source. `NOTICE` lists the copyright and third-party parts.

Every **new** file written in this repository starts with an SPDX header, in the file's comment
syntax, before anything else, including `"use strict"` and `#pragma once`. The one exception is
`<!doctype html>`, which stays first; put the header right after it:

```
// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0
```

| File type | Form |
|---|---|
| `.js` `.c` `.h` `.css` | `// ...` lines (C files may use `/* ... */`) |
| `.py` `CMakeLists.txt` `.cmake` `.sh` `.yml` `.csv` `Kconfig*` | `# ...` lines |
| `.md` `.html` `.svg` | `<!-- ... -->` block |
| `.json`, `.ld.json` and other formats without comments | no header (covered by the root `LICENSE`) |
| files in `hardware/` | `CERN-OHL-P-2.0` instead of `Apache-2.0` (see `hardware/README.md`) |

Rules:

- Use the year the file is created. Do not change the year of existing headers.
- **Generated files**: the generator writes the header into its output; never hand-edit the output.
- **Existing files without a header**: add the header when the file is next changed for another
  reason, unless the owner asks for a sweep. (A sweep that changes generator output must also
  regenerate golden files; see `jsengine/st-engine/web-ide/ladder/README.md`.)
- **Third-party code** keeps its own licence and headers; never add the CQOENCE header to it:
  `espusbncm/components/jerryscript/jerryscript-3.0.0/`, `espusbncm/jsladderplc/` (origin and
  licence unknown), `**/libraries/`, ESP-IDF managed components. Record new third-party parts in
  `NOTICE`.
- Do not copy code from sources whose licence is incompatible with Apache-2.0 (e.g. GPL-2.0-only,
  "non-commercial" licences).
- Commit messages keep the attribution lines the session asks for; no model names in files.

## Before the repository is made public (open items, owner to decide)

- Remove the IEC 61131-3 standard copies (`06.IEC-61131-3.pdf`, `07.IEC-61131-3-Edit.pdf`,
  `08.IEC-61131-3-Overview.pdf`, `pdf_to_markdown_files/`) and other third-party PDFs (PLCopen,
  `Annex A-E...pdf`, `Structuring Program Development...pdf`, `Fiber Optic 2mm duplex.pdf`):
  copyrighted by their publishers. Short clause quotes in our own docs are fine.
- Clarify or remove `espusbncm/jsladderplc/` (someone else's project, no licence file).
- Removed files stay in git history: clean the history or start the public repository fresh.

## Where the project's working notes are

- Latest session summary: `jsengine/st-engine/web-ide/ladder/11.Session Summary 2026-10-28.md`
  (or the newest numbered summary the owner attaches).
- SDK / hardware-layer plan: `19.PLC SDK Plan.md`; hardware models (HLPD-V1 … V5): `20.Hardware Models Plan.md`.
- ESP32-S3 firmware on the SDK: `sdk/ports/esp32s3/README.md`; **problems met on the real board,
  their causes and how to debug the next one: `sdk/ports/esp32s3/BRINGUP.md`** (read it before
  debugging the firmware or its web server).
- Ladder developer guide: `jsengine/st-engine/web-ide/ladder/README.md`.
- Engine overview, build and test commands: `README.md`.
