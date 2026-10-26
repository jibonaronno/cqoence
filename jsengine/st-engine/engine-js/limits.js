// Implementation-dependent parameters (IEC 61131-3 requires these to be
// documented). Change them here only.

module.exports = {
  STRING_DEFAULT_LENGTH: 254,     // STRING / WSTRING without [n]
  STRING_MAX_LENGTH: 65535,
  ARRAY_MAX_ELEMENTS: 65536,      // per array, all dimensions together
  ARRAY_MAX_DIMENSIONS: 8,
  CALL_DEPTH: 32,                 // nested FUNCTION / FUNCTION_BLOCK calls
  WATCH_ARRAY_ELEMENTS: 100,      // elements per array shown by the debugger
  SOURCE_MAX_LENGTH: 64 * 1024,
  PROCESS_IMAGE_WORDS: 4000,      // default 16-bit words per %I / %Q / %M area
  PROCESS_IMAGE_MAX_WORDS: 65536,
  FILE_CHUNK_LENGTH: 16 * 1024,   // characters per fsRead / fsWrite message (WebSocket frame on device: 128 KB)
  FILE_MAX_LENGTH: 256 * 1024     // characters per PLC file (the service holds one file in RAM while it arrives)
};
