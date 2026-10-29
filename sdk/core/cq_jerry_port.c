// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * The JerryScript v3 port API on top of cq_port.h / cq_os.h, written once for
 * every target: the engine context and heap come from cq_port_heap_alloc
 * (PSRAM on the MCUs), time from cq_port_millis / cq_port_rtc_get.
 * Built with JERRY_EXTERNAL_CONTEXT=1.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cq_core_internal.h"
#include "cq_os.h"
#include "jerryscript-port.h"

/* JMEM_ALIGNMENT of jerry-core: the heap follows the context at this alignment. */
#define CQ_JERRY_ALIGN 8u
#define ALIGN_UP(n) (((n) + CQ_JERRY_ALIGN - 1u) & ~(size_t)(CQ_JERRY_ALIGN - 1u))

static void *s_block;
static size_t s_total;
static size_t s_heap;

size_t cq_jerry_heap_bytes(void)
{
    return s_heap;
}

size_t jerry_port_context_alloc(size_t context_size)
{
    size_t heap = (size_t)CQ_CORE_HEAP_KB * 1024u;
#if !defined(JERRY_CPOINTER_32_BIT) || !JERRY_CPOINTER_32_BIT
    if (heap > 512u * 1024u) {
        heap = 512u * 1024u;        /* 16-bit compressed pointers address 512 KB at most */
    }
#endif
    size_t total = ALIGN_UP(context_size) + heap;
    if (s_block == NULL) {
        s_block = cq_port_heap_alloc(total);
        if (s_block == NULL) {
            jerry_port_fatal(JERRY_FATAL_OUT_OF_MEMORY);
        }
        s_total = total;
        s_heap = heap;
    }
    return s_total;
}

struct jerry_context_t *jerry_port_context_get(void)
{
    return (struct jerry_context_t *)s_block;
}

void jerry_port_context_free(void)
{
    cq_port_heap_free(s_block);
    s_block = NULL;
    s_total = 0;
    s_heap = 0;
}

void jerry_port_init(void)
{
}

void jerry_port_fatal(jerry_fatal_code_t code)
{
    cq_core_log("fatal engine error %d", (int)code);
    abort();
}

void jerry_port_sleep(uint32_t sleep_time)
{
    cq_os_sleep_ms(sleep_time);
}

void jerry_port_log(const char *message_p)
{
    fputs(message_p, stderr);
}

void jerry_port_print_buffer(const jerry_char_t *buffer_p, jerry_size_t buffer_size)
{
    fwrite(buffer_p, 1, buffer_size, stdout);
}

jerry_char_t *jerry_port_line_read(jerry_size_t *out_size_p)
{
    (void)out_size_p;
    return NULL;
}

void jerry_port_line_free(jerry_char_t *buffer_p)
{
    free(buffer_p);
}

jerry_char_t *jerry_port_path_normalize(const jerry_char_t *path_p, jerry_size_t path_size)
{
    jerry_char_t *buffer_p = malloc(path_size + 1);
    if (buffer_p != NULL) {
        memcpy(buffer_p, path_p, path_size);
        buffer_p[path_size] = '\0';
    }
    return buffer_p;
}

void jerry_port_path_free(jerry_char_t *path_p)
{
    free(path_p);
}

jerry_size_t jerry_port_path_base(const jerry_char_t *path_p)
{
    const char *slash = strrchr((const char *)path_p, '/');
    return slash == NULL ? 0 : (jerry_size_t)(slash + 1 - (const char *)path_p);
}

/* Modules are not used: the core runs whole scripts from cq_port_script_load. */
jerry_char_t *jerry_port_source_read(const char *file_name_p, jerry_size_t *out_size_p)
{
    (void)file_name_p;
    (void)out_size_p;
    return NULL;
}

void jerry_port_source_free(jerry_char_t *buffer_p)
{
    free(buffer_p);
}

int32_t jerry_port_local_tza(double unix_ms)
{
    (void)unix_ms;
    return 0;
}

double jerry_port_current_time(void)
{
    int64_t utc = 0;
    if ((cq_port_caps() & CQ_CAP_RTC) && cq_port_rtc_get(&utc) == CQ_OK) {
        return (double)utc;
    }
    return (double)cq_port_millis();     /* calendar time unknown: time since start-up */
}
