// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_os.h: the few operating-system services the CQ core uses.
 *
 * The core never calls FreeRTOS, pthreads or any other OS directly; it calls
 * these functions. The SDK implements them once per OS:
 *   os/cq_os_freertos.c   ESP32-S3, STM32, RP2350 (the reference RTOS)
 *   os/cq_os_posix.c      PC and embedded Linux (pthreads)
 * so a port normally just links the right file. Another RTOS (e.g. Zephyr)
 * needs only a new cq_os_<rtos>.c.
 *
 * The clock is not here: it comes from the port (cq_port_millis), because a
 * hardware timer is usually more precise than the RTOS tick.
 *
 * Handles are opaque pointers. Timeouts are in milliseconds; CQ_OS_NO_WAIT
 * returns at once, CQ_OS_FOREVER waits without limit.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cq_err.h"

#ifdef __cplusplus
extern "C" {
#endif

#define CQ_OS_NO_WAIT   0u
#define CQ_OS_FOREVER   0xFFFFFFFFu
#define CQ_OS_ANY_CORE  (-1)

typedef struct cq_os_task  *cq_os_task_t;
typedef struct cq_os_queue *cq_os_queue_t;
typedef struct cq_os_mutex *cq_os_mutex_t;

/* Task priorities, mapped by each cq_os_<rtos>.c to the OS's own numbers.
 * The core uses: IO for the port's peripheral service tasks, NET for the
 * transport, PLC for the JerryScript task (scan cycle). */
typedef enum {
    CQ_OS_PRIO_IDLE = 0,
    CQ_OS_PRIO_LOW  = 1,
    CQ_OS_PRIO_PLC  = 2,
    CQ_OS_PRIO_NET  = 3,
    CQ_OS_PRIO_IO   = 4
} cq_os_prio_t;

typedef void (*cq_os_task_fn)(void *arg);

/* ---------------------------------------------------------------- tasks */

/* Start a task. stack_bytes is in bytes on every OS (FreeRTOS ports convert).
 * core: CQ_OS_ANY_CORE, or a core number on multi-core chips (ESP32-S3 runs
 * the PLC task on core 1, networking on core 0). */
cq_err_t cq_os_task_create(cq_os_task_t *task, const char *name, cq_os_task_fn fn, void *arg,
                           size_t stack_bytes, cq_os_prio_t prio, int core);

/* Delete a task; NULL deletes the calling task. */
void cq_os_task_delete(cq_os_task_t task);

void cq_os_sleep_ms(uint32_t ms);

/* Let lower-priority tasks run for a moment (on FreeRTOS one tick, so the idle
 * task and its watchdog run during long JavaScript work). */
void cq_os_yield(void);

/* --------------------------------------------------------------- queues */

/* A queue of `length` items of `item_size` bytes each (items are copied). */
cq_err_t cq_os_queue_create(cq_os_queue_t *queue, size_t item_size, size_t length);
void     cq_os_queue_delete(cq_os_queue_t queue);

/* CQ_EAGAIN if the queue stays full / empty for timeout_ms. */
cq_err_t cq_os_queue_send(cq_os_queue_t queue, const void *item, uint32_t timeout_ms);
cq_err_t cq_os_queue_receive(cq_os_queue_t queue, void *item, uint32_t timeout_ms);

/* Safe to call from an interrupt handler: never waits. */
cq_err_t cq_os_queue_send_from_isr(cq_os_queue_t queue, const void *item);

/* -------------------------------------------------------------- mutexes */

cq_err_t cq_os_mutex_create(cq_os_mutex_t *mutex);
void     cq_os_mutex_delete(cq_os_mutex_t mutex);
cq_err_t cq_os_mutex_lock(cq_os_mutex_t mutex, uint32_t timeout_ms);
void     cq_os_mutex_unlock(cq_os_mutex_t mutex);

#ifdef __cplusplus
}
#endif
