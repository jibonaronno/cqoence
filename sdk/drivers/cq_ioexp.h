// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * Digital I/O expanders (CQ_PERIPH_IOEXP rows of the board table), driven
 * for every port through cq_port_i2c_*. Used by the core's scan I/O
 * (core/cq_io.c); a port never sees these channels.
 *
 * The scan never waits for the bus: it reads and writes a cache. An I/O task
 * writes the cached outputs and reads the inputs right after each scan's
 * outputs (cq_ioexp_kick) and at least every 20 ms, so expander inputs are
 * at most one scan older than GPIO inputs.
 *
 * Chips: TCA9555 / PCA9555 / PCA9535 and MCP23017 (16 I/O, I2C). The SPI
 * chips of cq_types.h (MCP23S17, 74HC165 / 595) are not driven yet.
 */

#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "cq_types.h"
#include "cq_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Configure every expander of the board (directions from its channels,
 * outputs at their safe values first) and start the I/O task. */
cq_err_t cq_ioexp_init(const cq_board_t *board);

/* Cached input level of pin `pin` of the expander in periph row `row`. */
bool cq_ioexp_get(uint16_t row, uint8_t pin);

/* Set a cached output; written by the I/O task. */
void cq_ioexp_set(uint16_t row, uint8_t pin, bool level);

/* Ask the I/O task to write the outputs and read the inputs now. */
void cq_ioexp_kick(void);

#ifdef __cplusplus
}
#endif
