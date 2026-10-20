# Patch for `engine-js/index.js` (source) – Phase 0

`st-runtime.js` in this folder is already patched. Apply the same change to the
real source so `npm run bundle` keeps it. Four edits, no behaviour change:

```js
// 1. lexer import: also take KEYWORDS
const { tokenize, KEYWORDS } = require("./lexer");

// 2. image import: also take fits; add three requires after it
const { ProcessImage, parseAddress, fits } = require("./image");
const stdlib    = require("./stdlib");
const functions = require("./functions");
const types     = require("./types");

// 3. extend module.exports
module.exports = {
  tokenize, parse, compile,
  VirtualMachine, ScanScheduler, Debugger, Runtime, Protocol, ProcessImage, parseAddress,
  // Used by the ladder editor (ladder/ld-*.js):
  stdlib, functions, types, KEYWORDS, fits
};
```

Then run `npm run bundle`. Check: `node test/phase0.test.js`.

What the ladder editor reads from these:

| Export | Used for |
|---|---|
| `STEngine.stdlib.FB_DEFS` | block palette, pin names and pin types |
| `STEngine.functions.isStandardFunction` | allowed names in `action` elements |
| `STEngine.types.isElementaryType` | allowed variable types |
| `STEngine.KEYWORDS` | reserved-word check for names |
| `STEngine.parseAddress`, `STEngine.fits` | `%IX0.0` address check, type/size fit |