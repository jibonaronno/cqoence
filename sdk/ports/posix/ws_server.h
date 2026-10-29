// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * A small HTTP + WebSocket server for the PC port, on cq_net.h: it serves the
 * web IDE's files under /ide/ and carries the IDE protocol on /ws, like the
 * ESP32-S3 firmware does. One thread; any number of IDE connections get every
 * event (broadcast).
 */

#pragma once

#include <stddef.h>
#include <stdint.h>

#include "cq_err.h"

typedef void (*ws_message_fn)(const char *text, size_t len);

/* Start listening on `port`; files come from web_root (the web-ide folder). */
cq_err_t ws_server_start(uint16_t port, const char *web_root, ws_message_fn on_message);

/* Send one text message to every connected WebSocket client. Any thread. */
cq_err_t ws_server_broadcast(const char *text, size_t len);
