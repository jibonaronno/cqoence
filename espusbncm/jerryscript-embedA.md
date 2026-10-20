# Embedding JerryScript into ESP-IDF for ESP32S3
It is required to use PSRAM to handle JerryScript Engine.

## Source files for binding JS Engine `js_bindings.h` `js_bindings.c` `js_runtime.h` `js_runtime.c`
C Function bindings with JS is visible in `js_bining.c` and `js_binding.h` . It passes a func pointer 
as:
```c
void js_bindings_register(js_bindings_send_fn send)
{
    s_send = send;
    jerry_value_t global = jerry_current_realm();

    set_property(global, "print", jerry_function_external(print_handler));

    jerry_value_t sys = jerry_object();
    set_property(sys, "millis", jerry_function_external(millis_handler));
    set_property(global, "sys", sys);

    jerry_value_t net = jerry_object();
    set_property(net, "send", jerry_function_external(send_handler));
    set_property(global, "net", net);

    jerry_value_free(global);
}
```
Later in `js_runtime.c` This `js_binding_register` function is called in `static bool engine_start(void)` function.
Native functions exposed to JavaScript. This is the only C <-> JS surface the engine bundle and host.js rely on:
So Native function mean the C functions are exposed to JS. So C and JS can call each other this way.
