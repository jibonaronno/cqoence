// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The I/O expander path on the PC: the real core scan I/O (core/cq_io.c) and
 * driver (drivers/cq_ioexp.c) with the HLPD-V2 board table, against two
 * simulated TCA9555 chips on a fake I2C bus. Built and run by
 * sdk/js/test/ioexp.test.js. Prints "ok" lines; exit code = failures.
 */

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "cq_core_internal.h"
#include "cq_ioexp.h"
#include "cq_os.h"

static int s_failed;

#define CHECK(cond, what)                                              \
    do {                                                               \
        if (cond) {                                                    \
            printf("ok - %s\n", what);                                 \
        } else {                                                       \
            printf("not ok - %s (line %d)\n", what, __LINE__);         \
            s_failed++;                                                \
        }                                                              \
    } while (0)

/* ------------------------------------------------------ simulated TCA9555 */

typedef struct {
    uint8_t address;
    uint8_t reg[8];        /* 0/1 input, 2/3 output, 4/5 polarity, 6/7 config */
    uint16_t pins_in;      /* levels the outside world drives on input pins */
    int writes;
} tca_t;

static tca_t s_chips[2] = { { .address = 0x20, .reg = { 0, 0, 0xFF, 0xFF, 0, 0, 0xFF, 0xFF } },
                            { .address = 0x21, .reg = { 0, 0, 0xFF, 0xFF, 0, 0, 0xFF, 0xFF } } };
static int s_opened;

static uint16_t reg16(const tca_t *t, int r)
{
    return (uint16_t)(t->reg[r] | (t->reg[r + 1] << 8));
}

cq_err_t cq_port_i2c_open(const cq_periph_t *p, uint32_t clock_hz)
{
    (void)p;
    (void)clock_hz;
    s_opened++;
    return CQ_OK;
}

cq_err_t cq_port_i2c_transfer(const cq_periph_t *p, uint8_t addr, const uint8_t *tx, uint32_t tx_len,
                              uint8_t *rx, uint32_t rx_len, uint32_t timeout_ms)
{
    (void)p;
    (void)timeout_ms;
    tca_t *t = NULL;
    for (int i = 0; i < 2; i++) if (s_chips[i].address == addr) t = &s_chips[i];
    if (t == NULL || tx_len < 1) return CQ_EIO;
    int r = tx[0];
    for (uint32_t i = 1; i < tx_len; i++) {        /* writes auto-increment */
        t->reg[(r + (int)i - 1) & 7] = tx[i];
        t->writes++;
    }
    /* Input registers show the outside levels on input pins and the latch on output pins. */
    uint16_t cfg = reg16(t, 6);
    uint16_t in = (uint16_t)((t->pins_in & cfg) | (reg16(t, 2) & (uint16_t)~cfg));
    t->reg[0] = (uint8_t)in;
    t->reg[1] = (uint8_t)(in >> 8);
    for (uint32_t i = 0; i < rx_len; i++) rx[i] = t->reg[(r + (int)i) & 7];
    return CQ_OK;
}

/* GPIO channels (the analog inputs) are not under test here. */
cq_err_t cq_port_di_read(const cq_channel_t *ch, bool *level) { (void)ch; *level = false; return CQ_OK; }
cq_err_t cq_port_do_write(const cq_channel_t *ch, bool level) { (void)ch; (void)level; return CQ_OK; }
cq_err_t cq_port_ai_read(const cq_channel_t *ch, int32_t *raw) { (void)ch; *raw = 1234; return CQ_OK; }
cq_err_t cq_port_ao_write(const cq_channel_t *ch, int32_t raw) { (void)ch; (void)raw; return CQ_OK; }

void cq_core_log(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    fputs("# ", stdout);
    vprintf(fmt, ap);
    fputc('\n', stdout);
    va_end(ap);
}

/* ------------------------------------------------------------------ test */

int main(void)
{
    uint8_t image_i[16] = { 0 };
    uint8_t image_q[2] = { 0 };

    cq_io_init(&cq_board, false);
    CHECK(s_opened >= 1, "the I2C bus is opened");
    CHECK(reg16(&s_chips[0], 6) == 0xFFFF, "EXP_DI (0x20): every pin an input");
    CHECK(reg16(&s_chips[1], 6) == 0xFC00, "EXP_DO (0x21): P00..P07, P10, P11 outputs, the rest inputs");
    CHECK(reg16(&s_chips[1], 2) == 0x0000, "EXP_DO: outputs at their safe value (off) before they become outputs");

    s_chips[0].pins_in = 0x0009;                    /* DI0 and DI3 high */
    cq_ioexp_kick();
    cq_os_sleep_ms(60);
    cq_io_scan_in(image_i, sizeof(image_i));
    CHECK(image_i[0] == 0x09, "DI0 and DI3 reach %IX0.0 and %IX0.3");
    CHECK(image_i[4] == (1234 & 0xFF) && image_i[5] == (1234 >> 8), "AI0 (GPIO) still reaches %IW2");

    image_q[0] = 0x81;                              /* DO0, DO7 */
    image_q[1] = 0x02;                              /* DO9 = %QX1.1 */
    cq_io_scan_out(image_q, sizeof(image_q));
    cq_os_sleep_ms(60);
    CHECK(reg16(&s_chips[1], 2) == 0x0281, "DO0, DO7 and DO9 reach P00, P07 and P11 after the scan");

    int writes = s_chips[1].writes;
    cq_io_scan_out(image_q, sizeof(image_q));
    cq_os_sleep_ms(60);
    CHECK(s_chips[1].writes == writes, "unchanged outputs are not written again");

    cq_io_safe();
    cq_os_sleep_ms(60);
    CHECK(reg16(&s_chips[1], 2) == 0x0000, "safe: every expander output off");

    printf("%d failed\n", s_failed);
    return s_failed;
}
