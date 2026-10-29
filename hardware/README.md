<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: CERN-OHL-P-2.0
-->

# CQOENCE hardware

Schematics, PCB layouts, bill of materials, Gerber / fabrication files and enclosure drawings of
the CQOENCE PLC boards go in this folder.

## Licence

Everything in `hardware/` is licensed under the **CERN Open Hardware Licence Version 2 -
Permissive** (`CERN-OHL-P-2.0`, full text in [`LICENSE`](LICENSE)). Anyone may use, study,
modify, make and sell boards based on these designs, for personal and commercial use, and is not
required to publish their changes. The licence notices must be kept.

The software (firmware, engine, IDE, SDK) is under Apache-2.0 (see the root `LICENSE`). The
**CQOENCE name and logo are not licensed**: see the root `TRADEMARKS.md`.

## Marking the design files

Put this notice in every design file where the tool allows it (KiCad: the title block "Comment"
fields of each schematic sheet and a text item on the PCB's fabrication / user layer):

```
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: CERN-OHL-P-2.0
Source location: https://github.com/jibonaronno/cqoence
```

Generated fabrication outputs (Gerbers, drill files, BOM CSV) are covered by this folder's licence
and need no header of their own.

## Suggested layout

```
hardware/
  LICENSE                     CERN-OHL-P-2.0
  README.md                   this file
  hlpd-v1/                    one folder per board
    kicad/                    schematic and PCB sources
    fab/                      Gerbers, drill, pick-and-place, BOM
    docs/                     pinout, assembly notes, photos
```
