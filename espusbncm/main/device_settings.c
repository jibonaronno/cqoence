#include "device_settings.h"

#include <ctype.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <strings.h>
#include <string.h>

#include "esp_check.h"
#include "esp_log.h"
#include "nvs.h"
#include "nvs_flash.h"

static const char *TAG = "device_settings";

#define DEVICE_SETTINGS_NAMESPACE "devcfg"
#define DEVICE_SETTINGS_KEY "settings"
#define DEVICE_SETTINGS_MAGIC 0x44535631u
#define DEVICE_SETTINGS_VERSION 1u

#define DEFAULT_IP_ADDRESS "192.168.20.1"
#define DEFAULT_SUBNET "255.255.255.0"
#define DEFAULT_GATEWAY "192.168.20.1"
#define DEFAULT_MODBUS_SLAVE_ID 1u

typedef struct {
    uint32_t magic;
    uint16_t version;
    uint8_t modbus_role;
    uint8_t modbus_slave_id;
    char ip_address[DEVICE_SETTINGS_IP_STRING_MAX_LEN];
    char subnet[DEVICE_SETTINGS_IP_STRING_MAX_LEN];
    char gateway[DEVICE_SETTINGS_IP_STRING_MAX_LEN];
    uint8_t reserved[DEVICE_SETTINGS_RESERVED_SIZE_BYTES];
} device_settings_blob_t;

static device_settings_blob_t s_settings;
static bool s_initialized;
static char s_modbus_slave_id_string[4];

static void refresh_modbus_slave_id_string(void)
{
    snprintf(s_modbus_slave_id_string, sizeof(s_modbus_slave_id_string), "%u", (unsigned)s_settings.modbus_slave_id);
}

static bool is_valid_ipv4_string(const char *value)
{
    if (value == NULL) {
        return false;
    }

    size_t len = strlen(value);
    if (len < 7 || len > 15) {
        return false;
    }

    int dots = 0;
    int segment_value = 0;
    int segment_digits = 0;

    for (size_t i = 0; i <= len; ++i) {
        char c = value[i];
        if (c == '.' || c == '\0') {
            if (segment_digits == 0) {
                return false;
            }
            if (segment_digits > 1 && value[i - segment_digits] == '0') {
                return false;
            }
            if (segment_value > 255) {
                return false;
            }

            segment_value = 0;
            segment_digits = 0;

            if (c == '.') {
                ++dots;
                if (dots > 3) {
                    return false;
                }
            }
            continue;
        }

        if (!isdigit((unsigned char)c)) {
            return false;
        }

        segment_value = (segment_value * 10) + (c - '0');
        ++segment_digits;
        if (segment_digits > 3) {
            return false;
        }
    }

    return dots == 3;
}

static bool parse_modbus_role(const char *value, device_modbus_role_t *out_role)
{
    if (value == NULL || out_role == NULL) {
        return false;
    }

    if (strcasecmp(value, "master") == 0) {
        *out_role = DEVICE_MODBUS_ROLE_MASTER;
        return true;
    }
    if (strcasecmp(value, "slave") == 0) {
        *out_role = DEVICE_MODBUS_ROLE_SLAVE;
        return true;
    }
    return false;
}

static bool is_valid_settings_blob(const device_settings_blob_t *settings)
{
    if (settings == NULL) {
        return false;
    }

    if (settings->magic != DEVICE_SETTINGS_MAGIC || settings->version != DEVICE_SETTINGS_VERSION) {
        return false;
    }
    if (settings->modbus_role > DEVICE_MODBUS_ROLE_SLAVE) {
        return false;
    }
    if (settings->modbus_slave_id < 1 || settings->modbus_slave_id > 247) {
        return false;
    }
    if (!is_valid_ipv4_string(settings->ip_address)) {
        return false;
    }
    if (!is_valid_ipv4_string(settings->subnet)) {
        return false;
    }
    if (!is_valid_ipv4_string(settings->gateway)) {
        return false;
    }

    return true;
}

static void apply_defaults(device_settings_blob_t *settings)
{
    memset(settings, 0, sizeof(*settings));
    settings->magic = DEVICE_SETTINGS_MAGIC;
    settings->version = DEVICE_SETTINGS_VERSION;
    settings->modbus_role = DEVICE_MODBUS_ROLE_SLAVE;
    settings->modbus_slave_id = DEFAULT_MODBUS_SLAVE_ID;

    strlcpy(settings->ip_address, DEFAULT_IP_ADDRESS, sizeof(settings->ip_address));
    strlcpy(settings->subnet, DEFAULT_SUBNET, sizeof(settings->subnet));
    strlcpy(settings->gateway, DEFAULT_GATEWAY, sizeof(settings->gateway));
}

static esp_err_t save_settings_to_nvs(const device_settings_blob_t *settings)
{
    nvs_handle_t nvs;
    esp_err_t ret = nvs_open(DEVICE_SETTINGS_NAMESPACE, NVS_READWRITE, &nvs);
    if (ret != ESP_OK) {
        return ret;
    }

    ret = nvs_set_blob(nvs, DEVICE_SETTINGS_KEY, settings, sizeof(*settings));
    if (ret == ESP_OK) {
        ret = nvs_commit(nvs);
    }

    nvs_close(nvs);
    return ret;
}

static esp_err_t ensure_initialized(void)
{
    ESP_RETURN_ON_FALSE(s_initialized, ESP_ERR_INVALID_STATE, TAG, "Settings not initialized");
    return ESP_OK;
}

esp_err_t device_settings_init(void)
{
    if (s_initialized) {
        return ESP_OK;
    }

    nvs_handle_t nvs;
    esp_err_t ret = nvs_open(DEVICE_SETTINGS_NAMESPACE, NVS_READWRITE, &nvs);
    if (ret != ESP_OK) {
        return ret;
    }

    size_t required = sizeof(s_settings);
    ret = nvs_get_blob(nvs, DEVICE_SETTINGS_KEY, &s_settings, &required);
    nvs_close(nvs);

    if (ret == ESP_ERR_NVS_NOT_FOUND || required != sizeof(s_settings) || !is_valid_settings_blob(&s_settings)) {
        apply_defaults(&s_settings);
        ESP_RETURN_ON_ERROR(save_settings_to_nvs(&s_settings), TAG, "Failed to write default settings");
    } else if (ret != ESP_OK) {
        return ret;
    }

    refresh_modbus_slave_id_string();
    s_initialized = true;
    return ESP_OK;
}

const char *device_settings_get_ip_address(void)
{
    return s_settings.ip_address;
}

const char *device_settings_get_subnet(void)
{
    return s_settings.subnet;
}

const char *device_settings_get_gateway(void)
{
    return s_settings.gateway;
}

const char *device_settings_get_modbus_role(void)
{
    return s_settings.modbus_role == DEVICE_MODBUS_ROLE_MASTER ? "master" : "slave";
}

const char *device_settings_get_modbus_slave_id_string(void)
{
    return s_modbus_slave_id_string;
}

uint8_t device_settings_get_modbus_slave_id(void)
{
    return s_settings.modbus_slave_id;
}

esp_err_t device_settings_set_ip_address(const char *value)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Settings not initialized");
    ESP_RETURN_ON_FALSE(is_valid_ipv4_string(value), ESP_ERR_INVALID_ARG, TAG, "Invalid IP address");

    strlcpy(s_settings.ip_address, value, sizeof(s_settings.ip_address));
    return save_settings_to_nvs(&s_settings);
}

esp_err_t device_settings_set_subnet(const char *value)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Settings not initialized");
    ESP_RETURN_ON_FALSE(is_valid_ipv4_string(value), ESP_ERR_INVALID_ARG, TAG, "Invalid subnet");

    strlcpy(s_settings.subnet, value, sizeof(s_settings.subnet));
    return save_settings_to_nvs(&s_settings);
}

esp_err_t device_settings_set_gateway(const char *value)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Settings not initialized");
    ESP_RETURN_ON_FALSE(is_valid_ipv4_string(value), ESP_ERR_INVALID_ARG, TAG, "Invalid gateway");

    strlcpy(s_settings.gateway, value, sizeof(s_settings.gateway));
    return save_settings_to_nvs(&s_settings);
}

esp_err_t device_settings_set_modbus_role(const char *value)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Settings not initialized");

    device_modbus_role_t role;
    ESP_RETURN_ON_FALSE(parse_modbus_role(value, &role), ESP_ERR_INVALID_ARG, TAG, "Invalid modbus role");

    s_settings.modbus_role = (uint8_t)role;
    return save_settings_to_nvs(&s_settings);
}

esp_err_t device_settings_set_modbus_slave_id(const char *value)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Settings not initialized");
    ESP_RETURN_ON_FALSE(value != NULL && value[0] != '\0', ESP_ERR_INVALID_ARG, TAG, "Empty slave id");

    char *end = NULL;
    long parsed = strtol(value, &end, 10);
    ESP_RETURN_ON_FALSE(end != value && *end == '\0', ESP_ERR_INVALID_ARG, TAG, "Invalid slave id");
    ESP_RETURN_ON_FALSE(parsed >= 1 && parsed <= 247, ESP_ERR_INVALID_ARG, TAG, "Slave id out of range");

    s_settings.modbus_slave_id = (uint8_t)parsed;
    refresh_modbus_slave_id_string();
    return save_settings_to_nvs(&s_settings);
}
