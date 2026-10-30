// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Entry of the SDK's JavaScript, bundled by `npm run bundle` (in
// jsengine/st-engine) into dist/cq-sdk.js (firmware) and web-ide/cq-sdk.js
// (IDE), global CQSDK. Load it after st-runtime.js.
//
// Loaded after the engine bundle (global STEngine), it registers the SDK's
// function blocks at once, so the IDE's compiler, ladder palette and
// simulator know them without further calls. Node code calls
// fb.install(stdlib) itself.

const platform = require("./platform");
const fb = require("./fb/index");
const errors = require("./errors");
const config = require("./config");
const periph = require("./periph");

const root = typeof globalThis !== "undefined" ? globalThis : {};
if (root.STEngine && root.STEngine.stdlib) fb.install(root.STEngine.stdlib);

module.exports = {
  ABI: 1,
  createPlatform: platform.createPlatform,
  fb,
  errors,
  config,
  periph
};
