const { VirtualMachine } = require("../engine-js/vm");
const { IoBinding, createScanner } = require("../platform/io-binding");
const { MockDriver } = require("../platform/mock-driver");

const driver = new MockDriver({}, { strict: true })
  .defineInputs({ BUTTON: false })
  .defineOutputs({ GPIO_4: false });

const vm = new VirtualMachine(`
  VAR_INPUT  BUTTON : BOOL; END_VAR
  VAR_OUTPUT GPIO_4 : BOOL; END_VAR
  VAR        DELAY  : TON;  END_VAR
  DELAY(IN := BUTTON, PT := T#1s);
  GPIO_4 := DELAY.Q;
`);

const binding = new IoBinding()
  .bindInput("BUTTON", driver, "BUTTON")
  .bindOutput("GPIO_4", driver, "GPIO_4");

const scanOnce = createScanner(vm, binding, { clock: () => driver.clock() });

driver.setInput("BUTTON", true);
for (let n = 0; n < 12; n++) {       // 12 × 100 ms = 1.2 s
  scanOnce();
  driver.tick(100);
}

console.log(driver.get("GPIO_4"));   // true — PT elapsed
console.log(driver.history("GPIO_4")); // [false, true] — exactly one transition
