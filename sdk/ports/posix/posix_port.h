// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * Settings and the simulated pins of the PC port, shared by its main.c and
 * cq_port_posix.c. Not part of the SDK's port ABI.
 */

#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "cq_port.h"

typedef struct {
    uint16_t http_port;        /* the IDE at http://localhost:<port>/ide/, protocol on /ws */
    const char *web_root;      /* jsengine/st-engine/web-ide */
    const char *engine_dir;    /* holds st-runtime.js and cq-sdk.js (jsengine/st-engine/dist) */
    const char *host_js;       /* sdk/js/host.js */
    const char *data_dir;      /* PLC files (files/) and nvram.bin */
    bool uart_loopback;        /* --uart-loopback: every UART receives what it sends */
    const char *uart_off[8];   /* --no-uart NAME: UARTs the "firmware" keeps (D5 tests) */
    int uart_off_count;
    char **argv;               /* to start again on cq_port_restart() */
} posix_config_t;

extern posix_config_t posix_config;

/* Simulated channel values, by channel row index. */
void posix_sim_set(uint16_t index, int32_t value);
int32_t posix_sim_get(uint16_t index);

/* Called with every output change (row index, new value). */
typedef void (*posix_output_fn)(const cq_channel_t *ch, int32_t value);
void posix_sim_on_output(posix_output_fn fn);

/* uart_posix.c: the board's UARTs as pseudo-terminals. */
void posix_uart_init(const cq_board_t *board);
