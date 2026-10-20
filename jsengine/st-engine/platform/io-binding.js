class IoBinding {
  constructor() {
    this.inputs = new Map();    // ST name -> { read }
    this.outputs = new Map();   // ST name -> { write }
  }

  bindInput(name, driver, channel) {
    this.inputs.set(name, { read: () => driver.read(channel) });
    return this;
  }

  bindOutput(name, driver, channel) {
    this.outputs.set(name, { write: value => driver.write(channel, value) });
    return this;
  }

  sample() {                    // hardware -> io map
    const io = {};
    for (const [name, port] of this.inputs) io[name] = port.read();
    return io;
  }

  commit(io) {                  // io map -> hardware
    for (const [name, port] of this.outputs) {
      if (Object.prototype.hasOwnProperty.call(io, name)) port.write(io[name]);
    }
  }
}

function createScanner(vm, binding, { clock = Date.now } = {}) {
  return function scanOnce() {
    const io = binding.sample();
    const result = vm.scan(io, { now: clock() });
    binding.commit(io);
    return { result, io };
  };
}

module.exports = { IoBinding, createScanner };
