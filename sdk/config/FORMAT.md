<!--
SPDX-FileCopyrightText: 2026 The CQOENCE Authors
SPDX-License-Identifier: Apache-2.0
-->

# The device configuration file, `device-config.json`

The settings of **one device**, not of its PLC program: they stay when a new program is loaded.
The file lives in the device's file store (`/plc` on the ESP32-S3, `<data>/files` on the PC port)
and is edited in the IDE's **Device settings** page. Every CQOENCE model reads the same format and
uses the parts it has hardware for. Decided in `19.PLC SDK Plan.md`, section 9; a requirement for
HLPD-V2 to V5 (`20.Hardware Models Plan.md`, section 7).

The checks are in `sdk/js/config.js`, shared by the device and the IDE, so both accept and refuse
the same files.

## Versions

| Version | Date | Change |
|---|---|---|
| **1.0** | 2026-10-30 | first version |

`"version": "MAJOR.MINOR"`.

- A **minor** version (1.1, 1.2 …) only **adds** optional keys. Firmware for 1.0 reads a 1.3 file:
  it uses what it knows and **keeps** the other keys (they stay in the file when the IDE saves it).
- A **major** version (2.0) may change or remove keys. Firmware that finds a newer major version
  does not apply the file: it uses the network settings of the NVRAM copy (below) or the board's
  defaults, and the IDE shows why.
- Every change of the format gets a row in the table above, and the checks in `sdk/js/config.js`.

## Version 1.0

```json
{
  "format": "cq-device-config",
  "version": "1.0",
  "device": { "name": "Line 3 pump PLC", "location": "Hall B" },
  "interfaces": [
    { "name": "USB0", "mode": "static", "ip": "192.168.20.1", "prefix": 24 },
    { "name": "ETH0", "mode": "static", "ip": "10.0.0.50", "prefix": 24, "gateway": "10.0.0.1", "dns": ["10.0.0.1"] },
    { "name": "WLAN0", "enabled": true, "mode": "dhcp", "role": "station", "ssid": "plant-net", "password": "…" }
  ],
  "serial": [
    { "name": "UART0", "role": "plc", "baud": 115200, "dataBits": 8, "parity": "none", "stopBits": 1 },
    { "name": "RS485_1", "baud": 19200, "parity": "even" }
  ],
  "modbus": {
    "slave": {
      "enabled": true,
      "unitId": 1,
      "tcp": { "enabled": true, "port": 502, "interfaces": ["ETH0", "USB0"] },
      "rtu": { "enabled": false, "serial": "RS485_1" }
    }
  },
  "expansions": [
    { "name": "IO-1", "kind": "io", "ip": "10.0.0.71", "protocol": "modbus-tcp", "unitId": 1 },
    { "name": "Panel", "kind": "hmi", "ip": "10.0.0.90" }
  ]
}
```

Every section and key except `format` and `version` is optional: what is missing comes from the
board (`board.json`: interface addresses, baud rates) or from the defaults below. An empty
`{ "format": "cq-device-config", "version": "1.0" }` is the factory configuration.

| Key | Values | Default |
|---|---|---|
| `device.name`, `device.location` | text, up to 64 characters; shown by the IDE | the model's name, "" |
| `interfaces[]` | one entry per IP interface **of this model** (`USB0`, `ETH0`, `WLAN0` …: the `network` names of its `board.json`) | |
| `.enabled` | `true` / `false` | `true` (Wi-Fi: `false`) |
| `.mode` | `"static"` or `"dhcp"` | static when `board.json` gives an address |
| `.ip`, `.prefix` | IPv4 address, 0–32; required when static | from `board.json` |
| `.gateway`, `.dns` | IPv4 address; a list of up to 2 | none |
| `.role`, `.ssid`, `.password` | Wi-Fi only: `"station"` / `"access-point"`, up to 32 / 64 characters | `"station"`, "", "" |
| `serial[]` | one entry per serial port **of this model** (`UART0`, `RS485_1` …) | |
| `.role` | only a port shared with the console (HLPD-V1's `UART0`): `"plc"` or `"console"` | `"plc"` |
| `.baud` | 300–4000000 | the port's `rate` in `board.json` |
| `.dataBits`, `.parity`, `.stopBits` | 7 / 8; `"none"` / `"even"` / `"odd"`; 1 / 2 | 8, `"none"`, 1 |
| `modbus.slave.enabled`, `.unitId` | `true` / `false`; 1–247 | `false`, 1 |
| `modbus.slave.tcp` | `enabled`, `port` (1–65535), `interfaces` (names) | on, 502, all |
| `modbus.slave.rtu` | `enabled`, `serial` (a port name; needed when enabled) | off |
| `expansions[]` | `name` (1–32 characters, unique), `kind` (`io`, `sensor`, `console`, `hmi`, `other`), optional `ip`, `port`, `protocol`, `unitId` | none |

Not in this file: the **Modbus master's list of slaves** belongs to the PLC project (step S7);
reading and writing the expansion modules (remote I/O) is also S7, version 1.0 keeps a list only.

## Rules

- **Names** must be those of the model; the device refuses others, the IDE offers only them.
- **A file with errors is not applied.** The device keeps working with the network settings of
  the NVRAM copy (or the defaults) and reports every error with its place (`interfaces[0].ip: must
  be an IPv4 address …`) in the IDE.
- **Saving** goes through a temporary file and a rename, so a reset during a save keeps the old file.
- **Passwords:** the Wi-Fi password is in the file (owner's decision). Anyone who can open the IDE
  on the device can read it: the IDE masks it, and "Save to PC" leaves it out unless asked.
- **When settings apply:** network settings at **power-up** and with **Apply and restart** in the
  IDE; serial settings and a port's `role` the next time a program opens the port; Modbus with S7.

## The NVRAM copy of the network settings

Whenever the network settings are saved, and when the file at start-up differs from it, the device
also writes them to the last 512 bytes of NVRAM (`CQ_NETCFG_BYTES`, `sdk/core/cq_netcfg.c`). A port
reads this copy at power-up, before the program engine runs (`cq_core_netcfg_get()` in
`cq_port.h`), so the device comes up at its last address **even when the file is missing or
broken**. **Reset to factory settings** deletes both.

```
CQNET1
name|enabled|mode|ip|prefix|gateway|dns1|dns2|role|ssid|password
```

One line per interface; `%`, `|` and line breaks inside a value are written as `%25`, `%7C`, `%0A`.

## The IDE protocol

| Command | Answer |
|---|---|
| `{ "cmd": "cfgGet" }` | `{ "evt": "config", "config", "source", "errors", "restartNeeded", "version", "restartSupported" }`; `source`: `file`, `defaults` or `nvram` |
| `{ "cmd": "cfgSet", "config", "restart" }` | `{ "evt": "configSaved", "restartNeeded", "restarting" }`, or `{ "evt": "error", "cmd": "cfgSet", "msg", "errors": [{ "path", "msg" }] }` |
| `{ "cmd": "cfgReset", "restart" }` | `{ "evt": "configSaved", … }` |

The `info` answer carries `config: { name, location, configSource, restartNeeded }` and the
`peripherals` with the reason when one cannot be used (`"role console in the device configuration"`).
