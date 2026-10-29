// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * What the ESP32-S3 port needs from the firmware around it (espusbncm): the
 * IDE link. The firmware owns USB-NCM and the HTTP / WebSocket server; it
 * hands every /ws message to cq_core_receive() and gives the port its
 * broadcast function here, before cq_core_start().
 */

#pragma once

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef void (*cq_esp32s3_send_fn)(const char *data, size_t len);

/* Outgoing IDE messages go to `send` (e.g. web_server_broadcast). */
void cq_esp32s3_set_transport(cq_esp32s3_send_fn send);

#ifdef __cplusplus
}
#endif
