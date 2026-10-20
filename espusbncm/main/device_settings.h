#pragma once

#include <stdint.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

#define DEVICE_SETTINGS_IP_STRING_MAX_LEN 16
#define DEVICE_SETTINGS_MODBUS_ROLE_MAX_LEN 7
#define DEVICE_SETTINGS_RESERVED_SIZE_BYTES 2048

typedef enum {
    DEVICE_MODBUS_ROLE_MASTER = 0,
    DEVICE_MODBUS_ROLE_SLAVE = 1,
} device_modbus_role_t;

esp_err_t device_settings_init(void);

const char *device_settings_get_ip_address(void);
const char *device_settings_get_subnet(void);
const char *device_settings_get_gateway(void);
const char *device_settings_get_modbus_role(void);
const char *device_settings_get_modbus_slave_id_string(void);
uint8_t device_settings_get_modbus_slave_id(void);

esp_err_t device_settings_set_ip_address(const char *value);
esp_err_t device_settings_set_subnet(const char *value);
esp_err_t device_settings_set_gateway(const char *value);
esp_err_t device_settings_set_modbus_role(const char *value);
esp_err_t device_settings_set_modbus_slave_id(const char *value);

#ifdef __cplusplus
}
#endif
