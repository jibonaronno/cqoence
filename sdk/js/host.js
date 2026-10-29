// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Host glue for every SDK target. The CQ core (sdk/core, C) runs, in the PLC
// task: st-runtime.js (global STEngine), cq-sdk.js (global CQSDK), then this
// file, after it has built the global `cq` object. It replaces the
// ESP32-S3 firmware's own espusbncm/main/js/host.js (from step S4).
//
// The C task uses two entry points:
//   host.handle(text)  one JSON command from the IDE
//   host.tick()        advance execution; returns what to do next:
//                        0  idle (stopped / paused / no program): wait for a command
//                        1  running, between scan cycles: call again in ~1 ms
//                        2  scan cycle in progress: call again at once
(function (root) {
  "use strict";
  if (!root.STEngine) throw new Error("STEngine bundle not loaded");
  if (!root.CQSDK) throw new Error("CQSDK bundle not loaded");
  if (!root.cq) throw new Error("cq object missing (the CQ core builds it)");

  var platform = root.CQSDK.createPlatform(root.STEngine, root.cq);

  root.host = {
    handle: function (text) {
      platform.handle(text);
    },
    tick: function () {
      return platform.tick();
    }
  };
})(globalThis);
