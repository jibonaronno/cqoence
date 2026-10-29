// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_net.h on the BSD socket API: Linux, and lwIP's socket layer on the
 * MCUs (ESP-IDF, STM32 + lwIP, RP2350 + lwIP). Every socket is non-blocking;
 * cq_net_wait() is poll().
 */

#define _POSIX_C_SOURCE 200809L
#define _DEFAULT_SOURCE

#include "cq_net.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

enum { SOCK_LISTENER, SOCK_TCP, SOCK_UDP };

struct cq_net_sock {
    int fd;
    int kind;
    bool connecting;
};

static cq_err_t from_errno(int e)
{
    switch (e) {
    case EAGAIN:
#if EWOULDBLOCK != EAGAIN
    case EWOULDBLOCK:
#endif
    case EINPROGRESS:
        return CQ_EAGAIN;
    case ECONNREFUSED:
    case EHOSTUNREACH:
    case ENETUNREACH:
        return CQ_ECONNREFUSED;
    case ETIMEDOUT:
        return CQ_ETIMEOUT;
    case ENOTCONN:
    case ECONNRESET:
    case EPIPE:
        return CQ_ENOTCONN;
    case ENOMEM:
    case ENOBUFS:
        return CQ_ENOMEM;
    case EADDRINUSE:
        return CQ_EBUSY;
    default:
        return CQ_EIO;
    }
}

static cq_err_t wrap(int fd, int kind, cq_net_sock_t *out)
{
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) {
        close(fd);
        return CQ_EIO;
    }
    struct cq_net_sock *s = calloc(1, sizeof(*s));
    if (s == NULL) {
        close(fd);
        return CQ_ENOMEM;
    }
    s->fd = fd;
    s->kind = kind;
    *out = s;
    return CQ_OK;
}

static void to_sockaddr(const cq_net_addr_t *a, struct sockaddr_in *sa)
{
    memset(sa, 0, sizeof(*sa));
    sa->sin_family = AF_INET;
    sa->sin_port = htons(a->port);
    memcpy(&sa->sin_addr.s_addr, a->addr, 4);
}

static void from_sockaddr(const struct sockaddr_in *sa, cq_net_addr_t *a)
{
    memset(a, 0, sizeof(*a));
    a->family = 4;
    a->port = ntohs(sa->sin_port);
    memcpy(a->addr, &sa->sin_addr.s_addr, 4);
}

cq_err_t cq_net_addr_parse(const char *text, uint16_t port, cq_net_addr_t *addr)
{
    struct in_addr in;
    if (text == NULL || addr == NULL || inet_pton(AF_INET, text, &in) != 1) {
        return CQ_EINVAL;
    }
    memset(addr, 0, sizeof(*addr));
    addr->family = 4;
    addr->port = port;
    memcpy(addr->addr, &in.s_addr, 4);
    return CQ_OK;
}

/* ------------------------------------------------------------------- TCP */

cq_err_t cq_net_tcp_listen(cq_net_sock_t *listener, uint16_t port, uint8_t backlog)
{
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        return from_errno(errno);
    }
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    struct sockaddr_in sa;
    memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET;
    sa.sin_port = htons(port);
    sa.sin_addr.s_addr = htonl(INADDR_ANY);
    if (bind(fd, (struct sockaddr *)&sa, sizeof(sa)) < 0 || listen(fd, backlog ? backlog : 4) < 0) {
        cq_err_t err = from_errno(errno);
        close(fd);
        return err;
    }
    return wrap(fd, SOCK_LISTENER, listener);
}

cq_err_t cq_net_tcp_accept(cq_net_sock_t listener, cq_net_sock_t *client, cq_net_addr_t *peer)
{
    struct sockaddr_in sa;
    socklen_t len = sizeof(sa);
    int fd = accept(listener->fd, (struct sockaddr *)&sa, &len);
    if (fd < 0) {
        return from_errno(errno);
    }
    int one = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
    if (peer != NULL) {
        from_sockaddr(&sa, peer);
    }
    return wrap(fd, SOCK_TCP, client);
}

cq_err_t cq_net_tcp_connect(cq_net_sock_t *sock, const cq_net_addr_t *to)
{
    if (to == NULL || to->family != 4) {
        return CQ_EINVAL;
    }
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        return from_errno(errno);
    }
    cq_err_t err = wrap(fd, SOCK_TCP, sock);
    if (err != CQ_OK) {
        return err;
    }
    struct sockaddr_in sa;
    to_sockaddr(to, &sa);
    if (connect(fd, (struct sockaddr *)&sa, sizeof(sa)) == 0) {
        return CQ_OK;
    }
    if (errno == EINPROGRESS) {
        (*sock)->connecting = true;
        return CQ_EAGAIN;
    }
    err = from_errno(errno);
    cq_net_close(*sock);
    *sock = NULL;
    return err;
}

cq_err_t cq_net_tcp_connected(cq_net_sock_t sock)
{
    if (!sock->connecting) {
        return CQ_OK;
    }
    struct pollfd p = { .fd = sock->fd, .events = POLLOUT };
    if (poll(&p, 1, 0) == 0) {
        return CQ_EAGAIN;
    }
    int error = 0;
    socklen_t len = sizeof(error);
    getsockopt(sock->fd, SOL_SOCKET, SO_ERROR, &error, &len);
    if (error != 0) {
        return from_errno(error);
    }
    sock->connecting = false;
    return CQ_OK;
}

cq_err_t cq_net_send(cq_net_sock_t sock, const void *data, size_t len, size_t *sent)
{
    *sent = 0;
    ssize_t n = send(sock->fd, data, len, MSG_NOSIGNAL);
    if (n < 0) {
        return from_errno(errno);
    }
    *sent = (size_t)n;
    return (size_t)n < len ? CQ_EAGAIN : CQ_OK;
}

cq_err_t cq_net_recv(cq_net_sock_t sock, void *buf, size_t cap, size_t *got)
{
    *got = 0;
    ssize_t n = recv(sock->fd, buf, cap, 0);
    if (n < 0) {
        return from_errno(errno);
    }
    if (n == 0 && cap > 0) {
        return CQ_ENOTCONN;
    }
    *got = (size_t)n;
    return CQ_OK;
}

/* ------------------------------------------------------------------- UDP */

cq_err_t cq_net_udp_open(cq_net_sock_t *sock, uint16_t local_port)
{
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) {
        return from_errno(errno);
    }
    struct sockaddr_in sa;
    memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET;
    sa.sin_port = htons(local_port);
    sa.sin_addr.s_addr = htonl(INADDR_ANY);
    if (bind(fd, (struct sockaddr *)&sa, sizeof(sa)) < 0) {
        cq_err_t err = from_errno(errno);
        close(fd);
        return err;
    }
    return wrap(fd, SOCK_UDP, sock);
}

cq_err_t cq_net_udp_sendto(cq_net_sock_t sock, const cq_net_addr_t *to, const void *data, size_t len)
{
    struct sockaddr_in sa;
    to_sockaddr(to, &sa);
    ssize_t n = sendto(sock->fd, data, len, MSG_NOSIGNAL, (struct sockaddr *)&sa, sizeof(sa));
    return n < 0 ? from_errno(errno) : CQ_OK;
}

cq_err_t cq_net_udp_recvfrom(cq_net_sock_t sock, cq_net_addr_t *from, void *buf, size_t cap, size_t *got)
{
    struct sockaddr_in sa;
    socklen_t len = sizeof(sa);
    *got = 0;
    ssize_t n = recvfrom(sock->fd, buf, cap, 0, (struct sockaddr *)&sa, &len);
    if (n < 0) {
        return from_errno(errno);
    }
    if (from != NULL) {
        from_sockaddr(&sa, from);
    }
    *got = (size_t)n;
    return CQ_OK;
}

/* ---------------------------------------------------------------- common */

void cq_net_close(cq_net_sock_t sock)
{
    if (sock != NULL) {
        close(sock->fd);
        free(sock);
    }
}

cq_err_t cq_net_wait(const cq_net_sock_t *socks, bool *ready, size_t count, uint32_t timeout_ms)
{
    struct pollfd fds[32];
    if (count > sizeof(fds) / sizeof(fds[0])) {
        return CQ_EINVAL;
    }
    for (size_t i = 0; i < count; i++) {
        fds[i].fd = socks[i] != NULL ? socks[i]->fd : -1;
        fds[i].events = socks[i] != NULL && socks[i]->connecting ? POLLOUT : POLLIN;
        fds[i].revents = 0;
        ready[i] = false;
    }
    int timeout = timeout_ms == 0xFFFFFFFFu ? -1 : (int)timeout_ms;
    int n = poll(fds, (nfds_t)count, timeout);
    if (n < 0) {
        return errno == EINTR ? CQ_ETIMEOUT : CQ_EIO;
    }
    if (n == 0) {
        return CQ_ETIMEOUT;
    }
    for (size_t i = 0; i < count; i++) {
        ready[i] = fds[i].revents != 0;
    }
    return CQ_OK;
}
