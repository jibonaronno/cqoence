// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_port.h for the ESP32-S3 on ESP-IDF 6 (new driver APIs only).
 *
 *   digital I/O     driver/gpio.h (channels on GPIO; expander channels go to
 *                   sdk/drivers/cq_ioexp.c through the I2C functions below)
 *   analog inputs   esp_adc/adc_oneshot.h, 12 dB attenuation, 12-bit raw
 *   I2C             driver/i2c_master.h, one bus per I2C row, devices by address
 *   UART            driver/uart.h, buffered (the scan never waits); RS-485 half
 *                   duplex with the DE pin; UART0 shared with the console
 *                   (menuconfig CQ_UART0_PLC): the log is held in RAM while a
 *                   program uses it
 *   RGB LEDs        driver/rmt_tx.h: WS2812-type LEDs on one pin, sent by
 *                   the RMT in the background (FB_RGB_LED)
 *   file store      LittleFS on the `plc` data partition, mounted at /plc
 *   NVRAM           an NVS blob ("cq_nvram" / "retain")
 *   watchdog        the task watchdog, panic (reset) on timeout
 *   calendar time   the system clock, unknown until set (no RTC chip driver yet)
 *   scripts         st-runtime.js and cq-sdk.js from the www LittleFS next to
 *                   CONFIG_ST_JS_BUNDLE_PATH; host.js linked into the firmware
 *   IDE link        the firmware's WebSocket broadcast (cq_port_esp32s3.h)
 */

#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>

#include "cq_port.h"
#include "cq_port_esp32s3.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/rmt_tx.h"
#include "driver/uart.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_flash.h"
#include "esp_heap_caps.h"
#include "esp_littlefs.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_memory_utils.h"
#include "esp_psram.h"
#include "esp_random.h"
#include "esp_system.h"
#include "esp_task_wdt.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "nvs.h"
#include "sdkconfig.h"

static const char *TAG = "cq_port";

#define PLC_MOUNT "/plc"
#define NVRAM_NAMESPACE "cq_nvram"
#define NVRAM_KEY "retain"
#define NVRAM_BYTES 4096u
#define MAX_I2C_BUSES 2
#define MAX_I2C_DEVICES 16
#define UART_BUF_BYTES 2048
#define UART_EVENTS 16
#define LOG_RING_BYTES 2048
#define MAX_RGB_LINES 2
#define RGB_MAX_LEDS 64
#define RMT_HZ 10000000                         /* 0.1 us per tick */

extern const char cq_host_js_start[] asm("_binary_host_js_start");

static cq_esp32s3_send_fn s_send;
static bool s_fs_ok;
static bool s_time_set;
static bool s_wdt_armed;
static adc_oneshot_unit_handle_t s_adc[2];

typedef struct {
    const cq_periph_t *row;
    i2c_master_bus_handle_t bus;
    uint32_t clock_hz;
} i2c_bus_t;

typedef struct {
    i2c_master_bus_handle_t bus;
    uint8_t address;
    i2c_master_dev_handle_t dev;
} i2c_dev_t;

static i2c_bus_t s_buses[MAX_I2C_BUSES];
static i2c_dev_t s_devs[MAX_I2C_DEVICES];

void cq_esp32s3_set_transport(cq_esp32s3_send_fn send)
{
    s_send = send;
}

static cq_err_t from_esp(esp_err_t err)
{
    switch (err) {
    case ESP_OK: return CQ_OK;
    case ESP_ERR_INVALID_ARG: return CQ_EINVAL;
    case ESP_ERR_NO_MEM: return CQ_ENOMEM;
    case ESP_ERR_TIMEOUT: return CQ_ETIMEOUT;
    case ESP_ERR_NOT_SUPPORTED: return CQ_ENOTSUP;
    case ESP_ERR_NOT_FOUND: return CQ_ENOENT;
    case ESP_ERR_INVALID_STATE: return CQ_EBUSY;
    default: return CQ_EIO;
    }
}

/* ------------------------------------------------------------------ system */

uint32_t cq_port_caps(void)
{
    uint32_t caps = CQ_CAP_AI | CQ_CAP_NVRAM | CQ_CAP_RTC | CQ_CAP_RANDOM | CQ_CAP_RESTART | CQ_CAP_I2C |
                    CQ_CAP_UART | CQ_CAP_UART_RS485 | CQ_CAP_RGBLED;
    return s_fs_ok ? caps | CQ_CAP_FS : caps;
}

static void init_gpio(const cq_channel_t *c)
{
    gpio_config_t cfg = {
        .pin_bit_mask = 1ULL << c->pin,
        .mode = c->kind == CQ_CH_DO ? GPIO_MODE_OUTPUT : GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    if (c->kind == CQ_CH_DO) {
        bool on = c->safe != 0;
        gpio_set_level((gpio_num_t)c->pin, ((c->flags & CQ_CH_INVERT) ? !on : on) ? 1 : 0);   /* before driving */
    }
    esp_err_t err = gpio_config(&cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "%s on GPIO%u: %s", c->name, (unsigned)c->pin, esp_err_to_name(err));
    }
    if (c->kind == CQ_CH_DO) {
        bool on = c->safe != 0;
        gpio_set_level((gpio_num_t)c->pin, ((c->flags & CQ_CH_INVERT) ? !on : on) ? 1 : 0);
    }
}

static void init_adc(const cq_channel_t *c)
{
    if (c->unit < 1 || c->unit > 2) {
        ESP_LOGE(TAG, "%s: ADC unit %u does not exist", c->name, (unsigned)c->unit);
        return;
    }
    adc_oneshot_unit_handle_t *unit = &s_adc[c->unit - 1];
    if (*unit == NULL) {
        adc_oneshot_unit_init_cfg_t ucfg = {
            .unit_id = c->unit == 1 ? ADC_UNIT_1 : ADC_UNIT_2,
            .ulp_mode = ADC_ULP_MODE_DISABLE,
        };
        esp_err_t err = adc_oneshot_new_unit(&ucfg, unit);
        if (err != ESP_OK) {
            ESP_LOGE(TAG, "ADC%u: %s", (unsigned)c->unit, esp_err_to_name(err));
            *unit = NULL;
            return;
        }
    }
    adc_oneshot_chan_cfg_t ccfg = {
        .atten = ADC_ATTEN_DB_12,              /* about 0..3.1 V */
        .bitwidth = ADC_BITWIDTH_12,
    };
    esp_err_t err = adc_oneshot_config_channel(*unit, (adc_channel_t)c->unit_ch, &ccfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "%s (ADC%u_CH%u): %s", c->name, (unsigned)c->unit, (unsigned)c->unit_ch, esp_err_to_name(err));
    }
}

static void mount_plc_fs(void)
{
    const esp_vfs_littlefs_conf_t conf = {
        .base_path = PLC_MOUNT,
        .partition_label = "plc",
        .format_if_mount_failed = true,
        .dont_mount = false,
    };
    esp_err_t err = esp_vfs_littlefs_register(&conf);
    s_fs_ok = err == ESP_OK;
    if (!s_fs_ok) {
        ESP_LOGW(TAG, "no PLC file store (partition \"plc\"): %s", esp_err_to_name(err));
    }
}

cq_err_t cq_port_init(const cq_board_t *board)
{
    for (uint16_t i = 0; i < board->channel_count; i++) {
        const cq_channel_t *c = &board->channels[i];
        if (c->expander != 0 || c->pin == CQ_PIN_NONE) {
            continue;                           /* expander channels: sdk/drivers/cq_ioexp.c */
        }
        if (c->kind == CQ_CH_DI || c->kind == CQ_CH_DO) {
            init_gpio(c);
        } else if (c->kind == CQ_CH_AI) {
            init_adc(c);
        } else {
            ESP_LOGW(TAG, "%s: analog outputs are not supported by this port yet", c->name);
        }
    }
    mount_plc_fs();
    return CQ_OK;
}

static const char *reset_reason(void)
{
    switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power-on";
    case ESP_RST_EXT: return "external (reset pin)";
    case ESP_RST_SW: return "software (restart)";
    case ESP_RST_PANIC: return "panic (crash)";
    case ESP_RST_INT_WDT: return "interrupt watchdog";
    case ESP_RST_TASK_WDT: return "task watchdog";
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_DEEPSLEEP: return "deep sleep";
    case ESP_RST_BROWNOUT: return "brownout (supply too low)";
    default: return "other";
    }
}

cq_err_t cq_port_info(cq_port_info_t *info)
{
    memset(info, 0, sizeof(*info));
    info->port = "esp32s3";
    info->reset_reason = reset_reason();
    info->chip = "ESP32-S3";
    uint8_t mac[6] = { 0 };
    if (esp_efuse_mac_get_default(mac) == ESP_OK) {
        snprintf(info->chip_id, sizeof(info->chip_id), "%02X%02X%02X%02X%02X%02X",
                 mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    }
    info->cpu_mhz = CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ;
    info->psram_bytes = (uint32_t)esp_psram_get_size();
    uint32_t flash = 0;
    if (esp_flash_get_size(NULL, &flash) == ESP_OK) {
        info->flash_bytes = flash;
    }
    return CQ_OK;
}

uint64_t cq_port_millis(void)
{
    return (uint64_t)(esp_timer_get_time() / 1000);
}

void *cq_port_heap_alloc(size_t bytes)
{
    void *p = heap_caps_aligned_alloc(16, bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (p == NULL) {
        p = heap_caps_aligned_alloc(16, bytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    ESP_LOGI(TAG, "JavaScript heap: %u KB in %s", (unsigned)(bytes / 1024),
             p == NULL ? "nothing (out of memory)" : esp_ptr_external_ram(p) ? "PSRAM" : "internal RAM");
    return p;
}

void cq_port_heap_free(void *block)
{
    heap_caps_free(block);
}

cq_err_t cq_port_script_load(const char *name, const char **text, size_t *len)
{
    if (strcmp(name, "host.js") == 0) {
        *text = cq_host_js_start;
        *len = strlen(cq_host_js_start);
        return CQ_OK;
    }
    /* The engine bundles sit next to CONFIG_ST_JS_BUNDLE_PATH (/littlefs/ide/st-runtime.js). */
    char path[128];
    const char *bundle = CONFIG_ST_JS_BUNDLE_PATH;
    const char *slash = strrchr(bundle, '/');
    int dir = slash != NULL ? (int)(slash - bundle) + 1 : 0;
    snprintf(path, sizeof(path), "%.*s%s", dir, bundle, name);
    FILE *f = fopen(path, "rb");
    if (f == NULL) {
        return CQ_ENOENT;
    }
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buffer = size >= 0 ? heap_caps_malloc_prefer((size_t)size + 1, 2, MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT) : NULL;
    size_t got = buffer != NULL ? fread(buffer, 1, (size_t)size, f) : 0;
    fclose(f);
    if (buffer == NULL || got != (size_t)size) {
        free(buffer);
        return buffer == NULL ? CQ_ENOMEM : CQ_EIO;
    }
    buffer[size] = '\0';
    *text = buffer;
    *len = (size_t)size;
    return CQ_OK;
}

void cq_port_script_free(const char *text)
{
    if (text != cq_host_js_start) {
        free((void *)text);
    }
}

cq_err_t cq_port_restart(void)
{
    esp_restart();
    return CQ_OK;
}

/* --------------------------------------------------------------- transport */

cq_err_t cq_port_transport_start(void)
{
    return s_send != NULL ? CQ_OK : CQ_ENOTCONN;        /* the firmware runs the server */
}

cq_err_t cq_port_transport_send(const char *text, size_t len)
{
    if (s_send == NULL) {
        return CQ_ENOTCONN;
    }
    s_send(text, len);
    return CQ_OK;
}

/* --------------------------------------------------------------------- I/O */

cq_err_t cq_port_di_read(const cq_channel_t *ch, bool *level)
{
    *level = gpio_get_level((gpio_num_t)ch->pin) != 0;
    return CQ_OK;
}

cq_err_t cq_port_do_write(const cq_channel_t *ch, bool level)
{
    return from_esp(gpio_set_level((gpio_num_t)ch->pin, level ? 1 : 0));
}

cq_err_t cq_port_ai_read(const cq_channel_t *ch, int32_t *raw)
{
    adc_oneshot_unit_handle_t unit = ch->unit >= 1 && ch->unit <= 2 ? s_adc[ch->unit - 1] : NULL;
    if (unit == NULL) {
        return CQ_ENOTSUP;
    }
    int value = 0;
    esp_err_t err = adc_oneshot_read(unit, (adc_channel_t)ch->unit_ch, &value);
    if (err == ESP_OK) {
        *raw = value;
    }
    return from_esp(err);
}

cq_err_t cq_port_ao_write(const cq_channel_t *ch, int32_t raw)
{
    (void)ch;
    (void)raw;
    return CQ_ENOTSUP;
}

/* ---------------------------------------------------------------- watchdog */

cq_err_t cq_port_wdt_start(uint32_t timeout_ms)
{
    esp_task_wdt_config_t cfg = {
        .timeout_ms = timeout_ms,
        /* Only the PLC task is watched. The idle tasks are not: core 0 (USB,
         * lwIP, HTTP) can be busy for seconds while the IDE page loads, and with
         * trigger_panic an idle check would reset the chip for that. */
        .idle_core_mask = 0,
        .trigger_panic = true,                   /* reset: outputs safe again at boot */
    };
    esp_err_t err = esp_task_wdt_reconfigure(&cfg);
    if (err == ESP_ERR_INVALID_STATE) {
        err = esp_task_wdt_init(&cfg);           /* not started by ESP-IDF at boot */
    }
    if (err == ESP_OK) {
        err = esp_task_wdt_add(NULL);            /* the calling task: the PLC task */
    }
    s_wdt_armed = err == ESP_OK;
    return from_esp(err);
}

cq_err_t cq_port_wdt_feed(void)
{
    /* The core also feeds during start-up, before the PLC task is subscribed. */
    return s_wdt_armed ? from_esp(esp_task_wdt_reset()) : CQ_OK;
}

/* --------------------------------------------------------------------- I2C */

static i2c_bus_t *bus_of(const cq_periph_t *p)
{
    for (int i = 0; i < MAX_I2C_BUSES; i++) {
        if (s_buses[i].row == p) {
            return &s_buses[i];
        }
    }
    return NULL;
}

cq_err_t cq_port_i2c_open(const cq_periph_t *p, uint32_t clock_hz)
{
    if (p == NULL || p->kind != CQ_PERIPH_I2C) {
        return CQ_EINVAL;
    }
    if (bus_of(p) != NULL) {
        return CQ_OK;                            /* already open */
    }
    i2c_bus_t *slot = NULL;
    for (int i = 0; i < MAX_I2C_BUSES && slot == NULL; i++) {
        if (s_buses[i].row == NULL) {
            slot = &s_buses[i];
        }
    }
    if (slot == NULL) {
        return CQ_EBUSY;
    }
    i2c_master_bus_config_t cfg = {
        .i2c_port = (i2c_port_num_t)p->unit,
        .sda_io_num = (gpio_num_t)p->pins[0],
        .scl_io_num = (gpio_num_t)p->pins[1],
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,    /* weak: the board should have its own pull-ups */
    };
    esp_err_t err = i2c_new_master_bus(&cfg, &slot->bus);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "%s: %s", p->name, esp_err_to_name(err));
        return from_esp(err);
    }
    slot->row = p;
    slot->clock_hz = clock_hz ? clock_hz : 100000;
    return CQ_OK;
}

cq_err_t cq_port_i2c_close(const cq_periph_t *p)
{
    i2c_bus_t *b = bus_of(p);
    if (b == NULL) {
        return CQ_OK;
    }
    for (int i = 0; i < MAX_I2C_DEVICES; i++) {
        if (s_devs[i].bus == b->bus) {
            i2c_master_bus_rm_device(s_devs[i].dev);
            memset(&s_devs[i], 0, sizeof(s_devs[i]));
        }
    }
    i2c_del_master_bus(b->bus);
    memset(b, 0, sizeof(*b));
    return CQ_OK;
}

static i2c_master_dev_handle_t device(i2c_bus_t *b, uint8_t address)
{
    i2c_dev_t *free_slot = NULL;
    for (int i = 0; i < MAX_I2C_DEVICES; i++) {
        if (s_devs[i].bus == b->bus && s_devs[i].address == address) {
            return s_devs[i].dev;
        }
        if (s_devs[i].bus == NULL && free_slot == NULL) {
            free_slot = &s_devs[i];
        }
    }
    if (free_slot == NULL) {
        return NULL;
    }
    i2c_device_config_t cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = address,
        .scl_speed_hz = b->clock_hz,
    };
    if (i2c_master_bus_add_device(b->bus, &cfg, &free_slot->dev) != ESP_OK) {
        return NULL;
    }
    free_slot->bus = b->bus;
    free_slot->address = address;
    return free_slot->dev;
}

cq_err_t cq_port_i2c_transfer(const cq_periph_t *p, uint8_t addr, const uint8_t *tx, uint32_t tx_len,
                              uint8_t *rx, uint32_t rx_len, uint32_t timeout_ms)
{
    i2c_bus_t *b = bus_of(p);
    if (b == NULL) {
        return CQ_EINVAL;
    }
    i2c_master_dev_handle_t dev = device(b, addr);
    if (dev == NULL) {
        return CQ_ENOMEM;
    }
    int timeout = (int)(timeout_ms ? timeout_ms : 50);
    esp_err_t err;
    if (tx_len > 0 && rx_len > 0) {
        err = i2c_master_transmit_receive(dev, tx, tx_len, rx, rx_len, timeout);
    } else if (tx_len > 0) {
        err = i2c_master_transmit(dev, tx, tx_len, timeout);
    } else {
        err = i2c_master_receive(dev, rx, rx_len, timeout);
    }
    return from_esp(err);
}

/* -------------------------------------------------------------------- UART */

typedef struct {
    bool open;
    QueueHandle_t events;
    uint32_t errors;
} uart_slot_t;

static uart_slot_t s_uart[SOC_UART_NUM];
static vprintf_like_t s_log_saved;
static char s_log_ring[LOG_RING_BYTES];
static size_t s_log_head;

/* The ESP-IDF log while a program holds the console UART: kept in RAM. */
static int log_to_ring(const char *fmt, va_list ap)
{
    char line[160];
    int n = vsnprintf(line, sizeof(line), fmt, ap);
    for (int i = 0; i < n && i < (int)sizeof(line) - 1; i++) {
        s_log_ring[s_log_head] = line[i];
        s_log_head = (s_log_head + 1) % LOG_RING_BYTES;
    }
    return n;
}

const char *cq_port_periph_unavailable(const cq_periph_t *p)
{
    if (p->kind != CQ_PERIPH_UART) {
        return NULL;
    }
    if (p->unit >= SOC_UART_NUM) {
        return "no such UART on the ESP32-S3";
    }
#ifndef CONFIG_CQ_UART0_PLC
    if (p->flags & CQ_PERIPH_CONSOLE) {
        return "disabled in firmware (menuconfig CQ_UART0_PLC)";
    }
#endif
    return NULL;
}

static uart_slot_t *uart_of(const cq_periph_t *p)
{
    return p != NULL && p->kind == CQ_PERIPH_UART && p->unit < SOC_UART_NUM ? &s_uart[p->unit] : NULL;
}

cq_err_t cq_port_uart_open(const cq_periph_t *p, const cq_uart_config_t *cfg)
{
    uart_slot_t *u = uart_of(p);
    if (u == NULL) {
        return CQ_EINVAL;
    }
    if (cq_port_periph_unavailable(p) != NULL) {
        return CQ_ENOTSUP;
    }
    if (u->open) {
        return CQ_EBUSY;
    }
    uart_port_t port = (uart_port_t)p->unit;
    uart_config_t uc = {
        .baud_rate = (int)(cfg->baud ? cfg->baud : (p->default_rate ? p->default_rate : 115200)),
        .data_bits = cfg->data_bits == 7 ? UART_DATA_7_BITS : UART_DATA_8_BITS,
        .parity = cfg->parity == 1 ? UART_PARITY_ODD : cfg->parity == 2 ? UART_PARITY_EVEN : UART_PARITY_DISABLE,
        .stop_bits = cfg->stop_bits == 2 ? UART_STOP_BITS_2 : UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    if (p->flags & CQ_PERIPH_CONSOLE) {
        fflush(stdout);
        uart_wait_tx_idle_polling(port);           /* let the last log line out first */
        s_log_saved = esp_log_set_vprintf(log_to_ring);
        cq_core_log_quiet(true);
    }
    esp_err_t err = uart_driver_install(port, UART_BUF_BYTES, UART_BUF_BYTES, UART_EVENTS, &u->events, 0);
    if (err == ESP_OK) {
        err = uart_param_config(port, &uc);
    }
    if (err == ESP_OK) {
        int de = p->pins[2] == CQ_PIN_NONE ? UART_PIN_NO_CHANGE : (int)p->pins[2];
        err = uart_set_pin(port, (int)p->pins[0], (int)p->pins[1], de, UART_PIN_NO_CHANGE);
    }
    if (err == ESP_OK && cfg->mode == CQ_UART_RS485) {
        err = uart_set_mode(port, UART_MODE_RS485_HALF_DUPLEX);   /* RTS drives DE around each send */
    }
    if (err != ESP_OK) {
        if (uart_is_driver_installed(port)) {
            uart_driver_delete(port);
        }
        if (p->flags & CQ_PERIPH_CONSOLE) {
            esp_log_set_vprintf(s_log_saved);
            cq_core_log_quiet(false);
        }
        ESP_LOGE(TAG, "%s: %s", p->name, esp_err_to_name(err));
        return from_esp(err);
    }
    u->open = true;
    u->errors = 0;
    return CQ_OK;
}

cq_err_t cq_port_uart_close(const cq_periph_t *p)
{
    uart_slot_t *u = uart_of(p);
    if (u == NULL) {
        return CQ_EINVAL;
    }
    if (!u->open) {
        return CQ_OK;
    }
    uart_port_t port = (uart_port_t)p->unit;
    uart_flush_input(port);
    uart_driver_delete(port);                      /* drops what was not sent yet */
    u->open = false;
    u->events = NULL;
    if (p->pins[2] != CQ_PIN_NONE) {               /* RS-485: back to receive, the bus released */
        gpio_reset_pin((gpio_num_t)p->pins[2]);
        gpio_set_direction((gpio_num_t)p->pins[2], GPIO_MODE_OUTPUT);
        gpio_set_level((gpio_num_t)p->pins[2], 0);
    }
    if (p->flags & CQ_PERIPH_CONSOLE) {
        /* The console's pins back to UART0 and the log on again. */
        uart_set_pin(port, (int)p->pins[0], (int)p->pins[1], UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
        esp_log_set_vprintf(s_log_saved);
        cq_core_log_quiet(false);
        ESP_LOGI(TAG, "%s back to the console", p->name);
    }
    return CQ_OK;
}

cq_err_t cq_port_uart_write(const cq_periph_t *p, const uint8_t *data, uint32_t len, uint32_t *accepted)
{
    uart_slot_t *u = uart_of(p);
    *accepted = 0;
    if (u == NULL || !u->open) {
        return u == NULL ? CQ_EINVAL : CQ_ENOTCONN;
    }
    size_t room = 0;
    if (uart_get_tx_buffer_free_size((uart_port_t)p->unit, &room) != ESP_OK) {
        return CQ_EIO;
    }
    uint32_t n = len < room ? len : (uint32_t)room;   /* never block: only what fits */
    if (n > 0) {
        int w = uart_write_bytes((uart_port_t)p->unit, data, n);
        *accepted = w > 0 ? (uint32_t)w : 0;
    }
    return CQ_OK;
}

cq_err_t cq_port_uart_read(const cq_periph_t *p, uint8_t *buf, uint32_t cap, uint32_t *got)
{
    uart_slot_t *u = uart_of(p);
    *got = 0;
    if (u == NULL || !u->open) {
        return u == NULL ? CQ_EINVAL : CQ_ENOTCONN;
    }
    int r = uart_read_bytes((uart_port_t)p->unit, buf, cap, 0);
    *got = r > 0 ? (uint32_t)r : 0;
    return CQ_OK;
}

cq_err_t cq_port_uart_status(const cq_periph_t *p, cq_uart_status_t *status)
{
    uart_slot_t *u = uart_of(p);
    memset(status, 0, sizeof(*status));
    if (u == NULL || !u->open) {
        return u == NULL ? CQ_EINVAL : CQ_OK;
    }
    uart_port_t port = (uart_port_t)p->unit;
    uart_event_t ev;
    while (u->events != NULL && xQueueReceive(u->events, &ev, 0) == pdTRUE) {
        if (ev.type == UART_FIFO_OVF || ev.type == UART_BUFFER_FULL || ev.type == UART_FRAME_ERR ||
            ev.type == UART_PARITY_ERR) {
            u->errors++;
            if (ev.type == UART_FIFO_OVF || ev.type == UART_BUFFER_FULL) {
                uart_flush_input(port);
                xQueueReset(u->events);
            }
        }
    }
    size_t room = UART_BUF_BYTES;
    uart_get_tx_buffer_free_size(port, &room);
    size_t buffered = 0;
    uart_get_buffered_data_len(port, &buffered);
    uint32_t pending = UART_BUF_BYTES > room ? (uint32_t)(UART_BUF_BYTES - room) : 0;
    if (pending == 0 && uart_wait_tx_done(port, 0) == ESP_ERR_TIMEOUT) {
        pending = 1;                               /* the last bytes are still in the FIFO */
    }
    status->tx_pending = pending;
    status->rx_available = (uint32_t)buffered;
    status->errors = u->errors;
    return CQ_OK;
}

/* ---------------------------------------------------------------- RGB LEDs */

typedef struct {
    const cq_periph_t *row;
    rmt_channel_handle_t channel;
    rmt_encoder_handle_t encoder;
    uint8_t data[3 * RGB_MAX_LEDS];             /* must stay valid while the RMT sends it */
} rgb_line_t;

static rgb_line_t s_rgb[MAX_RGB_LINES];

static rgb_line_t *rgb_line(const cq_periph_t *p)
{
    rgb_line_t *free_slot = NULL;
    for (int i = 0; i < MAX_RGB_LINES; i++) {
        if (s_rgb[i].row == p) {
            return &s_rgb[i];
        }
        if (s_rgb[i].row == NULL && free_slot == NULL) {
            free_slot = &s_rgb[i];
        }
    }
    if (free_slot == NULL) {
        return NULL;
    }
    rmt_tx_channel_config_t cfg = {
        .gpio_num = (gpio_num_t)p->pins[0],
        .clk_src = RMT_CLK_SRC_DEFAULT,
        .resolution_hz = RMT_HZ,
        .mem_block_symbols = 48,
        .trans_queue_depth = 2,
    };
    /* WS2812 timing at 10 MHz: 0 = 0.3 us high, 0.9 us low; 1 = 0.9 us high, 0.3 us low. */
    rmt_bytes_encoder_config_t enc = {
        .bit0 = { .level0 = 1, .duration0 = 3, .level1 = 0, .duration1 = 9 },
        .bit1 = { .level0 = 1, .duration0 = 9, .level1 = 0, .duration1 = 3 },
        .flags.msb_first = 1,
    };
    esp_err_t err = rmt_new_tx_channel(&cfg, &free_slot->channel);
    if (err == ESP_OK) {
        err = rmt_new_bytes_encoder(&enc, &free_slot->encoder);
    }
    if (err == ESP_OK) {
        err = rmt_enable(free_slot->channel);
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "%s: %s", p->name, esp_err_to_name(err));
        memset(free_slot, 0, sizeof(*free_slot));
        return NULL;
    }
    free_slot->row = p;
    return free_slot;
}

cq_err_t cq_port_rgbled_write(const cq_periph_t *p, const uint8_t *grb, uint32_t count)
{
    if (p == NULL || p->kind != CQ_PERIPH_RGBLED || count == 0) {
        return CQ_EINVAL;
    }
    rgb_line_t *line = rgb_line(p);
    if (line == NULL) {
        return CQ_EIO;
    }
    if (rmt_tx_wait_all_done(line->channel, 0) != ESP_OK) {
        return CQ_EBUSY;                         /* the previous colour is still being sent */
    }
    uint32_t n = count < RGB_MAX_LEDS ? count : RGB_MAX_LEDS;
    memcpy(line->data, grb, 3 * n);
    rmt_transmit_config_t tx = { .loop_count = 0 };
    return from_esp(rmt_transmit(line->channel, line->encoder, line->data, 3 * n, &tx));
}

/* -------------------------------------------------------------- file store */

static void plc_path(char *out, size_t cap, const char *name)
{
    snprintf(out, cap, PLC_MOUNT "/%s", name);
}

static cq_err_t from_errno(void)
{
    return errno == ENOENT ? CQ_ENOENT : errno == ENOSPC ? CQ_ENOSPC : errno == EINVAL ? CQ_EINVAL : CQ_EIO;
}

cq_err_t cq_port_fs_list(cq_fs_list_fn fn, void *ctx)
{
    DIR *d = opendir(PLC_MOUNT);
    if (d == NULL) {
        return from_errno();
    }
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        uint32_t size = 0;
        if (e->d_name[0] != '.' && cq_port_fs_size(e->d_name, &size) == CQ_OK) {
            fn(ctx, e->d_name, size);
        }
    }
    closedir(d);
    return CQ_OK;
}

cq_err_t cq_port_fs_size(const char *name, uint32_t *size)
{
    char path[96];
    struct stat st;
    plc_path(path, sizeof(path), name);
    if (stat(path, &st) != 0) {
        return from_errno();
    }
    *size = (uint32_t)st.st_size;
    return CQ_OK;
}

cq_err_t cq_port_fs_read(const char *name, char *buf, uint32_t cap, uint32_t *len)
{
    char path[96];
    plc_path(path, sizeof(path), name);
    FILE *f = fopen(path, "rb");
    if (f == NULL) {
        return from_errno();
    }
    *len = (uint32_t)fread(buf, 1, cap, f);
    fclose(f);
    return CQ_OK;
}

cq_err_t cq_port_fs_write(const char *name, const char *data, uint32_t len)
{
    char path[96];
    plc_path(path, sizeof(path), name);
    FILE *f = fopen(path, "wb");
    if (f == NULL) {
        return from_errno();
    }
    size_t n = fwrite(data, 1, len, f);
    int closed = fclose(f);
    if (n != len || closed != 0) {
        return errno == ENOSPC ? CQ_ENOSPC : CQ_EIO;
    }
    return CQ_OK;
}

cq_err_t cq_port_fs_rename(const char *from, const char *to)
{
    char a[96];
    char b[96];
    plc_path(a, sizeof(a), from);
    plc_path(b, sizeof(b), to);
    return rename(a, b) == 0 ? CQ_OK : from_errno();     /* atomic on LittleFS, replaces `to` */
}

cq_err_t cq_port_fs_remove(const char *name)
{
    char path[96];
    plc_path(path, sizeof(path), name);
    return remove(path) == 0 ? CQ_OK : from_errno();
}

cq_err_t cq_port_fs_info(uint32_t *total_bytes, uint32_t *used_bytes)
{
    size_t total = 0;
    size_t used = 0;
    esp_err_t err = esp_littlefs_info("plc", &total, &used);
    *total_bytes = (uint32_t)total;
    *used_bytes = (uint32_t)used;
    return from_esp(err);
}

/* ------------------------------------------------------------------- NVRAM */

uint32_t cq_port_nvram_size(void)
{
    return NVRAM_BYTES;
}

static cq_err_t nvram_load(uint8_t *all)
{
    memset(all, 0, NVRAM_BYTES);
    nvs_handle_t h;
    esp_err_t err = nvs_open(NVRAM_NAMESPACE, NVS_READONLY, &h);
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        return CQ_OK;                            /* never written: zeros */
    }
    if (err != ESP_OK) {
        return from_esp(err);
    }
    size_t len = NVRAM_BYTES;
    err = nvs_get_blob(h, NVRAM_KEY, all, &len);
    nvs_close(h);
    return err == ESP_OK || err == ESP_ERR_NVS_NOT_FOUND ? CQ_OK : from_esp(err);
}

cq_err_t cq_port_nvram_read(uint32_t offset, void *buf, uint32_t len)
{
    if ((uint64_t)offset + len > NVRAM_BYTES) {
        return CQ_ERANGE;
    }
    uint8_t *all = malloc(NVRAM_BYTES);
    if (all == NULL) {
        return CQ_ENOMEM;
    }
    cq_err_t err = nvram_load(all);
    if (err == CQ_OK) {
        memcpy(buf, all + offset, len);
    }
    free(all);
    return err;
}

cq_err_t cq_port_nvram_write(uint32_t offset, const void *buf, uint32_t len)
{
    if ((uint64_t)offset + len > NVRAM_BYTES) {
        return CQ_ERANGE;
    }
    uint8_t *all = malloc(NVRAM_BYTES);
    if (all == NULL) {
        return CQ_ENOMEM;
    }
    cq_err_t err = nvram_load(all);
    nvs_handle_t h;
    if (err == CQ_OK) {
        memcpy(all + offset, buf, len);
        err = from_esp(nvs_open(NVRAM_NAMESPACE, NVS_READWRITE, &h));
    }
    if (err == CQ_OK) {
        err = from_esp(nvs_set_blob(h, NVRAM_KEY, all, NVRAM_BYTES));
        if (err == CQ_OK) {
            err = from_esp(nvs_commit(h));       /* durable when this returns */
        }
        nvs_close(h);
    }
    free(all);
    return err;
}

/* -------------------------------------------------------- time and random */

cq_err_t cq_port_rtc_get(int64_t *utc_ms)
{
    if (!s_time_set) {
        return CQ_EAGAIN;                        /* no battery RTC driver yet: unknown until set */
    }
    struct timeval tv;
    gettimeofday(&tv, NULL);
    *utc_ms = (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
    return CQ_OK;
}

cq_err_t cq_port_rtc_set(int64_t utc_ms)
{
    struct timeval tv = { .tv_sec = (time_t)(utc_ms / 1000), .tv_usec = (suseconds_t)((utc_ms % 1000) * 1000) };
    if (settimeofday(&tv, NULL) != 0) {
        return CQ_EIO;
    }
    s_time_set = true;
    return CQ_OK;
}

cq_err_t cq_port_random(void *buf, size_t len)
{
    esp_fill_random(buf, len);
    return CQ_OK;
}
