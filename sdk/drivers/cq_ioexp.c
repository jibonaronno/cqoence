// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * I/O expander driver (see cq_ioexp.h).
 *
 * Both supported chips are 16 pins in two 8-bit ports, with 16-bit register
 * pairs that auto-increment, so one table describes them:
 *
 *              direction (1 = input)   input   output latch
 *   TCA9555    0x06 / 0x07             0x00    0x02
 *   MCP23017   0x00 / 0x01 (IODIR)     0x12    0x14 (OLAT)   (IOCON.BANK = 0, power-on default)
 *
 * Pin n is bit n % 8 of port n / 8 (TCA9555 P00..P17 -> 0..15,
 * MCP23017 GPA0..GPB7 -> 0..15, as tools/cq-board.js numbers them).
 */

#include "cq_ioexp.h"

#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "cq_os.h"

#define IO_PERIOD_MS 20
#define I2C_TIMEOUT_MS 20

typedef struct {
    uint8_t dir;
    uint8_t input;
    uint8_t output;
} chip_regs_t;

typedef struct {
    uint16_t row;               /* periph row of the expander */
    const cq_periph_t *bus;     /* its I2C bus row */
    uint8_t address;
    chip_regs_t regs;
    uint16_t outputs;           /* pins used as outputs (1 = output) */
    uint16_t out;               /* cached output levels */
    uint16_t in;                /* cached input levels */
    bool dirty;                 /* `out` not written yet */
    bool ok;                    /* configured; false: inputs read 0, outputs are not written */
    uint32_t errors;
} expander_t;

static const cq_board_t *s_board;
static expander_t *s_exp;
static uint16_t s_count;
static cq_os_mutex_t s_lock;    /* the cache; the bus is used by the I/O task only (and init) */
static cq_os_queue_t s_kick;

static expander_t *find(uint16_t row)
{
    for (uint16_t i = 0; i < s_count; i++) {
        if (s_exp[i].row == row) return &s_exp[i];
    }
    return NULL;
}

static cq_err_t write16(expander_t *e, uint8_t reg, uint16_t value)
{
    uint8_t tx[3] = { reg, (uint8_t)value, (uint8_t)(value >> 8) };
    return cq_port_i2c_transfer(e->bus, e->address, tx, 3, NULL, 0, I2C_TIMEOUT_MS);
}

static cq_err_t read16(expander_t *e, uint8_t reg, uint16_t *value)
{
    uint8_t tx = reg;
    uint8_t rx[2] = { 0, 0 };
    cq_err_t err = cq_port_i2c_transfer(e->bus, e->address, &tx, 1, rx, 2, I2C_TIMEOUT_MS);
    if (err == CQ_OK) *value = (uint16_t)(rx[0] | (rx[1] << 8));
    return err;
}

static void note_error(expander_t *e, cq_err_t err)
{
    if (err != CQ_OK && e->errors++ < 4) {
        cq_core_log("I/O expander %s: %s", s_board->periphs[e->row].name, cq_err_name(err));
    }
}

/* One round: outputs, then inputs. I/O task only. */
static void refresh(expander_t *e)
{
    if (!e->ok) return;
    cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
    bool dirty = e->dirty;
    uint16_t out = e->out;
    e->dirty = false;
    cq_os_mutex_unlock(s_lock);
    if (dirty) note_error(e, write16(e, e->regs.output, out));
    uint16_t in = 0;
    cq_err_t err = read16(e, e->regs.input, &in);
    note_error(e, err);
    if (err == CQ_OK) {
        cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
        e->in = in;
        cq_os_mutex_unlock(s_lock);
    }
}

static void io_task(void *arg)
{
    (void)arg;
    for (;;) {
        uint8_t token;
        cq_os_queue_receive(s_kick, &token, IO_PERIOD_MS);
        while (cq_os_queue_receive(s_kick, &token, CQ_OS_NO_WAIT) == CQ_OK) {
        }
        for (uint16_t i = 0; i < s_count; i++) refresh(&s_exp[i]);
    }
}

static bool regs_of(uint16_t chip, chip_regs_t *regs)
{
    switch (chip) {
    case CQ_CHIP_TCA9555: *regs = (chip_regs_t){ 0x06, 0x00, 0x02 }; return true;
    case CQ_CHIP_MCP23017: *regs = (chip_regs_t){ 0x00, 0x12, 0x14 }; return true;
    default: return false;
    }
}

cq_err_t cq_ioexp_init(const cq_board_t *board)
{
    s_board = board;
    s_count = 0;
    for (uint16_t i = 0; i < board->periph_count; i++) {
        if (board->periphs[i].kind == CQ_PERIPH_IOEXP) s_count++;
    }
    if (s_count == 0) return CQ_OK;
    s_exp = calloc(s_count, sizeof(expander_t));
    if (s_exp == NULL) return CQ_ENOMEM;
    cq_err_t err = cq_os_mutex_create(&s_lock);
    if (err == CQ_OK) err = cq_os_queue_create(&s_kick, 1, 4);
    if (err != CQ_OK) return err;

    uint16_t n = 0;
    for (uint16_t i = 0; i < board->periph_count; i++) {
        const cq_periph_t *p = &board->periphs[i];
        if (p->kind != CQ_PERIPH_IOEXP) continue;
        expander_t *e = &s_exp[n++];
        e->row = i;
        e->address = (uint8_t)p->address;
        e->bus = p->bus < board->periph_count ? &board->periphs[p->bus] : NULL;
        if (!regs_of(p->chip, &e->regs) || e->bus == NULL || e->bus->kind != CQ_PERIPH_I2C) {
            cq_core_log("I/O expander %s: chip %u on this bus is not supported yet", p->name, (unsigned)p->chip);
            continue;
        }
        /* Directions and safe levels from the channels that use this expander. */
        for (uint16_t c = 0; c < board->channel_count; c++) {
            const cq_channel_t *ch = &board->channels[c];
            if (ch->expander != i + 1 || ch->pin > 15) continue;
            if (ch->kind == CQ_CH_DO) {
                bool on = ch->safe != 0;
                e->outputs |= (uint16_t)(1u << ch->pin);
                if ((ch->flags & CQ_CH_INVERT) ? !on : on) e->out |= (uint16_t)(1u << ch->pin);
            }
        }
        err = cq_port_i2c_open(e->bus, e->bus->default_rate ? e->bus->default_rate : 100000);
        if (err != CQ_OK && err != CQ_EBUSY) {
            note_error(e, err);
            continue;
        }
        /* Safe output levels first, then switch those pins to outputs. */
        err = write16(e, e->regs.output, e->out);
        if (err == CQ_OK) err = write16(e, e->regs.dir, (uint16_t)~e->outputs);
        if (err == CQ_OK) err = read16(e, e->regs.input, &e->in);
        note_error(e, err);
        e->ok = err == CQ_OK;
    }
    cq_os_task_t task;
    return cq_os_task_create(&task, "cq_ioexp", io_task, NULL, 4096, CQ_OS_PRIO_IO, CQ_OS_ANY_CORE);
}

bool cq_ioexp_get(uint16_t row, uint8_t pin)
{
    expander_t *e = find(row);
    if (e == NULL || pin > 15) return false;
    cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
    bool level = (e->in >> pin) & 1u;
    cq_os_mutex_unlock(s_lock);
    return level;
}

void cq_ioexp_set(uint16_t row, uint8_t pin, bool level)
{
    expander_t *e = find(row);
    if (e == NULL || pin > 15) return;
    uint16_t bit = (uint16_t)(1u << pin);
    cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
    uint16_t out = level ? (uint16_t)(e->out | bit) : (uint16_t)(e->out & ~bit);
    if (out != e->out) {
        e->out = out;
        e->dirty = true;
    }
    cq_os_mutex_unlock(s_lock);
}

void cq_ioexp_kick(void)
{
    uint8_t token = 1;
    if (s_kick != NULL) cq_os_queue_send(s_kick, &token, CQ_OS_NO_WAIT);
}
