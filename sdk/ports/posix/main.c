// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The PC port's program: a CQOENCE PLC on the PC, emulating the hardware
 * model it was built with (make BOARD=hlpd-v2 ...).
 *
 *   cq-plc [--http PORT] [--web DIR] [--engine DIR] [--host FILE] [--data DIR]
 *          [--uart-loopback] [--no-uart NAME]
 *
 * Open http://localhost:PORT/ide/ for the IDE. The console sets simulated
 * inputs and shows the outputs:
 *
 *   DI0=1      set a digital input (1 / 0)
 *   AI0=2048   set an analog input (raw counts)
 *   show       every channel and its value
 *   help, quit
 *
 * Every output change is printed as "OUT DO3=1". The board's UARTs are
 * pseudo-terminals (uart_posix.c); --uart-loopback makes each one receive
 * what it sends, --no-uart UART0 makes UART0 unavailable like a firmware
 * that keeps it for the console (menuconfig CQ_UART0_PLC off).
 */

#define _POSIX_C_SOURCE 200809L

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "cq_os.h"
#include "posix_port.h"

#ifndef CQ_REPO_ROOT
#define CQ_REPO_ROOT "."
#endif

static void print_output(const cq_channel_t *ch, int32_t value)
{
    printf("OUT %s=%ld\n", ch->name, (long)value);
    fflush(stdout);
}

static const cq_channel_t *find(const char *name)
{
    for (uint16_t i = 0; i < cq_board.channel_count; i++) {
        if (strcasecmp(cq_board.channels[i].name, name) == 0) return &cq_board.channels[i];
    }
    return NULL;
}

static void show(void)
{
    static const char *const kinds[] = { "", "DI", "DO", "AI", "AO" };
    for (uint16_t i = 0; i < cq_board.channel_count; i++) {
        const cq_channel_t *c = &cq_board.channels[i];
        printf("  %-5s %s  %ld\n", c->name, kinds[c->kind], (long)posix_sim_get(c->index));
    }
    fflush(stdout);
}

/* The network settings a real board would bring up now: from the NVRAM copy
 * of the device configuration, else the board's defaults. The PC itself
 * keeps its own network; this is a report only. */
static void report_network(void)
{
    for (uint16_t i = 0; i < cq_board.periph_count; i++) {
        const cq_periph_t *p = &cq_board.periphs[i];
        if (p->kind != CQ_PERIPH_NET) continue;
        cq_netcfg_t n;
        if (cq_core_netcfg_get(p->name, &n) != CQ_OK) {
            printf("Network %s: board default\n", p->name);
        } else if (!n.enabled) {
            printf("Network %s: off (device configuration)\n", p->name);
        } else if (n.dhcp) {
            printf("Network %s: DHCP (device configuration)\n", p->name);
        } else {
            printf("Network %s: static %s/%u%s%s (device configuration)\n", p->name, n.ip, (unsigned)n.prefix,
                   n.gateway[0] ? " via " : "", n.gateway);
        }
    }
}

static void usage(void)
{
    puts("usage: cq-plc [--http PORT] [--web DIR] [--engine DIR] [--host FILE] [--data DIR]\n"
         "              [--uart-loopback] [--no-uart NAME]");
}

static void console(void)
{
    char line[256];
    while (fgets(line, sizeof(line), stdin) != NULL) {
        line[strcspn(line, "\r\n")] = '\0';
        char *eq = strchr(line, '=');
        if (line[0] == '\0') continue;
        if (strcmp(line, "quit") == 0 || strcmp(line, "exit") == 0) exit(0);
        if (strcmp(line, "show") == 0) { show(); continue; }
        if (strcmp(line, "help") == 0) { puts("DI0=1 | AI0=2048 | show | quit"); fflush(stdout); continue; }
        if (eq == NULL) { puts("ERR expected NAME=VALUE, show, help or quit"); fflush(stdout); continue; }
        *eq = '\0';
        const cq_channel_t *c = find(line);
        if (c == NULL || (c->kind != CQ_CH_DI && c->kind != CQ_CH_AI)) {
            printf("ERR %s is not an input of %s\n", line, cq_board.model);
        } else {
            long v = strtol(eq + 1, NULL, 0);
            posix_sim_set(c->index, (int32_t)(c->kind == CQ_CH_DI ? (v != 0) : v));
            printf("OK %s=%ld\n", c->name, c->kind == CQ_CH_DI ? (long)(v != 0) : v);
        }
        fflush(stdout);
    }
    /* stdin closed: keep running as a server. */
    for (;;) cq_os_sleep_ms(1000);
}

int main(int argc, char **argv)
{
    posix_config.http_port = 8080;
    posix_config.web_root = CQ_REPO_ROOT "/jsengine/st-engine/web-ide";
    posix_config.engine_dir = CQ_REPO_ROOT "/jsengine/st-engine/dist";
    posix_config.host_js = CQ_REPO_ROOT "/sdk/js/host.js";
    posix_config.data_dir = "cq-plc-data";
    for (int i = 1; i < argc; i++) {
        const char *next = i + 1 < argc ? argv[i + 1] : NULL;
        if (strcmp(argv[i], "--http") == 0 && next) posix_config.http_port = (uint16_t)atoi(argv[++i]);
        else if (strcmp(argv[i], "--web") == 0 && next) posix_config.web_root = argv[++i];
        else if (strcmp(argv[i], "--engine") == 0 && next) posix_config.engine_dir = argv[++i];
        else if (strcmp(argv[i], "--host") == 0 && next) posix_config.host_js = argv[++i];
        else if (strcmp(argv[i], "--data") == 0 && next) posix_config.data_dir = argv[++i];
        else if (strcmp(argv[i], "--uart-loopback") == 0) posix_config.uart_loopback = true;
        else if (strcmp(argv[i], "--no-uart") == 0 && next && posix_config.uart_off_count < 8) {
            posix_config.uart_off[posix_config.uart_off_count++] = argv[++i];
        }
        else { usage(); return strcmp(argv[i], "--help") == 0 ? 0 : 2; }
    }
    posix_config.argv = argv;
    setvbuf(stdout, NULL, _IOLBF, 0);
    posix_sim_on_output(print_output);

    cq_err_t err = cq_core_start(&cq_board);
    if (err != CQ_OK) {
        fprintf(stderr, "cq-plc: start failed: %s\n", cq_err_name(err));
        return 1;
    }
    printf("cQoence PC port: %s (%s)\n", cq_board.model, cq_board.name);
    report_network();
    printf("IDE: http://localhost:%u/ide/   PLC files: %s/files\n", posix_config.http_port, posix_config.data_dir);
    printf("Console: DI0=1, AI0=2048, show, help, quit\n");
    console();
    return 0;
}
