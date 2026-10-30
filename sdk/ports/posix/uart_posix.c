// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * UARTs of the PC port (cq_port_uart_* of cq_port.h): every UART row of the
 * board table becomes a pseudo-terminal when a program opens it. The PC
 * port prints its name ("UART0 is /dev/pts/5") and links it as
 * <data>/UART0, so a terminal program can be the other end:
 *
 *   picocom cq-plc-data/UART0        or    screen cq-plc-data/UART0
 *
 * With --uart-loopback every byte sent comes back as received (tests). A
 * pump thread moves the bytes between the queues and the pseudo-terminals,
 * so the scan never waits. The baud rate and framing are only recorded.
 */

#define _XOPEN_SOURCE 700
#define _DEFAULT_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <termios.h>
#include <unistd.h>

#include "cq_os.h"
#include "posix_port.h"

#define RING_BYTES 4096u

typedef struct {
    uint8_t data[RING_BYTES];
    uint32_t head;              /* next byte to write */
    uint32_t count;
} ring_t;

typedef struct {
    bool open;
    int master;                 /* -1 in loopback mode */
    int slave;                  /* kept open so the master never reads EIO */
    ring_t tx;
    ring_t rx;
    uint32_t errors;
    char link[1100];
} uart_t;

static const cq_board_t *s_board;
static uart_t *s_uarts;         /* one per periph row */
static pthread_mutex_t s_lock = PTHREAD_MUTEX_INITIALIZER;
static bool s_pump_started;

static uint32_t ring_put(ring_t *r, const uint8_t *data, uint32_t len)
{
    uint32_t n = 0;
    while (n < len && r->count < RING_BYTES) {
        r->data[r->head] = data[n++];
        r->head = (r->head + 1) % RING_BYTES;
        r->count++;
    }
    return n;
}

static uint32_t ring_get(ring_t *r, uint8_t *out, uint32_t cap)
{
    uint32_t n = 0;
    uint32_t tail = (r->head + RING_BYTES - r->count) % RING_BYTES;
    while (n < cap && r->count > 0) {
        out[n++] = r->data[tail];
        tail = (tail + 1) % RING_BYTES;
        r->count--;
    }
    return n;
}

static uart_t *state_of(const cq_periph_t *p)
{
    if (s_board == NULL || s_uarts == NULL || p == NULL || p->index >= s_board->periph_count) {
        return NULL;
    }
    return &s_uarts[p->index];
}

static void *pump(void *arg)
{
    (void)arg;
    uint8_t buf[512];
    for (;;) {
        pthread_mutex_lock(&s_lock);
        for (uint16_t i = 0; s_board != NULL && i < s_board->periph_count; i++) {
            uart_t *u = &s_uarts[i];
            if (!u->open) continue;
            if (u->master < 0) {                                 /* loopback */
                uint32_t n = ring_get(&u->tx, buf, sizeof(buf));
                if (ring_put(&u->rx, buf, n) < n) u->errors++;   /* overrun */
                continue;
            }
            if (u->tx.count > 0) {
                uint32_t tail = (u->tx.head + RING_BYTES - u->tx.count) % RING_BYTES;
                uint32_t chunk = u->tx.count < RING_BYTES - tail ? u->tx.count : RING_BYTES - tail;
                ssize_t w = write(u->master, &u->tx.data[tail], chunk);
                if (w > 0) u->tx.count -= (uint32_t)w;
            }
            ssize_t r = read(u->master, buf, sizeof(buf));
            if (r > 0 && ring_put(&u->rx, buf, (uint32_t)r) < (uint32_t)r) u->errors++;
        }
        pthread_mutex_unlock(&s_lock);
        cq_os_sleep_ms(2);
    }
    return NULL;
}

void posix_uart_init(const cq_board_t *board)
{
    s_board = board;
    s_uarts = calloc(board->periph_count ? board->periph_count : 1, sizeof(uart_t));
}

const char *cq_port_periph_unavailable(const cq_periph_t *p)
{
    if (p->kind != CQ_PERIPH_UART) return NULL;       /* RGB LEDs: always (simulated) */
    for (int i = 0; i < posix_config.uart_off_count; i++) {
        if (strcmp(posix_config.uart_off[i], p->name) == 0) {
            return "disabled in firmware (PC port option --no-uart)";
        }
    }
    return NULL;
}

cq_err_t cq_port_uart_open(const cq_periph_t *p, const cq_uart_config_t *cfg)
{
    uart_t *u = state_of(p);
    if (u == NULL || p->kind != CQ_PERIPH_UART) return CQ_EINVAL;
    if (cq_port_periph_unavailable(p) != NULL) return CQ_ENOTSUP;
    (void)cfg;
    pthread_mutex_lock(&s_lock);
    if (u->open) {
        pthread_mutex_unlock(&s_lock);
        return CQ_EBUSY;
    }
    memset(&u->tx, 0, sizeof(u->tx));
    memset(&u->rx, 0, sizeof(u->rx));
    u->errors = 0;
    u->master = -1;
    u->slave = -1;
    if (!posix_config.uart_loopback) {
        int m = posix_openpt(O_RDWR | O_NOCTTY | O_NONBLOCK);
        if (m < 0 || grantpt(m) != 0 || unlockpt(m) != 0) {
            if (m >= 0) close(m);
            pthread_mutex_unlock(&s_lock);
            return CQ_EIO;
        }
        const char *name = ptsname(m);
        int s = name != NULL ? open(name, O_RDWR | O_NOCTTY) : -1;
        if (s >= 0) {
            struct termios t;
            if (tcgetattr(s, &t) == 0) {
                cfmakeraw(&t);                  /* no echo: what we send never comes back */
                tcsetattr(s, TCSANOW, &t);
            }
        }
        u->master = m;
        u->slave = s;
        snprintf(u->link, sizeof(u->link), "%s/%s", posix_config.data_dir, p->name);
        unlink(u->link);
        if (name != NULL && symlink(name, u->link) != 0) u->link[0] = '\0';
        printf("UART %s is %s%s%s (%lu baud)\n", p->name, name ? name : "?", u->link[0] ? ", also " : "",
               u->link, (unsigned long)cfg->baud);
        fflush(stdout);
    }
    u->open = true;
    if (!s_pump_started) {
        pthread_t t;
        s_pump_started = pthread_create(&t, NULL, pump, NULL) == 0;
        if (s_pump_started) pthread_detach(t);
    }
    pthread_mutex_unlock(&s_lock);
    return CQ_OK;
}

cq_err_t cq_port_uart_close(const cq_periph_t *p)
{
    uart_t *u = state_of(p);
    if (u == NULL) return CQ_EINVAL;
    pthread_mutex_lock(&s_lock);
    if (u->open) {
        if (u->master >= 0) close(u->master);
        if (u->slave >= 0) close(u->slave);
        if (u->link[0]) unlink(u->link);
        u->master = u->slave = -1;
        u->link[0] = '\0';
        u->open = false;
        if (!posix_config.uart_loopback) {
            printf("UART %s closed\n", p->name);
            fflush(stdout);
        }
    }
    pthread_mutex_unlock(&s_lock);
    return CQ_OK;
}

cq_err_t cq_port_uart_write(const cq_periph_t *p, const uint8_t *data, uint32_t len, uint32_t *accepted)
{
    uart_t *u = state_of(p);
    *accepted = 0;
    if (u == NULL) return CQ_EINVAL;
    pthread_mutex_lock(&s_lock);
    cq_err_t err = u->open ? CQ_OK : CQ_ENOTCONN;
    if (err == CQ_OK) *accepted = ring_put(&u->tx, data, len);
    pthread_mutex_unlock(&s_lock);
    return err;
}

cq_err_t cq_port_uart_read(const cq_periph_t *p, uint8_t *buf, uint32_t cap, uint32_t *got)
{
    uart_t *u = state_of(p);
    *got = 0;
    if (u == NULL) return CQ_EINVAL;
    pthread_mutex_lock(&s_lock);
    cq_err_t err = u->open ? CQ_OK : CQ_ENOTCONN;
    if (err == CQ_OK) *got = ring_get(&u->rx, buf, cap);
    pthread_mutex_unlock(&s_lock);
    return err;
}

cq_err_t cq_port_uart_status(const cq_periph_t *p, cq_uart_status_t *status)
{
    uart_t *u = state_of(p);
    if (u == NULL) return CQ_EINVAL;
    pthread_mutex_lock(&s_lock);
    memset(status, 0, sizeof(*status));
    status->tx_pending = u->tx.count;
    status->rx_available = u->rx.count;
    status->errors = u->errors;
    pthread_mutex_unlock(&s_lock);
    return CQ_OK;
}
