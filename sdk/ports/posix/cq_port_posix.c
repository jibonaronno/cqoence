// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_port.h for the PC (Linux / POSIX): the PC port.
 *
 * It is an emulator (cq_port_info_t.emulator = 1): it runs any board table,
 * e.g. the cQoence HLPD-V1 or HLPD-V2, with simulated pins. Inputs are set
 * from the console (main.c), outputs are printed when they change. The rest
 * is real: the IDE connects over HTTP / WebSocket (ws_server.c), PLC files
 * live in a directory, NVRAM in a file, calendar time from the system clock.
 *
 * UARTs are pseudo-terminals (uart_posix.c); a restart runs the program
 * again in the same process. Optional groups not offered here (CAN, SPI,
 * I2C, IP interfaces) are left out of
 * cq_port_caps(); the I2C functions exist only as stubs for the expander
 * driver, which an emulator never starts.
 */

#define _POSIX_C_SOURCE 200809L
#define _DEFAULT_SOURCE

#include <dirent.h>
#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#include "cq_os.h"
#include "posix_port.h"
#include "ws_server.h"

#define FS_CAPACITY (1024u * 1024u)    /* like the planned 1 MB `plc` partition */
#define NVRAM_BYTES 8192u

posix_config_t posix_config;

static const cq_board_t *s_board;
static int32_t *s_values;              /* simulated value of every channel row */
static pthread_mutex_t s_lock = PTHREAD_MUTEX_INITIALIZER;
static posix_output_fn s_on_output;
static char s_chip[160];
static char s_files[1024];
static char s_nvram[1024];
static int64_t s_rtc_offset;
static volatile uint64_t s_wdt_fed;
static uint32_t s_wdt_ms;

/* ------------------------------------------------------------ simulation */

void posix_sim_set(uint16_t index, int32_t value)
{
    if (s_board == NULL || index >= s_board->channel_count) return;
    pthread_mutex_lock(&s_lock);
    s_values[index] = value;
    pthread_mutex_unlock(&s_lock);
}

int32_t posix_sim_get(uint16_t index)
{
    if (s_board == NULL || index >= s_board->channel_count) return 0;
    pthread_mutex_lock(&s_lock);
    int32_t v = s_values[index];
    pthread_mutex_unlock(&s_lock);
    return v;
}

void posix_sim_on_output(posix_output_fn fn)
{
    s_on_output = fn;
}

static cq_err_t set_output(const cq_channel_t *ch, int32_t value)
{
    pthread_mutex_lock(&s_lock);
    bool changed = s_values[ch->index] != value;
    s_values[ch->index] = value;
    pthread_mutex_unlock(&s_lock);
    if (changed && s_on_output != NULL) s_on_output(ch, value);
    return CQ_OK;
}

/* ---------------------------------------------------------------- system */

uint32_t cq_port_caps(void)
{
    return CQ_CAP_AI | CQ_CAP_AO | CQ_CAP_FS | CQ_CAP_NVRAM | CQ_CAP_RTC | CQ_CAP_RANDOM | CQ_CAP_UART |
           CQ_CAP_RESTART | CQ_CAP_RGBLED;
}

cq_err_t cq_port_init(const cq_board_t *board)
{
    s_board = board;
    s_values = calloc(board->channel_count ? board->channel_count : 1, sizeof(int32_t));
    if (s_values == NULL) return CQ_ENOMEM;
    for (uint16_t i = 0; i < board->channel_count; i++) {
        const cq_channel_t *c = &board->channels[i];
        if (c->kind == CQ_CH_DI) s_values[i] = (c->flags & CQ_CH_INVERT) ? 1 : 0;   /* inactive */
        if (c->kind == CQ_CH_AI) s_values[i] = c->raw_min;
    }
    snprintf(s_files, sizeof(s_files), "%s/files", posix_config.data_dir);
    snprintf(s_nvram, sizeof(s_nvram), "%s/nvram.bin", posix_config.data_dir);
    mkdir(posix_config.data_dir, 0755);
    mkdir(s_files, 0755);
    posix_uart_init(board);
    return CQ_OK;
}

cq_err_t cq_port_info(cq_port_info_t *info)
{
    struct utsname u;
    if (s_chip[0] == '\0') {
        bool named = uname(&u) == 0;
        snprintf(s_chip, sizeof(s_chip), "%.60s %.60s", named ? u.sysname : "POSIX", named ? u.machine : "");
    }
    memset(info, 0, sizeof(*info));
    info->port = "posix";
    info->reset_reason = "power-on";
    info->chip = s_chip;
    info->emulator = 1;
    snprintf(info->chip_id, sizeof(info->chip_id), "PC0000000000");
    FILE *f = fopen("/etc/machine-id", "r");
    if (f != NULL) {
        char id[64] = "";
        if (fgets(id, sizeof(id), f) != NULL && strlen(id) >= 12) {
            for (int i = 0; i < 12; i++) {
                char ch = id[i];
                info->chip_id[i] = (char)(ch >= 'a' && ch <= 'f' ? ch - 32 : ch);
            }
            info->chip_id[12] = '\0';
        }
        fclose(f);
    }
    return CQ_OK;
}

uint64_t cq_port_millis(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)(ts.tv_nsec / 1000000L);
}

void *cq_port_heap_alloc(size_t bytes)
{
    void *p = NULL;
    return posix_memalign(&p, 16, bytes) == 0 ? p : NULL;
}

void cq_port_heap_free(void *block)
{
    free(block);
}

static char *read_file(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    if (f == NULL) return NULL;
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *text = size >= 0 ? malloc((size_t)size + 1) : NULL;
    if (text != NULL && fread(text, 1, (size_t)size, f) != (size_t)size) {
        free(text);
        text = NULL;
    }
    fclose(f);
    if (text != NULL) {
        text[size] = '\0';
        *len = (size_t)size;
    }
    return text;
}

cq_err_t cq_port_script_load(const char *name, const char **text, size_t *len)
{
    char path[1024];
    if (strcmp(name, "host.js") == 0) {
        snprintf(path, sizeof(path), "%s", posix_config.host_js);
    } else {
        snprintf(path, sizeof(path), "%s/%s", posix_config.engine_dir, name);
    }
    *text = read_file(path, len);
    return *text != NULL ? CQ_OK : CQ_ENOENT;
}

void cq_port_script_free(const char *text)
{
    free((void *)text);
}

/* -------------------------------------------------------------- transport */

cq_err_t cq_port_transport_start(void)
{
    return ws_server_start(posix_config.http_port, posix_config.web_root, cq_core_receive);
}

cq_err_t cq_port_transport_send(const char *text, size_t len)
{
    return ws_server_broadcast(text, len);
}

/* --------------------------------------------------------------------- I/O */

cq_err_t cq_port_di_read(const cq_channel_t *ch, bool *level)
{
    *level = posix_sim_get(ch->index) != 0;
    return CQ_OK;
}

cq_err_t cq_port_do_write(const cq_channel_t *ch, bool level)
{
    return set_output(ch, level ? 1 : 0);
}

cq_err_t cq_port_ai_read(const cq_channel_t *ch, int32_t *raw)
{
    *raw = posix_sim_get(ch->index);
    return CQ_OK;
}

cq_err_t cq_port_ao_write(const cq_channel_t *ch, int32_t raw)
{
    return set_output(ch, raw);
}

/* ---------------------------------------------------------------- watchdog */

static void wdt_task(void *arg)
{
    (void)arg;
    for (;;) {
        cq_os_sleep_ms(100);
        if (cq_port_millis() - s_wdt_fed > s_wdt_ms) {
            fprintf(stderr, "cq: WATCHDOG: no feed for %u ms; a device would reset now. Outputs safe, exiting.\n",
                    (unsigned)s_wdt_ms);
            exit(75);
        }
    }
}

cq_err_t cq_port_wdt_start(uint32_t timeout_ms)
{
    s_wdt_ms = timeout_ms;
    s_wdt_fed = cq_port_millis();
    cq_os_task_t task;
    return cq_os_task_create(&task, "wdt", wdt_task, NULL, 32 * 1024, CQ_OS_PRIO_IO, CQ_OS_ANY_CORE);
}

cq_err_t cq_port_wdt_feed(void)
{
    s_wdt_fed = cq_port_millis();
    return CQ_OK;
}

/* --------------------------------------------------------------- file store */

static void file_path(char *out, size_t cap, const char *name)
{
    snprintf(out, cap, "%s/%s", s_files, name);
}

static cq_err_t from_errno(void)
{
    return errno == ENOENT ? CQ_ENOENT : errno == ENOSPC ? CQ_ENOSPC : errno == EINVAL ? CQ_EINVAL : CQ_EIO;
}

cq_err_t cq_port_fs_list(cq_fs_list_fn fn, void *ctx)
{
    DIR *d = opendir(s_files);
    if (d == NULL) return from_errno();
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        if (e->d_name[0] == '.') continue;
        uint32_t size = 0;
        if (cq_port_fs_size(e->d_name, &size) == CQ_OK) fn(ctx, e->d_name, size);
    }
    closedir(d);
    return CQ_OK;
}

cq_err_t cq_port_fs_size(const char *name, uint32_t *size)
{
    char path[1400];
    struct stat st;
    file_path(path, sizeof(path), name);
    if (stat(path, &st) != 0) return from_errno();
    *size = (uint32_t)st.st_size;
    return CQ_OK;
}

cq_err_t cq_port_fs_read(const char *name, char *buf, uint32_t cap, uint32_t *len)
{
    char path[1400];
    file_path(path, sizeof(path), name);
    FILE *f = fopen(path, "rb");
    if (f == NULL) return from_errno();
    *len = (uint32_t)fread(buf, 1, cap, f);
    fclose(f);
    return CQ_OK;
}

static uint32_t used_bytes(void)
{
    uint64_t total = 0;
    DIR *d = opendir(s_files);
    if (d == NULL) return 0;
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        uint32_t size = 0;
        if (e->d_name[0] != '.' && cq_port_fs_size(e->d_name, &size) == CQ_OK) total += size;
    }
    closedir(d);
    return (uint32_t)total;
}

cq_err_t cq_port_fs_write(const char *name, const char *data, uint32_t len)
{
    uint32_t old = 0;
    if (cq_port_fs_size(name, &old) != CQ_OK) old = 0;
    if ((uint64_t)used_bytes() - old + len > FS_CAPACITY) return CQ_ENOSPC;
    char path[1400];
    file_path(path, sizeof(path), name);
    FILE *f = fopen(path, "wb");
    if (f == NULL) return from_errno();
    size_t n = fwrite(data, 1, len, f);
    int closed = fclose(f);
    return n == len && closed == 0 ? CQ_OK : CQ_EIO;
}

cq_err_t cq_port_fs_rename(const char *from, const char *to)
{
    char a[1400];
    char b[1400];
    file_path(a, sizeof(a), from);
    file_path(b, sizeof(b), to);
    return rename(a, b) == 0 ? CQ_OK : from_errno();      /* atomic on POSIX */
}

cq_err_t cq_port_fs_remove(const char *name)
{
    char path[1400];
    file_path(path, sizeof(path), name);
    return remove(path) == 0 ? CQ_OK : from_errno();
}

cq_err_t cq_port_fs_info(uint32_t *total_bytes, uint32_t *used)
{
    *total_bytes = FS_CAPACITY;
    *used = used_bytes();
    return CQ_OK;
}

/* ------------------------------------------------------------------- NVRAM */

uint32_t cq_port_nvram_size(void)
{
    return NVRAM_BYTES;
}

cq_err_t cq_port_nvram_read(uint32_t offset, void *buf, uint32_t len)
{
    if ((uint64_t)offset + len > NVRAM_BYTES) return CQ_ERANGE;
    memset(buf, 0, len);
    FILE *f = fopen(s_nvram, "rb");
    if (f == NULL) return CQ_OK;                      /* never written: zeros */
    if (fseek(f, (long)offset, SEEK_SET) == 0) {
        size_t n = fread(buf, 1, len, f);
        (void)n;
    }
    fclose(f);
    return CQ_OK;
}

cq_err_t cq_port_nvram_write(uint32_t offset, const void *buf, uint32_t len)
{
    if ((uint64_t)offset + len > NVRAM_BYTES) return CQ_ERANGE;
    unsigned char all[NVRAM_BYTES];
    cq_port_nvram_read(0, all, NVRAM_BYTES);
    memcpy(all + offset, buf, len);
    char tmp[1100];
    snprintf(tmp, sizeof(tmp), "%s.tmp", s_nvram);
    FILE *f = fopen(tmp, "wb");
    if (f == NULL) return CQ_EIO;
    bool ok = fwrite(all, 1, NVRAM_BYTES, f) == NVRAM_BYTES;
    ok = fclose(f) == 0 && ok;
    return ok && rename(tmp, s_nvram) == 0 ? CQ_OK : CQ_EIO;
}

/* -------------------------------------------------------- time and random */

cq_err_t cq_port_rtc_get(int64_t *utc_ms)
{
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    *utc_ms = (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000L + s_rtc_offset;
    return CQ_OK;
}

cq_err_t cq_port_rtc_set(int64_t utc_ms)
{
    int64_t now = 0;
    s_rtc_offset = 0;
    cq_port_rtc_get(&now);
    s_rtc_offset = utc_ms - now;                      /* the PC's own clock is left alone */
    return CQ_OK;
}

cq_err_t cq_port_random(void *buf, size_t len)
{
    FILE *f = fopen("/dev/urandom", "rb");
    if (f == NULL) return CQ_EIO;
    size_t n = fread(buf, 1, len, f);
    fclose(f);
    return n == len ? CQ_OK : CQ_EIO;
}

/* -------------------------------------------------------------- RGB LEDs */

/* Simulated: the colour of the first LED is printed when it changes,
 * e.g. "RGB RGB0=#FF8000" (#000000 = off). */
cq_err_t cq_port_rgbled_write(const cq_periph_t *p, const uint8_t *grb, uint32_t count)
{
    static uint32_t last[32];
    static bool seen[32];
    if (p == NULL || p->kind != CQ_PERIPH_RGBLED || count == 0) return CQ_EINVAL;
    uint32_t rgb = ((uint32_t)grb[1] << 16) | ((uint32_t)grb[0] << 8) | grb[2];
    uint16_t slot = p->index % 32;
    if (!seen[slot] || last[slot] != rgb) {
        seen[slot] = true;
        last[slot] = rgb;
        printf("RGB %s=#%06lX\n", p->name, (unsigned long)rgb);
        fflush(stdout);
    }
    return CQ_OK;
}

/* --------------------------------------------------------------- restart */

cq_err_t cq_port_restart(void)
{
    if (posix_config.argv == NULL) return CQ_ENOTSUP;
    printf("restart\n");
    fflush(stdout);
    for (int fd = 3; fd < 1024; fd++) close(fd);      /* the server's sockets, the pty masters */
    execv("/proc/self/exe", posix_config.argv);
    return CQ_EIO;                                    /* only if execv failed */
}

/* ------------------------------------------------- I2C (not on the PC) */

cq_err_t cq_port_i2c_open(const cq_periph_t *p, uint32_t clock_hz)
{
    (void)p;
    (void)clock_hz;
    return CQ_ENOTSUP;
}

cq_err_t cq_port_i2c_transfer(const cq_periph_t *p, uint8_t addr, const uint8_t *tx, uint32_t tx_len,
                              uint8_t *rx, uint32_t rx_len, uint32_t timeout_ms)
{
    (void)p; (void)addr; (void)tx; (void)tx_len; (void)rx; (void)rx_len; (void)timeout_ms;
    return CQ_ENOTSUP;
}
