// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * Scan I/O: the board table between the process image and the port.
 *
 *   cq_io_scan_in   before the program: every input row -> its %I bit / word
 *   cq_io_scan_out  after the program:  every output row <- its %Q bit / word
 *   cq_io_safe      every output row -> its `safe` value
 *
 * The image is little-endian, like the engine's (engine-js/image.js): %IW2 is
 * bytes 4 (low) and 5 (high). CQ_CH_INVERT is applied here, so the port only
 * ever sees electrical levels. Rows on an I/O expander go to the expander
 * driver (sdk/drivers, not written yet) unless the port is an emulator.
 */

#include "cq_core_internal.h"

static const cq_board_t *s_board;
static bool s_emulator;
static uint32_t s_errors;

static bool on_port(const cq_channel_t *c)
{
    return c->expander == 0 || s_emulator;
}

static void count_error(cq_err_t err, const cq_channel_t *c, const char *what)
{
    if (err == CQ_OK) {
        return;
    }
    /* Report the first few, then only count: a broken pin must not flood the log. */
    if (s_errors++ < 8) {
        cq_core_log("%s %s: %s", what, c->name, cq_err_name(err));
    }
}

void cq_io_init(const cq_board_t *board, bool emulator)
{
    s_board = board;
    s_emulator = emulator;
    s_errors = 0;
    unsigned skipped = 0;
    for (uint16_t i = 0; i < board->channel_count; i++) {
        skipped += on_port(&board->channels[i]) ? 0 : 1;
    }
    if (skipped > 0) {
        cq_core_log("%u channels sit on I/O expanders: not driven yet (the expander drivers come with "
                    "the ESP32-S3 port)", skipped);
    }
}

static int32_t get_word(const uint8_t *image, const cq_channel_t *c)
{
    if (c->bytes == 4) {
        uint32_t v = (uint32_t)image[c->byte] | ((uint32_t)image[c->byte + 1] << 8) |
                     ((uint32_t)image[c->byte + 2] << 16) | ((uint32_t)image[c->byte + 3] << 24);
        return (int32_t)v;
    }
    uint16_t v = (uint16_t)(image[c->byte] | (image[c->byte + 1] << 8));
    return (c->flags & CQ_CH_SIGNED) ? (int32_t)(int16_t)v : (int32_t)v;
}

static void put_word(uint8_t *image, const cq_channel_t *c, int32_t value)
{
    uint32_t v = (uint32_t)value;
    image[c->byte] = (uint8_t)v;
    image[c->byte + 1] = (uint8_t)(v >> 8);
    if (c->bytes == 4) {
        image[c->byte + 2] = (uint8_t)(v >> 16);
        image[c->byte + 3] = (uint8_t)(v >> 24);
    }
}

void cq_io_scan_in(uint8_t *image, size_t len)
{
    if (s_board == NULL) {
        return;
    }
    for (uint16_t i = 0; i < s_board->channel_count; i++) {
        const cq_channel_t *c = &s_board->channels[i];
        if (c->area != CQ_AREA_I || !on_port(c) || (size_t)c->byte + c->bytes > len) {
            continue;
        }
        if (c->kind == CQ_CH_DI) {
            bool level = false;
            cq_err_t err = cq_port_di_read(c, &level);
            count_error(err, c, "read");
            if (err != CQ_OK) {
                continue;
            }
            bool on = (c->flags & CQ_CH_INVERT) ? !level : level;
            if (on) {
                image[c->byte] = (uint8_t)(image[c->byte] | (1u << c->bit));
            } else {
                image[c->byte] = (uint8_t)(image[c->byte] & ~(1u << c->bit));
            }
        } else if (c->kind == CQ_CH_AI) {
            int32_t raw = 0;
            cq_err_t err = cq_port_ai_read(c, &raw);
            count_error(err, c, "read");
            if (err == CQ_OK) {
                put_word(image, c, raw);
            }
        }
    }
}

void cq_io_scan_out(const uint8_t *image, size_t len)
{
    if (s_board == NULL) {
        return;
    }
    for (uint16_t i = 0; i < s_board->channel_count; i++) {
        const cq_channel_t *c = &s_board->channels[i];
        if (c->area != CQ_AREA_Q || !on_port(c) || (size_t)c->byte + c->bytes > len) {
            continue;
        }
        if (c->kind == CQ_CH_DO) {
            bool on = (image[c->byte] >> c->bit) & 1u;
            count_error(cq_port_do_write(c, (c->flags & CQ_CH_INVERT) ? !on : on), c, "write");
        } else if (c->kind == CQ_CH_AO) {
            count_error(cq_port_ao_write(c, get_word(image, c)), c, "write");
        }
    }
}

void cq_io_safe(void)
{
    if (s_board == NULL) {
        return;
    }
    for (uint16_t i = 0; i < s_board->channel_count; i++) {
        const cq_channel_t *c = &s_board->channels[i];
        if (!on_port(c)) {
            continue;
        }
        if (c->kind == CQ_CH_DO) {
            bool on = c->safe != 0;
            count_error(cq_port_do_write(c, (c->flags & CQ_CH_INVERT) ? !on : on), c, "safe");
        } else if (c->kind == CQ_CH_AO) {
            count_error(cq_port_ao_write(c, c->safe), c, "safe");
        }
    }
}
