/*
 * Hardware abstraction bindings available to JavaScript as globalThis.hal.
 */

#include "js_hal_bindings.h"

#include <stdio.h>

#include "esp_mac.h"

static void set_property(jerry_value_t object, const char *name, jerry_value_t value)
{
    jerry_value_free(jerry_object_set_sz(object, name, value));
    jerry_value_free(value);
}

/** Call from thisfile->js_hal_bindings_register(...) */
static jerry_value_t chip_id_handler(const jerry_call_info_t *call_info, const jerry_value_t args[],
                                     const jerry_length_t args_count)
{
    (void)call_info;
    (void)args;
    (void)args_count;

    jerry_value_t result = jerry_object(); // Object to be returned.

    uint8_t mac[6] = { 0 };
    esp_err_t err = esp_efuse_mac_get_default(mac); // get the default MAC address which serves as the chip ID
    if (err != ESP_OK) {
        set_property(result, "ok", jerry_boolean(false));
        set_property(result, "err", jerry_number(3));
        set_property(result, "chipId", jerry_string_sz(""));
        return result;
    }

    char chip_id[13];
    snprintf(chip_id, sizeof(chip_id), "%02X%02X%02X%02X%02X%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);

    /** Preparing the object for return values. */
    set_property(result, "ok", jerry_boolean(true));
    set_property(result, "err", jerry_number(0));
    set_property(result, "chipId", jerry_string_sz(chip_id));
    return result;
}

/** Call from js_bindings.c->js_bindings_register(...) */
void js_hal_bindings_register(jerry_value_t global)
{
    jerry_value_t hal = jerry_object();
    set_property(hal, "chipId", jerry_function_external(chip_id_handler));
    set_property(global, "hal", hal);
}
