// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_net.h: TCP and UDP sockets for the protocol services.
 *
 * Modbus TCP, OPC UA, DNP3 over IP and the IDE link of a port use these
 * functions instead of an OS socket API. The SDK implements them once on
 * the BSD socket API (os/cq_net_bsd.c): lwIP on ESP32-S3, STM32 and RP2350,
 * the kernel on Linux. A port normally just links that file; a port without
 * BSD sockets writes its own cq_net_<stack>.c.
 *
 * The port's only network job is bringing the interfaces up
 * (cq_port_net_start and friends in cq_port.h).
 *
 * Every call is non-blocking: it returns CQ_EAGAIN when it would have to
 * wait. A service task that has nothing to do calls cq_net_wait() to sleep
 * until one of its sockets is ready. Sockets are used by one task at a time.
 * TLS (OPC UA security) is layered on top by the service (mbedTLS), with
 * cq_port_random as its entropy source.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cq_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct cq_net_sock *cq_net_sock_t;

typedef struct {
    uint8_t  family;            /* 4 = IPv4 (ABI 1); 6 reserved for IPv6 */
    uint8_t  reserved;
    uint16_t port;              /* host byte order */
    uint8_t  addr[16];          /* IPv4 in addr[0..3] */
} cq_net_addr_t;

/* "192.168.20.10" + port -> address. CQ_EINVAL if the text is not an address
 * (host names are not resolved in ABI 1). */
cq_err_t cq_net_addr_parse(const char *text, uint16_t port, cq_net_addr_t *addr);

/* ------------------------------------------------------------------- TCP */

/* Listen on a local port (Modbus TCP server: 502, OPC UA: 4840, DNP3: 20000). */
cq_err_t cq_net_tcp_listen(cq_net_sock_t *listener, uint16_t port, uint8_t backlog);

/* A waiting connection, or CQ_EAGAIN. `peer` may be NULL. */
cq_err_t cq_net_tcp_accept(cq_net_sock_t listener, cq_net_sock_t *client, cq_net_addr_t *peer);

/* Start a connection (client role). Returns CQ_OK when connected at once,
 * CQ_EAGAIN while it is in progress: then poll cq_net_tcp_connected(). */
cq_err_t cq_net_tcp_connect(cq_net_sock_t *sock, const cq_net_addr_t *to);

/* CQ_OK once connected, CQ_EAGAIN while connecting, CQ_ECONNREFUSED or
 * CQ_ETIMEOUT if it failed. */
cq_err_t cq_net_tcp_connected(cq_net_sock_t sock);

/* Send / receive what fits now. *sent or *got may be 0 with CQ_EAGAIN.
 * cq_net_recv returns CQ_ENOTCONN when the peer has closed the connection. */
cq_err_t cq_net_send(cq_net_sock_t sock, const void *data, size_t len, size_t *sent);
cq_err_t cq_net_recv(cq_net_sock_t sock, void *buf, size_t cap, size_t *got);

/* ------------------------------------------------------------------- UDP */

/* Open a UDP socket on a local port (0 = any). */
cq_err_t cq_net_udp_open(cq_net_sock_t *sock, uint16_t local_port);
cq_err_t cq_net_udp_sendto(cq_net_sock_t sock, const cq_net_addr_t *to, const void *data,
                           size_t len);
/* One datagram, or CQ_EAGAIN. A datagram longer than cap is cut. */
cq_err_t cq_net_udp_recvfrom(cq_net_sock_t sock, cq_net_addr_t *from, void *buf, size_t cap,
                             size_t *got);

/* ---------------------------------------------------------------- common */

void cq_net_close(cq_net_sock_t sock);

/*
 * Wait until one of `count` sockets can be read (or accepted / connected)
 * or timeout_ms passes (CQ_OS_FOREVER from cq_os.h waits without limit).
 * ready[i] is set true for every ready socket. Only service tasks wait here,
 * never the PLC task. CQ_ETIMEOUT if nothing became ready.
 */
cq_err_t cq_net_wait(const cq_net_sock_t *socks, bool *ready, size_t count, uint32_t timeout_ms);

#ifdef __cplusplus
}
#endif
