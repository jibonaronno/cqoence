// Minimal assertion harness usable under Node and JerryScript (no node: modules).

const log = typeof console !== "undefined" && typeof console.log === "function"
  ? message => console.log(message)
  : message => print(message);

let passed = 0;
let failed = 0;

function check(name, body) {
  try {
    body();
    passed++;
    log("ok   - " + name);
  } catch (error) {
    failed++;
    log("FAIL - " + name + ": " + (error && error.message ? error.message : error));
  }
}

function equal(actual, expected, label) {
  if (actual !== expected) {
    throw new Error((label ? label + ": " : "") +
      "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function near(actual, expected, label) {
  if (Math.abs(actual - expected) > 1e-9) equal(actual, expected, label);
}

function equalList(actual, expected, label) {
  equal(JSON.stringify(actual), JSON.stringify(expected), label);
}

function throws(body, pattern, label) {
  try {
    body();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (!pattern.test(message)) {
      throw new Error((label ? label + ": " : "") +
        "error " + JSON.stringify(message) + " does not match " + pattern);
    }
    return;
  }
  throw new Error((label ? label + ": " : "") + "expected an error matching " + pattern);
}

function finish() {
  log("");
  log(passed + " passed, " + failed + " failed");
  if (failed > 0) throw new Error(failed + " check(s) failed");
}

module.exports = { check, equal, near, equalList, throws, finish, log };
