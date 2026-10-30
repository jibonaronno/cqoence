// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The copy of the network settings in NVRAM (19.PLC SDK Plan.md, section 9,
 * answer 4). The device configuration file (device-config.json) is the
 * master; sdk/js/platform.js writes this copy whenever the settings are saved
 * and when the file at start-up differs from it. A port reads it at power-up,
 * before the engine runs, to bring its interfaces up (cq_core_netcfg_get), so
 * the device stays reachable at its last address even if the file is lost.
 *
 * It is the last CQ_NETCFG_BYTES of NVRAM: the text of netRecord() in
 * sdk/js/config.js, NUL-terminated:
 *
 *   CQNET1
 *   name|enabled|mode|ip|prefix|gateway|dns1|dns2|role|ssid|password
 *
 * with % | and newlines percent-encoded.
 *
 *   cq.netcfg.load()        the text, or "" when none is stored
 *   cq.netcfg.save(text)    error code (CQ_ERANGE when it is too long)
 */

#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "jerryscript.h"

#define HEADER "CQNET1\n"

static uint32_t region(void)
{
    uint32_t size = (cq_port_caps() & CQ_CAP_NVRAM) ? cq_port_nvram_size() : 0;
    return size >= CQ_NETCFG_BYTES * 2 ? size - CQ_NETCFG_BYTES : UINT32_MAX;
}

/* The stored text in buf (cap >= CQ_NETCFG_BYTES), or CQ_ENOENT. */
static cq_err_t load(char *buf)
{
    uint32_t at = region();
    if (at == UINT32_MAX) {
        return CQ_ENOTSUP;
    }
    cq_err_t err = cq_port_nvram_read(at, buf, CQ_NETCFG_BYTES);
    if (err != CQ_OK) {
        return err;
    }
    buf[CQ_NETCFG_BYTES - 1] = '\0';
    return strncmp(buf, HEADER, strlen(HEADER)) == 0 ? CQ_OK : CQ_ENOENT;
}

static void decode(char *s)
{
    char *out = s;
    for (char *in = s; *in != '\0'; in++) {
        if (in[0] == '%' && in[1] != '\0' && in[2] != '\0') {
            char hex[3] = { in[1], in[2], '\0' };
            *out++ = (char)strtol(hex, NULL, 16);
            in += 2;
        } else {
            *out++ = *in;
        }
    }
    *out = '\0';
}

static void copy_field(char *dst, size_t cap, const char *src)
{
    size_t n = strlen(src);
    if (n >= cap) {
        n = cap - 1;
    }
    memcpy(dst, src, n);
    dst[n] = '\0';
}

cq_err_t cq_core_netcfg_get(const char *name, cq_netcfg_t *out)
{
    char *buf = malloc(CQ_NETCFG_BYTES);
    if (buf == NULL) {
        return CQ_ENOMEM;
    }
    cq_err_t err = load(buf);
    if (err != CQ_OK) {
        free(buf);
        return err;
    }
    err = CQ_ENOENT;
    char *save_line = NULL;
    for (char *line = strtok_r(buf + strlen(HEADER), "\n", &save_line); line != NULL;
         line = strtok_r(NULL, "\n", &save_line)) {
        char *fields[11] = { 0 };
        int n = 0;
        char *p = line;
        while (n < 11) {
            fields[n++] = p;
            char *bar = strchr(p, '|');
            if (bar == NULL) {
                break;
            }
            *bar = '\0';
            p = bar + 1;
        }
        for (int i = 0; i < n; i++) {
            decode(fields[i]);
        }
        if (n < 3 || strcmp(fields[0], name) != 0) {
            continue;
        }
        memset(out, 0, sizeof(*out));
        out->enabled = strcmp(fields[1], "0") != 0;
        out->dhcp = strcmp(fields[2], "dhcp") == 0;
        const char *empty = "";
        copy_field(out->ip, sizeof(out->ip), n > 3 ? fields[3] : empty);
        out->prefix = (uint8_t)(n > 4 ? atoi(fields[4]) : 0);
        copy_field(out->gateway, sizeof(out->gateway), n > 5 ? fields[5] : empty);
        copy_field(out->dns[0], sizeof(out->dns[0]), n > 6 ? fields[6] : empty);
        copy_field(out->dns[1], sizeof(out->dns[1]), n > 7 ? fields[7] : empty);
        copy_field(out->role, sizeof(out->role), n > 8 ? fields[8] : empty);
        copy_field(out->ssid, sizeof(out->ssid), n > 9 ? fields[9] : empty);
        copy_field(out->password, sizeof(out->password), n > 10 ? fields[10] : empty);
        err = CQ_OK;
        break;
    }
    free(buf);
    return err;
}

/* ------------------------------------------------------------- bindings */

static jerry_value_t load_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    char *buf = malloc(CQ_NETCFG_BYTES);
    if (buf == NULL) {
        return jerry_string_sz("");
    }
    jerry_value_t text = load(buf) == CQ_OK && jerry_validate_string((const jerry_char_t *)buf, (jerry_size_t)strlen(buf), JERRY_ENCODING_UTF8)
        ? jerry_string((const jerry_char_t *)buf, (jerry_size_t)strlen(buf), JERRY_ENCODING_UTF8)
        : jerry_string_sz("");
    free(buf);
    return text;
}

static jerry_value_t save_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    uint32_t at = region();
    if (at == UINT32_MAX) {
        return jerry_number(CQ_ENOTSUP);
    }
    if (argc < 1 || !jerry_value_is_string(args[0])) {
        return jerry_number(CQ_EINVAL);
    }
    jerry_size_t size = jerry_string_size(args[0], JERRY_ENCODING_CESU8);
    if (size >= CQ_NETCFG_BYTES) {
        return jerry_number(CQ_ERANGE);
    }
    char *buf = calloc(1, CQ_NETCFG_BYTES);
    if (buf == NULL) {
        return jerry_number(CQ_ENOMEM);
    }
    /* Copied as CESU-8 and converted (JerryScript 3.0.0's UTF-8 copy is cut
     * above 255 bytes of non-ASCII text, see cq_bindings.c). */
    jerry_size_t n = jerry_string_to_buffer(args[0], JERRY_ENCODING_CESU8, (jerry_char_t *)buf, CQ_NETCFG_BYTES - 1);
    buf[cq_cesu8_to_utf8((unsigned char *)buf, n)] = '\0';
    cq_err_t err = cq_port_nvram_write(at, buf, CQ_NETCFG_BYTES);
    free(buf);
    return jerry_number(err);
}

static jerry_value_t restart_fn(const jerry_call_info_t *call, const jerry_value_t args[], const jerry_length_t argc)
{
    (void)call;
    (void)args;
    (void)argc;
    cq_core_log("restart requested by the IDE");
    cq_io_safe();
    cq_periph_close_all();
    return jerry_number(cq_port_restart());          /* returns only on failure */
}

static void set_fn(jerry_value_t object, const char *name, jerry_external_handler_t handler)
{
    jerry_value_t fn = jerry_function_external(handler);
    jerry_value_free(jerry_object_set_sz(object, name, fn));
    jerry_value_free(fn);
}

void cq_netcfg_register(void *cq_object)
{
    jerry_value_t cq = *(jerry_value_t *)cq_object;
    if (region() != UINT32_MAX) {
        jerry_value_t netcfg = jerry_object();
        set_fn(netcfg, "load", load_fn);
        set_fn(netcfg, "save", save_fn);
        jerry_value_free(jerry_object_set_sz(cq, "netcfg", netcfg));
        jerry_value_free(netcfg);
    }
    if (cq_port_caps() & CQ_CAP_RESTART) {
        set_fn(cq, "restart", restart_fn);
    }
}
