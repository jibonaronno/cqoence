// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Runs the SDK's JavaScript tests (sdk/js/test/*.test.js) as part of
// `npm test`, which only discovers tests below jsengine/st-engine.

const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "..", "..", "sdk", "js", "test");
for (const name of fs.readdirSync(dir).sort()) {
  if (name.endsWith(".test.js")) require(path.join(dir, name));
}
