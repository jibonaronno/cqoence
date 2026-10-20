// Firmware host glue. Embedded in the firmware image and run after the engine
// bundle (st-runtime.js, global STEngine). It connects the portable Runtime and
// Protocol to the natives from js_bindings.c (sys.millis, net.send) and gives
// the C runtime task two entry points:
//
//   host.handle(text)  one JSON command from the IDE (WebSocket /ws)
//   host.tick()        advance execution; the result tells the task what next:
//                        0  idle (stopped/paused/no program): wait for a command
//                        1  running, between scan cycles: call again in ~1 ms
//                        2  scan cycle in progress: call again immediately
(function (root) {
  "use strict";
  var engine = root.STEngine;
  if (!engine) throw new Error("STEngine bundle not loaded");

  var runtime = new engine.Runtime({
    clock: sys.millis,
    cycleTimeMs: 100,
    budget: 2000,
    statsIntervalMs: 500
  });
  var protocol = new engine.Protocol(runtime, net.send);

  root.host = {
    handle: function (text) {
      protocol.handle(text);
    },
    tick: function () {
      if (runtime.tick() !== "running") return 0;
      return runtime.scheduler.cycleActive ? 2 : 1;
    }
  };
})(globalThis);
