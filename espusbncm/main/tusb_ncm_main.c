/*
 * SPDX-FileCopyrightText: 2023-2025 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Unlicense OR CC0-1.0
 */

/* DESCRIPTION:
 * ST PLC firmware. Exposes a standalone USB NCM network interface with a
 * static IP address, serves the Web IDE over HTTP and connects the /ws
 * WebSocket to the ST runtime running in JerryScript on core 1.
 * Networking (TinyUSB, lwIP, HTTP server) runs on core 0.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_log.h"
#include "esp_check.h"
#include "esp_event.h"
#include "esp_littlefs.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "nvs_flash.h"

#include "tinyusb.h"
#include "tinyusb_default_config.h"
#include "tinyusb_net.h"

#include "device_settings.h"
#include "sdkconfig.h"
#include "web_server.h"
#if CONFIG_ST_RUNTIME_SDK
#include "cq_port.h"
#include "cq_port_esp32s3.h"
#else
#include "js_runtime.h"
#endif

static const char *TAG = "USB_NCM";

typedef struct {
    esp_netif_driver_base_t base;
} usb_netif_driver_t;

static usb_netif_driver_t s_usb_driver;

#define WEB_MOUNT_POINT "/littlefs"
#define NET_CORE 0

static bool parse_ipv4_string(const char *value, uint8_t octets[4])
{
    int a = 0;
    int b = 0;
    int c = 0;
    int d = 0;
    char tail = '\0';
    if (value == NULL || sscanf(value, "%d.%d.%d.%d%c", &a, &b, &c, &d, &tail) != 4) {
        return false;
    }
    if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
        return false;
    }

    octets[0] = (uint8_t)a;
    octets[1] = (uint8_t)b;
    octets[2] = (uint8_t)c;
    octets[3] = (uint8_t)d;
    return true;
}

static char s_ip_text[16];              /* the address USB0 came up with */

static esp_err_t load_netif_ip_info(esp_netif_ip_info_t *ip_info)
{
    uint8_t ip[4];
    uint8_t subnet[4];
    uint8_t gateway[4];

#if CONFIG_ST_RUNTIME_SDK
    // The device configuration's USB0 settings (their NVRAM copy, written by
    // the IDE's Device settings page; sdk/config/FORMAT.md) come first.
    cq_netcfg_t n;
    if (cq_core_netcfg_get("USB0", &n) == CQ_OK && n.enabled && !n.dhcp && parse_ipv4_string(n.ip, ip) &&
        n.prefix > 0 && n.prefix <= 32) {
        uint32_t mask = n.prefix == 32 ? 0xFFFFFFFFu : ~(0xFFFFFFFFu >> n.prefix);
        if (!parse_ipv4_string(n.gateway, gateway)) {
            memset(gateway, 0, sizeof(gateway));
        }
        esp_netif_set_ip4_addr(&ip_info->ip, ip[0], ip[1], ip[2], ip[3]);
        esp_netif_set_ip4_addr(&ip_info->netmask, (uint8_t)(mask >> 24), (uint8_t)(mask >> 16), (uint8_t)(mask >> 8),
                               (uint8_t)mask);
        esp_netif_set_ip4_addr(&ip_info->gw, gateway[0], gateway[1], gateway[2], gateway[3]);
        snprintf(s_ip_text, sizeof(s_ip_text), "%s", n.ip);
        ESP_LOGI(TAG, "USB0 from the device configuration: %s/%u", n.ip, (unsigned)n.prefix);
        return ESP_OK;
    }
#endif

    ESP_RETURN_ON_FALSE(parse_ipv4_string(device_settings_get_ip_address(), ip), ESP_ERR_INVALID_STATE, TAG,
                        "Stored IP address is invalid");
    ESP_RETURN_ON_FALSE(parse_ipv4_string(device_settings_get_subnet(), subnet), ESP_ERR_INVALID_STATE, TAG,
                        "Stored subnet is invalid");
    ESP_RETURN_ON_FALSE(parse_ipv4_string(device_settings_get_gateway(), gateway), ESP_ERR_INVALID_STATE, TAG,
                        "Stored gateway is invalid");

    esp_netif_set_ip4_addr(&ip_info->ip, ip[0], ip[1], ip[2], ip[3]);
    esp_netif_set_ip4_addr(&ip_info->netmask, subnet[0], subnet[1], subnet[2], subnet[3]);
    esp_netif_set_ip4_addr(&ip_info->gw, gateway[0], gateway[1], gateway[2], gateway[3]);
    snprintf(s_ip_text, sizeof(s_ip_text), "%s", device_settings_get_ip_address());

    return ESP_OK;
}

static esp_err_t usb_recv_callback(void *buffer, uint16_t len, void *ctx)
{
    usb_netif_driver_t *driver = ctx;
    void *rx_buffer = malloc(len);
    if (rx_buffer == NULL) {
        return ESP_ERR_NO_MEM;
    }

    memcpy(rx_buffer, buffer, len);
    return esp_netif_receive(driver->base.netif, rx_buffer, len, NULL);
}

static void usb_free_rx_buffer(void *handle, void *buffer)
{
    free(buffer);
}

static esp_err_t usb_transmit(void *handle, void *buffer, size_t len)
{
    if (len > UINT16_MAX) {
        return ESP_ERR_INVALID_SIZE;
    }
    return tinyusb_net_send_sync(buffer, (uint16_t)len, NULL, portMAX_DELAY);
}

static esp_err_t usb_post_attach(esp_netif_t *netif, esp_netif_iodriver_handle handle)
{
    usb_netif_driver_t *driver = handle;
    driver->base.netif = netif;

    const esp_netif_driver_ifconfig_t driver_config = {
        .handle = driver,
        .transmit = usb_transmit,
        .driver_free_rx_buffer = usb_free_rx_buffer,
    };
    return esp_netif_set_driver_config(netif, &driver_config);
}

static esp_err_t mount_web_filesystem(void)
{
    const esp_vfs_littlefs_conf_t config = {
        .base_path = WEB_MOUNT_POINT,
        .partition_label = "www",
        .format_if_mount_failed = false,
        .dont_mount = false,
    };
    ESP_RETURN_ON_ERROR(esp_vfs_littlefs_register(&config), TAG, "Failed to mount LittleFS");

    size_t total_bytes = 0;
    size_t used_bytes = 0;
    ESP_RETURN_ON_ERROR(esp_littlefs_info(config.partition_label, &total_bytes, &used_bytes),
                        TAG, "Failed to read LittleFS information");
    ESP_LOGI(TAG, "LittleFS mounted: %u of %u bytes used", (unsigned)used_bytes, (unsigned)total_bytes);
    return ESP_OK;
}

#if CONFIG_ST_RUNTIME_SDK
// /ws messages to the SDK core's inbox (it copies the text).
static esp_err_t ws_to_core(const char *data, size_t len)
{
    cq_core_receive(data, len);
    return ESP_OK;
}
#endif

static esp_err_t start_usb_network(void)
{
    esp_err_t ret;
    ESP_LOGI(TAG, "USB NCM device initialization");
    tinyusb_config_t tusb_cfg = TINYUSB_DEFAULT_CONFIG();
    tusb_cfg.task.xCoreID = NET_CORE;
    ESP_RETURN_ON_ERROR(tinyusb_driver_install(&tusb_cfg), TAG, "Failed to install TinyUSB driver");

    uint8_t mac_addr[6];
    ESP_RETURN_ON_ERROR(esp_read_mac(mac_addr, ESP_MAC_WIFI_STA), TAG, "Failed to read MAC address");

    esp_netif_ip_info_t ip_info = { 0 };
    ESP_RETURN_ON_ERROR(load_netif_ip_info(&ip_info), TAG, "Failed to load network settings");

    const esp_netif_inherent_config_t base_config = {
        .flags = ESP_NETIF_FLAG_AUTOUP | ESP_NETIF_DEFAULT_ARP_FLAGS,
        .mac = { mac_addr[0], mac_addr[1], mac_addr[2], mac_addr[3], mac_addr[4], mac_addr[5] },
        .ip_info = &ip_info,
        .if_key = "USB_NCM",
        .if_desc = "usb_ncm",
        .route_prio = 10,
    };
    const esp_netif_config_t netif_config = {
        .base = &base_config,
        .stack = ESP_NETIF_NETSTACK_DEFAULT_ETH,
    };
    esp_netif_t *netif = esp_netif_new(&netif_config);
    ESP_RETURN_ON_FALSE(netif != NULL, ESP_ERR_NO_MEM, TAG, "Failed to create USB network interface");

    s_usb_driver.base.post_attach = usb_post_attach;
    ESP_GOTO_ON_ERROR(esp_netif_attach(netif, &s_usb_driver), err, TAG, "Failed to attach USB network driver");

    tinyusb_net_config_t net_config = {
        .on_recv_callback = usb_recv_callback,
        .user_context = &s_usb_driver,
    };
    memcpy(net_config.mac_addr, mac_addr, sizeof(net_config.mac_addr));
    uint8_t *mac = net_config.mac_addr;
    ESP_LOGI(TAG, "Network interface HW address: %02x:%02x:%02x:%02x:%02x:%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    ESP_GOTO_ON_ERROR(tinyusb_net_init(&net_config), err, TAG, "Failed to initialize TinyUSB NCM device class");

    esp_netif_action_start(netif, NULL, 0, NULL);
    return ESP_OK;

err:
    esp_netif_destroy(netif);
    return ret;
}

void app_main(void)
{
    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ret = nvs_flash_init();
    }
    ESP_ERROR_CHECK(ret);

    ESP_ERROR_CHECK(esp_netif_init());
    // The HTTP server posts its events to the default event loop; without it
    // every request logs "httpd: Failed to post esp_http_server event".
    ESP_ERROR_CHECK(esp_event_loop_create_default());

    ret = device_settings_init();
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Device settings init failed: %s", esp_err_to_name(ret));
        return;
    }
    ESP_LOGI(TAG, "Settings: ip=%s subnet=%s gw=%s modbus=%s slave_id=%u",
             device_settings_get_ip_address(),
             device_settings_get_subnet(),
             device_settings_get_gateway(),
             device_settings_get_modbus_role(),
             (unsigned)device_settings_get_modbus_slave_id());

    // The filesystem holds both the web pages and the engine bundle.
    ret = mount_web_filesystem();
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Web filesystem unavailable: %s", esp_err_to_name(ret));
        return;
    }

#if CONFIG_ST_RUNTIME_SDK
    // The PLC on the CQOENCE SDK: the board table drives the I/O, the IDE
    // link is the web server's /ws broadcast.
    cq_esp32s3_set_transport(web_server_broadcast);
    cq_err_t cq_err = cq_core_start(&cq_board);
    if (cq_err != CQ_OK) {
        ESP_LOGE(TAG, "PLC start failed: %s", cq_err_name(cq_err));
    } else {
        ESP_LOGI(TAG, "PLC: %s (%s)", cq_board.model, cq_board.name);
    }
    web_server_ws_receiver_t ws_receiver = ws_to_core;
#else
    const js_runtime_config_t js_config = {
        .bundle_path = CONFIG_ST_JS_BUNDLE_PATH,
        .send = web_server_broadcast,
    };
    ret = js_runtime_start(&js_config);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "JS runtime start failed: %s", esp_err_to_name(ret));
    }
    web_server_ws_receiver_t ws_receiver = js_runtime_post;
#endif

    ret = start_usb_network();
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "USB NCM initialization failed: %s", esp_err_to_name(ret));
        return;
    }

    ret = web_server_start(WEB_MOUNT_POINT, ws_receiver);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Web server start failed: %s", esp_err_to_name(ret));
        return;
    }
    ESP_LOGI(TAG, "Web IDE at http://%s/ide/ (WebSocket ws://%s/ws)",
             s_ip_text,
             s_ip_text);
}
