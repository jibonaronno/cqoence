// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The CQ core: start-up and the PLC task, the same on every target.
 *
 * cq_core_start (the port's main)          the PLC task
 *   check the board table against the port   start JerryScript, build `cq`
 *   cq_port_init, outputs safe               run st-runtime.js, cq-sdk.js, host.js
 *   inbox queue, PLC task                    start the transport and the watchdog
 *                                            loop: IDE messages -> host.handle(text)
 *                                                  host.tick() drives the scan cycle
 *
 * host.tick() returns what to do next (sdk/js/host.js): 0 idle (wait for a
 * message), 1 running between scan cycles (wait about 1 ms), 2 a cycle is in
 * progress (call again at once). The watchdog is fed on every turn of the loop,
 * so a scan that hangs inside JavaScript resets the device.
 */

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "cq_os.h"
#include "jerryscript.h"

#define INBOX_LENGTH 32
#define IDLE_WAIT_MS 100           /* idle: wake this often to feed the watchdog */
#define BUSY_YIELD_MS 20           /* long JavaScript work still yields this often */
#define HALT_CHECK_INTERVAL 1000   /* backward jumps between halt-handler calls */

typedef struct {
    size_t len;
    char data[];
} message_t;

static const cq_board_t *s_board;
static cq_port_info_t s_info;
static cq_os_queue_t s_inbox;
static jerry_value_t s_handle;
static jerry_value_t s_tick;
static uint64_t s_last_yield;

static volatile bool s_log_quiet;

void cq_core_log_quiet(bool quiet)
{
    s_log_quiet = quiet;
}

void cq_core_log(const char *fmt, ...)
{
    if (s_log_quiet) {
        return;
    }
    va_list ap;
    va_start(ap, fmt);
    fputs("cq: ", stderr);
    vfprintf(stderr, fmt, ap);
    fputc('\n', stderr);
    va_end(ap);
}

static void yield_if_due(void)
{
    uint64_t now = cq_port_millis();
    if (now - s_last_yield >= BUSY_YIELD_MS) {
        cq_port_wdt_feed();
        cq_os_yield();
        s_last_yield = now;
    }
}

static jerry_value_t halt_check(void *user)
{
    (void)user;
    yield_if_due();
    return jerry_undefined();
}

static void log_exception(const char *where, jerry_value_t exception)
{
    jerry_value_t error = jerry_exception_value(exception, false);
    jerry_value_t text = jerry_value_to_string(error);
    char message[200] = "(no message)";
    if (jerry_value_is_string(text)) {
        jerry_size_t n = jerry_string_to_buffer(text, JERRY_ENCODING_UTF8, (jerry_char_t *)message, sizeof(message) - 1);
        message[n] = '\0';
    }
    cq_core_log("%s: %s", where, message);
    jerry_value_free(text);
    jerry_value_free(error);
}

static void send_device_error(const char *message)
{
    char text[200];
    int n = snprintf(text, sizeof(text), "{\"evt\":\"error\",\"cmd\":\"device\",\"msg\":\"%s\"}", message);
    if (n > 0) {
        cq_port_transport_send(text, (size_t)n);
    }
}

static bool run_script(const char *name)
{
    const char *text = NULL;
    size_t len = 0;
    cq_err_t err = cq_port_script_load(name, &text, &len);
    if (err != CQ_OK) {
        cq_core_log("cannot load %s: %s", name, cq_err_name(err));
        return false;
    }
    jerry_parse_options_t options = { .options = JERRY_PARSE_HAS_SOURCE_NAME, .source_name = jerry_string_sz(name) };
    uint64_t start = cq_port_millis();
    jerry_value_t result = jerry_parse((const jerry_char_t *)text, len, &options);
    jerry_value_free(options.source_name);
    if (!jerry_value_is_exception(result)) {
        jerry_value_t script = result;
        result = jerry_run(script);
        jerry_value_free(script);
    }
    cq_port_script_free(text);
    bool ok = !jerry_value_is_exception(result);
    if (ok) {
        cq_core_log("%s (%u bytes) ran in %u ms", name, (unsigned)len, (unsigned)(cq_port_millis() - start));
    } else {
        log_exception(name, result);
    }
    jerry_value_free(result);
    return ok;
}

static jerry_value_t host_function(const char *name)
{
    jerry_value_t global = jerry_current_realm();
    jerry_value_t host = jerry_object_get_sz(global, "host");
    jerry_value_t fn = jerry_object_get_sz(host, name);
    jerry_value_free(host);
    jerry_value_free(global);
    if (!jerry_value_is_function(fn)) {
        cq_core_log("host.%s is not a function", name);
        jerry_value_free(fn);
        return jerry_undefined();
    }
    return fn;
}

static bool engine_start(void)
{
    jerry_init(JERRY_INIT_EMPTY);
    jerry_halt_handler(HALT_CHECK_INTERVAL, halt_check, NULL);
    s_last_yield = cq_port_millis();
    cq_bindings_register(s_board, &s_info);
    if (!run_script("st-runtime.js") || !run_script("cq-sdk.js") || !run_script("host.js")) {
        return false;
    }
    s_handle = host_function("handle");
    s_tick = host_function("tick");
    if (!jerry_value_is_function(s_handle) || !jerry_value_is_function(s_tick)) {
        return false;
    }
    jerry_heap_gc(JERRY_GC_PRESSURE_HIGH);
    jerry_heap_stats_t stats = { 0 };
    if (jerry_heap_stats(&stats)) {
        cq_core_log("JS heap after start: %u of %u bytes used", (unsigned)stats.allocated_bytes, (unsigned)stats.size);
    }
    return true;
}

static void deliver(const message_t *m)
{
    if (!jerry_validate_string((const jerry_char_t *)m->data, (jerry_size_t)m->len, JERRY_ENCODING_UTF8)) {
        send_device_error("Message is not valid UTF-8");
        return;
    }
    jerry_value_t text = jerry_string((const jerry_char_t *)m->data, (jerry_size_t)m->len, JERRY_ENCODING_UTF8);
    jerry_value_t this_value = jerry_undefined();
    jerry_value_t result = jerry_call(s_handle, this_value, &text, 1);
    if (jerry_value_is_exception(result)) {
        log_exception("host.handle", result);
    }
    jerry_value_free(result);
    jerry_value_free(this_value);
    jerry_value_free(text);
}

static int tick(void)
{
    jerry_value_t this_value = jerry_undefined();
    jerry_value_t result = jerry_call(s_tick, this_value, NULL, 0);
    int mode = 0;
    if (jerry_value_is_exception(result)) {
        log_exception("host.tick", result);
    } else if (jerry_value_is_number(result)) {
        mode = (int)jerry_value_as_number(result);
    }
    jerry_value_free(result);
    jerry_value_free(this_value);
    return mode;
}

static void plc_task(void *arg)
{
    (void)arg;
    bool ready = engine_start();
    cq_err_t err = cq_port_transport_start();
    if (err != CQ_OK) {
        cq_core_log("transport did not start: %s", cq_err_name(err));
    }
    if (ready) {
        cq_core_log("PLC ready: %s (%s) on %s, last reset: %s", s_board->model, s_board->name, s_info.chip,
                    s_info.reset_reason != NULL ? s_info.reset_reason : "?");
    } else {
        cq_core_log("PLC runtime not available; IDE commands are answered with an error");
    }
    cq_port_wdt_start(CQ_CORE_WDT_MS);

    int mode = 0;
    for (;;) {
        uint32_t wait = mode == 2 ? CQ_OS_NO_WAIT : mode == 1 ? 1u : IDLE_WAIT_MS;
        message_t *m;
        while (cq_os_queue_receive(s_inbox, &m, wait) == CQ_OK) {
            if (ready) {
                deliver(m);
            } else {
                send_device_error("PLC runtime not available, see the device log");
            }
            free(m);
            wait = CQ_OS_NO_WAIT;
        }
        cq_port_wdt_feed();
        if (!ready) {
            mode = 0;
            continue;
        }
        mode = tick();
        if (mode == 2) {
            yield_if_due();
        } else {
            s_last_yield = cq_port_millis();
        }
    }
}

cq_err_t cq_core_start(const cq_board_t *board)
{
    if (board == NULL || board->name == NULL || board->port == NULL) {
        return CQ_EINVAL;
    }
    if (board->abi != CQ_PORT_ABI) {
        cq_core_log("board table %s is for ABI %u, this core is ABI %u: regenerate it", board->name,
                    (unsigned)board->abi, (unsigned)CQ_PORT_ABI);
        return CQ_EINVAL;
    }
    memset(&s_info, 0, sizeof(s_info));
    cq_err_t err = cq_port_info(&s_info);
    if (err != CQ_OK) {
        return err;
    }
    if (!s_info.emulator && (s_info.port == NULL || strcmp(s_info.port, board->port) != 0)) {
        cq_core_log("board %s is for port %s, this firmware is port %s", board->name, board->port,
                    s_info.port != NULL ? s_info.port : "?");
        return CQ_EINVAL;
    }
    s_board = board;
    err = cq_port_init(board);
    if (err != CQ_OK) {
        cq_core_log("cq_port_init: %s", cq_err_name(err));
        return err;
    }
    cq_io_init(board, s_info.emulator != 0);
    cq_io_safe();
    err = cq_os_queue_create(&s_inbox, sizeof(message_t *), INBOX_LENGTH);
    if (err != CQ_OK) {
        return err;
    }
    cq_os_task_t task;
    return cq_os_task_create(&task, "cq_plc", plc_task, NULL, CQ_CORE_PLC_STACK, CQ_OS_PRIO_PLC, 1);
}

void cq_core_receive(const char *text, size_t len)
{
    if (s_inbox == NULL) {
        return;
    }
    message_t *m = malloc(sizeof(message_t) + len + 1);
    if (m == NULL) {
        return;
    }
    m->len = len;
    memcpy(m->data, text, len);
    m->data[len] = '\0';
    if (cq_os_queue_send(s_inbox, &m, CQ_OS_NO_WAIT) != CQ_OK) {
        free(m);
        cq_core_log("inbox full: an IDE message was dropped");
    }
}

void cq_core_power_fail(void)
{
    /* RETAIN / PERSISTENT saving to NVRAM is not written yet (a later step);
     * the outputs at least go safe at once. */
    cq_core_log("power fail");
    cq_io_safe();
    cq_periph_close_all();
}
