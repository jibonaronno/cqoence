// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * HTTP + WebSocket server of the PC port (see ws_server.h).
 *
 *   GET /             302 to /ide/
 *   GET /ide/<path>   a file of web_root (index.html for a folder)
 *   GET /ws           WebSocket (RFC 6455): text messages to on_message,
 *                     ws_server_broadcast() to every client
 *
 * Only what the IDE needs: no TLS, no extensions, no keep-alive for files.
 */

#define _POSIX_C_SOURCE 200809L

#include "ws_server.h"

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "cq_net.h"
#include "cq_os.h"

#define MAX_CONNS 16
#define MAX_HTTP 16384
#define MAX_MESSAGE (4u * 1024u * 1024u)
#define SEND_TIMEOUT_MS 3000

typedef struct {
    cq_net_sock_t sock;
    bool ws;
    bool dead;                    /* a send failed: the server thread drops it */
    unsigned char *in;            /* bytes received, not yet used */
    size_t in_len;
    size_t in_cap;
    char *msg;                    /* a fragmented WebSocket message being assembled */
    size_t msg_len;
} conn_t;

static conn_t s_conns[MAX_CONNS];
static cq_net_sock_t s_listener;
static cq_os_mutex_t s_lock;      /* the connection table and every send */
static char s_root[1024];
static ws_message_fn s_on_message;

/* -------------------------------------------------------------- SHA-1, base64 */

static uint32_t rol(uint32_t v, int n)
{
    return (v << n) | (v >> (32 - n));
}

static void sha1(const unsigned char *data, size_t len, unsigned char out[20])
{
    uint32_t h[5] = { 0x67452301u, 0xEFCDAB89u, 0x98BADCFEu, 0x10325476u, 0xC3D2E1F0u };
    size_t total = ((len + 8) / 64 + 1) * 64;
    unsigned char *m = calloc(1, total);
    if (m == NULL) {
        memset(out, 0, 20);
        return;
    }
    memcpy(m, data, len);
    m[len] = 0x80;
    uint64_t bits = (uint64_t)len * 8u;
    for (int i = 0; i < 8; i++) {
        m[total - 1 - i] = (unsigned char)(bits >> (8 * i));
    }
    for (size_t off = 0; off < total; off += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; i++) {
            const unsigned char *p = m + off + 4 * i;
            w[i] = ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3];
        }
        for (int i = 16; i < 80; i++) {
            w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
        for (int i = 0; i < 80; i++) {
            uint32_t f, k;
            if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999u; }
            else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1u; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDCu; }
            else { f = b ^ c ^ d; k = 0xCA62C1D6u; }
            uint32_t t = rol(a, 5) + f + e + k + w[i];
            e = d; d = c; c = rol(b, 30); b = a; a = t;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
    }
    free(m);
    for (int i = 0; i < 5; i++) {
        out[4 * i] = (unsigned char)(h[i] >> 24);
        out[4 * i + 1] = (unsigned char)(h[i] >> 16);
        out[4 * i + 2] = (unsigned char)(h[i] >> 8);
        out[4 * i + 3] = (unsigned char)h[i];
    }
}

static void base64(const unsigned char *in, size_t len, char *out)
{
    static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t o = 0;
    for (size_t i = 0; i < len; i += 3) {
        uint32_t v = (uint32_t)in[i] << 16;
        if (i + 1 < len) v |= (uint32_t)in[i + 1] << 8;
        if (i + 2 < len) v |= in[i + 2];
        out[o++] = T[(v >> 18) & 63];
        out[o++] = T[(v >> 12) & 63];
        out[o++] = i + 1 < len ? T[(v >> 6) & 63] : '=';
        out[o++] = i + 2 < len ? T[v & 63] : '=';
    }
    out[o] = '\0';
}

/* ------------------------------------------------------------------ sending */

/* The whole buffer, or false after SEND_TIMEOUT_MS. Lock held. */
static bool send_all(cq_net_sock_t sock, const void *data, size_t len)
{
    const unsigned char *p = data;
    unsigned waited = 0;
    while (len > 0) {
        size_t sent = 0;
        cq_err_t err = cq_net_send(sock, p, len, &sent);
        p += sent;
        len -= sent;
        if (err == CQ_OK || (err == CQ_EAGAIN && sent > 0)) {
            continue;
        }
        if (err != CQ_EAGAIN || waited++ >= SEND_TIMEOUT_MS) {
            return false;
        }
        cq_os_sleep_ms(1);
    }
    return true;
}

static bool send_frame(cq_net_sock_t sock, int opcode, const char *data, size_t len)
{
    unsigned char head[10];
    size_t n = 0;
    head[n++] = (unsigned char)(0x80 | opcode);
    if (len < 126) {
        head[n++] = (unsigned char)len;
    } else if (len < 65536) {
        head[n++] = 126;
        head[n++] = (unsigned char)(len >> 8);
        head[n++] = (unsigned char)len;
    } else {
        head[n++] = 127;
        for (int i = 7; i >= 0; i--) {
            head[n++] = (unsigned char)((uint64_t)len >> (8 * i));
        }
    }
    return send_all(sock, head, n) && send_all(sock, data, len);
}

static void drop(conn_t *c)
{
    cq_net_close(c->sock);
    free(c->in);
    free(c->msg);
    memset(c, 0, sizeof(*c));
}

cq_err_t ws_server_broadcast(const char *text, size_t len)
{
    if (s_lock == NULL) {
        return CQ_ENOTCONN;
    }
    cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
    for (int i = 0; i < MAX_CONNS; i++) {
        /* Only the server thread frees a connection (it may be reading it now). */
        if (s_conns[i].sock != NULL && s_conns[i].ws && !s_conns[i].dead && !send_frame(s_conns[i].sock, 1, text, len)) {
            s_conns[i].dead = true;
        }
    }
    cq_os_mutex_unlock(s_lock);
    return CQ_OK;
}

/* --------------------------------------------------------------------- HTTP */

static const char *mime(const char *path)
{
    const char *dot = strrchr(path, '.');
    if (dot == NULL) return "application/octet-stream";
    if (strcmp(dot, ".html") == 0) return "text/html; charset=utf-8";
    if (strcmp(dot, ".js") == 0) return "text/javascript; charset=utf-8";
    if (strcmp(dot, ".css") == 0) return "text/css; charset=utf-8";
    if (strcmp(dot, ".json") == 0) return "application/json";
    if (strcmp(dot, ".svg") == 0) return "image/svg+xml";
    if (strcmp(dot, ".png") == 0) return "image/png";
    if (strcmp(dot, ".md") == 0) return "text/markdown; charset=utf-8";
    return "application/octet-stream";
}

static void respond(conn_t *c, const char *status, const char *type, const char *extra, const void *body, size_t len)
{
    char head[512];
    int n = snprintf(head, sizeof(head),
                     "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\n%sConnection: close\r\n\r\n",
                     status, type, len, extra != NULL ? extra : "");
    cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
    if (send_all(c->sock, head, (size_t)n)) {
        send_all(c->sock, body, len);
    }
    drop(c);
    cq_os_mutex_unlock(s_lock);
}

static void serve_file(conn_t *c, const char *url)
{
    char path[2048];
    const char *rel = url + strlen("/ide/");
    if (strstr(rel, "..") != NULL) {
        respond(c, "403 Forbidden", "text/plain", NULL, "forbidden\n", 10);
        return;
    }
    size_t q = strcspn(rel, "?#");
    snprintf(path, sizeof(path), "%s/%.*s%s", s_root, (int)q, rel, (q == 0 || rel[q - 1] == '/') ? "index.html" : "");
    FILE *f = fopen(path, "rb");
    if (f == NULL) {
        respond(c, "404 Not Found", "text/plain", NULL, "not found\n", 10);
        return;
    }
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *body = size > 0 ? malloc((size_t)size) : NULL;
    size_t got = body != NULL ? fread(body, 1, (size_t)size, f) : 0;
    fclose(f);
    respond(c, "200 OK", mime(path), NULL, body != NULL ? body : "", got);
    free(body);
}

/* A header's value (case-insensitive name), copied to out; false if absent. */
static bool header(const char *req, const char *name, char *out, size_t cap)
{
    size_t n = strlen(name);
    for (const char *line = strstr(req, "\r\n"); line != NULL; line = strstr(line + 2, "\r\n")) {
        const char *h = line + 2;
        if (strncasecmp(h, name, n) == 0 && h[n] == ':') {
            h += n + 1;
            while (*h == ' ') h++;
            size_t len = strcspn(h, "\r\n");
            if (len >= cap) len = cap - 1;
            memcpy(out, h, len);
            out[len] = '\0';
            return true;
        }
    }
    return false;
}

static void handle_http(conn_t *c)
{
    c->in[c->in_len] = '\0';
    char *end = strstr((char *)c->in, "\r\n\r\n");
    if (end == NULL) {
        if (c->in_len >= MAX_HTTP) {
            respond(c, "431 Request Header Fields Too Large", "text/plain", NULL, "too large\n", 10);
        }
        return;
    }
    char method[8] = "";
    char url[1024] = "";
    if (sscanf((char *)c->in, "%7s %1023s", method, url) != 2 || strcmp(method, "GET") != 0) {
        respond(c, "405 Method Not Allowed", "text/plain", NULL, "GET only\n", 9);
        return;
    }
    char key[128];
    if (strcmp(url, "/ws") == 0 && header((char *)c->in, "Sec-WebSocket-Key", key, sizeof(key))) {
        char joined[192];
        unsigned char digest[20];
        char accept[32];
        snprintf(joined, sizeof(joined), "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key);
        sha1((unsigned char *)joined, strlen(joined), digest);
        base64(digest, 20, accept);
        char reply[256];
        int n = snprintf(reply, sizeof(reply),
                         "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                         "Sec-WebSocket-Accept: %s\r\n\r\n", accept);
        size_t used = (size_t)(end + 4 - (char *)c->in);
        cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
        bool ok = send_all(c->sock, reply, (size_t)n);
        if (ok) {
            c->ws = true;
            memmove(c->in, c->in + used, c->in_len - used);
            c->in_len -= used;
        } else {
            drop(c);
        }
        cq_os_mutex_unlock(s_lock);
        return;
    }
    if (strcmp(url, "/") == 0 || strcmp(url, "/ide") == 0) {
        respond(c, "302 Found", "text/plain", "Location: /ide/\r\n", "", 0);
    } else if (strncmp(url, "/ide/", 5) == 0) {
        serve_file(c, url);
    } else {
        respond(c, "404 Not Found", "text/plain", NULL, "not found\n", 10);
    }
}

/* ------------------------------------------------------------- WebSocket */

/* Uses complete frames from c->in; false if the connection was dropped. */
static bool handle_frames(conn_t *c)
{
    for (;;) {
        unsigned char *p = c->in;
        if (c->in_len < 2) return true;
        bool fin = (p[0] & 0x80) != 0;
        int opcode = p[0] & 0x0F;
        bool masked = (p[1] & 0x80) != 0;
        uint64_t len = p[1] & 0x7F;
        size_t at = 2;
        if (len == 126) {
            if (c->in_len < 4) return true;
            len = ((uint64_t)p[2] << 8) | p[3];
            at = 4;
        } else if (len == 127) {
            if (c->in_len < 10) return true;
            len = 0;
            for (int i = 0; i < 8; i++) len = (len << 8) | p[2 + i];
            at = 10;
        }
        if (!masked || len > MAX_MESSAGE) {      /* clients must mask (RFC 6455 5.1) */
            cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
            drop(c);
            cq_os_mutex_unlock(s_lock);
            return false;
        }
        if (c->in_len < at + 4 + len) return true;
        unsigned char *mask = p + at;
        unsigned char *data = p + at + 4;
        for (uint64_t i = 0; i < len; i++) data[i] ^= mask[i & 3];

        if (opcode == 8) {                        /* close */
            cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
            send_frame(c->sock, 8, (const char *)data, len >= 2 ? 2 : 0);
            drop(c);
            cq_os_mutex_unlock(s_lock);
            return false;
        }
        if (opcode == 9) {                        /* ping -> pong */
            cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
            send_frame(c->sock, 10, (const char *)data, (size_t)len);
            cq_os_mutex_unlock(s_lock);
        } else if (opcode == 1 || opcode == 0) {  /* text, continuation */
            if (c->msg_len + len > MAX_MESSAGE) {
                cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
                drop(c);
                cq_os_mutex_unlock(s_lock);
                return false;
            }
            char *grown = realloc(c->msg, c->msg_len + len + 1);
            if (grown != NULL) {
                c->msg = grown;
                memcpy(c->msg + c->msg_len, data, (size_t)len);
                c->msg_len += (size_t)len;
                if (fin) {
                    c->msg[c->msg_len] = '\0';
                    s_on_message(c->msg, c->msg_len);
                    c->msg_len = 0;
                }
            }
        }
        size_t used = at + 4 + (size_t)len;
        memmove(c->in, c->in + used, c->in_len - used);
        c->in_len -= used;
    }
}

static void read_from(conn_t *c)
{
    if (c->in_cap - c->in_len < 4096) {
        size_t cap = c->in_cap ? c->in_cap * 2 : 8192;
        unsigned char *grown = realloc(c->in, cap + 1);
        if (grown == NULL) return;
        c->in = grown;
        c->in_cap = cap;
    }
    size_t got = 0;
    cq_err_t err = cq_net_recv(c->sock, c->in + c->in_len, c->in_cap - c->in_len, &got);
    if (err != CQ_OK && err != CQ_EAGAIN) {
        cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
        drop(c);
        cq_os_mutex_unlock(s_lock);
        return;
    }
    c->in_len += got;
    if (c->ws) {
        handle_frames(c);
    } else {
        handle_http(c);
    }
}

static void server_task(void *arg)
{
    (void)arg;
    for (;;) {
        cq_net_sock_t socks[MAX_CONNS + 1];
        bool ready[MAX_CONNS + 1];
        cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
        for (int i = 0; i < MAX_CONNS; i++) {
            if (s_conns[i].sock != NULL && s_conns[i].dead) drop(&s_conns[i]);
        }
        cq_os_mutex_unlock(s_lock);
        socks[0] = s_listener;
        for (int i = 0; i < MAX_CONNS; i++) socks[i + 1] = s_conns[i].sock;
        if (cq_net_wait(socks, ready, MAX_CONNS + 1, 1000) != CQ_OK) {
            continue;
        }
        if (ready[0]) {
            cq_net_sock_t client;
            while (cq_net_tcp_accept(s_listener, &client, NULL) == CQ_OK) {
                cq_os_mutex_lock(s_lock, CQ_OS_FOREVER);
                int i = 0;
                while (i < MAX_CONNS && s_conns[i].sock != NULL) i++;
                if (i < MAX_CONNS) {
                    s_conns[i].sock = client;
                } else {
                    cq_net_close(client);
                }
                cq_os_mutex_unlock(s_lock);
            }
        }
        for (int i = 0; i < MAX_CONNS; i++) {
            if (ready[i + 1] && s_conns[i].sock != NULL && s_conns[i].sock == socks[i + 1]) {
                read_from(&s_conns[i]);
            }
        }
    }
}

cq_err_t ws_server_start(uint16_t port, const char *web_root, ws_message_fn on_message)
{
    snprintf(s_root, sizeof(s_root), "%s", web_root);
    s_on_message = on_message;
    cq_err_t err = cq_os_mutex_create(&s_lock);
    if (err == CQ_OK) {
        err = cq_net_tcp_listen(&s_listener, port, 8);
    }
    if (err == CQ_OK) {
        cq_os_task_t task;
        err = cq_os_task_create(&task, "ws_server", server_task, NULL, 64 * 1024, CQ_OS_PRIO_NET, 0);
    }
    return err;
}
