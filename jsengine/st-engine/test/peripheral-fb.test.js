const test = require("node:test");
const assert = require("node:assert/strict");

const stdlib = require("../engine-js/stdlib");
const { VirtualMachine } = require("../engine-js/vm");

test("FB_MOCK_PERIPH_CHIPID reads chip id and sends one IDE log on rising edge", () => {
  const prevHal = globalThis.hal;
  const prevNet = globalThis.net;
  const messages = [];

  try {
    globalThis.hal = {
      chipId: () => ({ ok: true, err: 0, chipId: "A1B2C3D4E5F6" })
    };
    globalThis.net = {
      send: text => messages.push(JSON.parse(text))
    };

    const fb = stdlib.instantiate("FB_MOCK_PERIPH_CHIPID");
    fb.ENABLE = true;
    fb.TRIG = true;
    fb.execute(0);

    assert.equal(fb.OK, true);
    assert.equal(fb.DONE, true);
    assert.equal(fb.ERR, 0);
    assert.equal(fb.CHIP_ID, "A1B2C3D4E5F6");
    assert.equal(messages.length, 1);
    assert.equal(messages[0].evt, "log");

    fb.execute(1);
    assert.equal(messages.length, 1, "no extra log while TRIG stays high");
  } finally {
    globalThis.hal = prevHal;
    globalThis.net = prevNet;
  }
});

test("FB_MOCK_PERIPH_CHIPID reports missing hal", () => {
  const prevHal = globalThis.hal;
  const prevNet = globalThis.net;

  try {
    delete globalThis.hal;
    delete globalThis.net;

    const fb = stdlib.instantiate("FB_MOCK_PERIPH_CHIPID");
    fb.ENABLE = true;
    fb.TRIG = true;
    fb.execute(0);

    assert.equal(fb.OK, false);
    assert.equal(fb.DONE, false);
    assert.equal(fb.ERR, 2);
  } finally {
    globalThis.hal = prevHal;
    globalThis.net = prevNet;
  }
});

test("ST program can call FB_MOCK_PERIPH_CHIPID", () => {
  const prevHal = globalThis.hal;
  const prevNet = globalThis.net;

  try {
    globalThis.hal = {
      chipId: () => ({ ok: true, err: 0, chipId: "112233445566" })
    };
    globalThis.net = { send: () => {} };

    const vm = new VirtualMachine(`
      VAR
        fb : FB_MOCK_PERIPH_CHIPID;
      END_VAR
      fb(ENABLE := TRUE, TRIG := TRUE);
    `);

    vm.run();
    const fb = vm.get("fb");
    assert.equal(fb.OK, true);
    assert.equal(fb.DONE, true);
    assert.equal(fb.CHIP_ID, "112233445566");
  } finally {
    globalThis.hal = prevHal;
    globalThis.net = prevNet;
  }
});
