// Default PLC I/O map for an ESP32-S3-WROOM-1 DevKitC-1 (board v1.1):
// 8 digital inputs, 10 digital outputs, 6 analog inputs.
//
// Pins kept free: GPIO19/20 (native USB, used by the USB-NCM link), GPIO43/44
// (UART0 console), GPIO0/3/45/46 (strapping), GPIO35-37 (octal PSRAM on N8R8 /
// N16R8 modules), GPIO38 (on-board RGB LED on v1.1). Analog inputs use ADC1
// only, because ADC2 is not available while Wi-Fi runs. GPIO39-42 are the JTAG
// pins; they are free because JTAG over USB is not used.
//
// Bytes 0-3 of %I stay for up to 32 digital inputs (%IX0.0-%IX3.7), so the
// analog words start at %IW2 (bytes 4-5).
//
// Kept as a .js file holding JSON-shaped data so it loads with a <script> tag
// from file://, the dev server and the device alike.
"use strict";

(function (root, profile) {
  if (typeof module === "object" && module.exports) module.exports = profile;
  else root.LD.ioprofile.register(profile);
})(typeof self !== "undefined" ? self : this, {
  "profile": "esp32s3-devkitc-1",
  "title": "ESP32-S3-WROOM-1 DevKitC-1",
  "model": "Qoence HLPD v1.0",
  "digitalInputs": [
    { "name": "DI0", "address": "%IX0.0", "gpio": 8 },
    { "name": "DI1", "address": "%IX0.1", "gpio": 9 },
    { "name": "DI2", "address": "%IX0.2", "gpio": 10 },
    { "name": "DI3", "address": "%IX0.3", "gpio": 11 },
    { "name": "DI4", "address": "%IX0.4", "gpio": 12 },
    { "name": "DI5", "address": "%IX0.5", "gpio": 13 },
    { "name": "DI6", "address": "%IX0.6", "gpio": 14 },
    { "name": "DI7", "address": "%IX0.7", "gpio": 15 }
  ],
  "digitalOutputs": [
    { "name": "DO0", "address": "%QX0.0", "gpio": 16 },
    { "name": "DO1", "address": "%QX0.1", "gpio": 17 },
    { "name": "DO2", "address": "%QX0.2", "gpio": 18 },
    { "name": "DO3", "address": "%QX0.3", "gpio": 21 },
    { "name": "DO4", "address": "%QX0.4", "gpio": 39 },
    { "name": "DO5", "address": "%QX0.5", "gpio": 40 },
    { "name": "DO6", "address": "%QX0.6", "gpio": 41 },
    { "name": "DO7", "address": "%QX0.7", "gpio": 42 },
    { "name": "DO8", "address": "%QX1.0", "gpio": 47 },
    { "name": "DO9", "address": "%QX1.1", "gpio": 48 }
  ],
  "analogInputs": [
    { "name": "AI0", "address": "%IW2", "gpio": 1, "adc": "ADC1_CH0", "raw": [0, 4095] },
    { "name": "AI1", "address": "%IW3", "gpio": 2, "adc": "ADC1_CH1", "raw": [0, 4095] },
    { "name": "AI2", "address": "%IW4", "gpio": 4, "adc": "ADC1_CH3", "raw": [0, 4095] },
    { "name": "AI3", "address": "%IW5", "gpio": 5, "adc": "ADC1_CH4", "raw": [0, 4095] },
    { "name": "AI4", "address": "%IW6", "gpio": 6, "adc": "ADC1_CH5", "raw": [0, 4095] },
    { "name": "AI5", "address": "%IW7", "gpio": 7, "adc": "ADC1_CH6", "raw": [0, 4095] }
  ]
});
