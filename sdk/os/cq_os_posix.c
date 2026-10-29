// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_os.h on POSIX threads: the PC port and embedded Linux.
 *
 * Priorities and core numbers are accepted and ignored (Linux schedules the
 * threads itself). Queues are a fixed ring of copied items guarded by a mutex
 * and two condition variables; timeouts use CLOCK_MONOTONIC.
 */

#define _POSIX_C_SOURCE 200809L

#include "cq_os.h"

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

struct cq_os_task {
    pthread_t thread;
    cq_os_task_fn fn;
    void *arg;
};

struct cq_os_queue {
    pthread_mutex_t lock;
    pthread_cond_t not_empty;
    pthread_cond_t not_full;
    size_t item_size;
    size_t length;
    size_t head;
    size_t count;
    unsigned char *items;
};

struct cq_os_mutex {
    pthread_mutex_t lock;
};

/* Absolute CLOCK_MONOTONIC deadline timeout_ms from now. */
static struct timespec deadline(uint32_t timeout_ms)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    ts.tv_sec += (time_t)(timeout_ms / 1000u);
    ts.tv_nsec += (long)(timeout_ms % 1000u) * 1000000L;
    if (ts.tv_nsec >= 1000000000L) {
        ts.tv_sec += 1;
        ts.tv_nsec -= 1000000000L;
    }
    return ts;
}

static int cond_init(pthread_cond_t *cond)
{
    pthread_condattr_t attr;
    if (pthread_condattr_init(&attr) != 0) {
        return -1;
    }
    pthread_condattr_setclock(&attr, CLOCK_MONOTONIC);
    int rc = pthread_cond_init(cond, &attr);
    pthread_condattr_destroy(&attr);
    return rc;
}

/* Wait on cond until pred() is true or the timeout passes. Lock held. */
static cq_err_t wait_until(pthread_cond_t *cond, pthread_mutex_t *lock, uint32_t timeout_ms,
                           bool (*pred)(const struct cq_os_queue *), const struct cq_os_queue *q)
{
    if (pred(q)) {
        return CQ_OK;
    }
    if (timeout_ms == CQ_OS_NO_WAIT) {
        return CQ_EAGAIN;
    }
    struct timespec until = deadline(timeout_ms);
    while (!pred(q)) {
        int rc = timeout_ms == CQ_OS_FOREVER ? pthread_cond_wait(cond, lock)
                                             : pthread_cond_timedwait(cond, lock, &until);
        if (rc == ETIMEDOUT) {
            return pred(q) ? CQ_OK : CQ_EAGAIN;
        }
    }
    return CQ_OK;
}

static bool has_room(const struct cq_os_queue *q)
{
    return q->count < q->length;
}

static bool has_item(const struct cq_os_queue *q)
{
    return q->count > 0;
}

/* ------------------------------------------------------------------ tasks */

static void *task_main(void *p)
{
    struct cq_os_task *task = p;
    task->fn(task->arg);
    return NULL;
}

cq_err_t cq_os_task_create(cq_os_task_t *task, const char *name, cq_os_task_fn fn, void *arg,
                           size_t stack_bytes, cq_os_prio_t prio, int core)
{
    (void)name;
    (void)prio;
    (void)core;
    if (task == NULL || fn == NULL) {
        return CQ_EINVAL;
    }
    struct cq_os_task *t = calloc(1, sizeof(*t));
    if (t == NULL) {
        return CQ_ENOMEM;
    }
    t->fn = fn;
    t->arg = arg;
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    if (stack_bytes >= 16384u) {
        pthread_attr_setstacksize(&attr, stack_bytes);
    }
    int rc = pthread_create(&t->thread, &attr, task_main, t);
    pthread_attr_destroy(&attr);
    if (rc != 0) {
        free(t);
        return CQ_ENOMEM;
    }
    pthread_detach(t->thread);
    *task = t;
    return CQ_OK;
}

void cq_os_task_delete(cq_os_task_t task)
{
    /* Threads end by returning from their function; the record stays valid
     * until then. Deleting another thread is not supported on POSIX. */
    if (task == NULL) {
        pthread_exit(NULL);
    }
}

void cq_os_sleep_ms(uint32_t ms)
{
    struct timespec ts = { (time_t)(ms / 1000u), (long)(ms % 1000u) * 1000000L };
    while (nanosleep(&ts, &ts) != 0 && errno == EINTR) {
    }
}

void cq_os_yield(void)
{
    sched_yield();
}

/* ----------------------------------------------------------------- queues */

cq_err_t cq_os_queue_create(cq_os_queue_t *queue, size_t item_size, size_t length)
{
    if (queue == NULL || item_size == 0 || length == 0) {
        return CQ_EINVAL;
    }
    struct cq_os_queue *q = calloc(1, sizeof(*q));
    if (q == NULL) {
        return CQ_ENOMEM;
    }
    q->items = malloc(item_size * length);
    if (q->items == NULL || pthread_mutex_init(&q->lock, NULL) != 0 || cond_init(&q->not_empty) != 0 ||
        cond_init(&q->not_full) != 0) {
        free(q->items);
        free(q);
        return CQ_ENOMEM;
    }
    q->item_size = item_size;
    q->length = length;
    *queue = q;
    return CQ_OK;
}

void cq_os_queue_delete(cq_os_queue_t q)
{
    if (q == NULL) {
        return;
    }
    pthread_cond_destroy(&q->not_full);
    pthread_cond_destroy(&q->not_empty);
    pthread_mutex_destroy(&q->lock);
    free(q->items);
    free(q);
}

cq_err_t cq_os_queue_send(cq_os_queue_t q, const void *item, uint32_t timeout_ms)
{
    pthread_mutex_lock(&q->lock);
    cq_err_t err = wait_until(&q->not_full, &q->lock, timeout_ms, has_room, q);
    if (err == CQ_OK) {
        size_t tail = (q->head + q->count) % q->length;
        memcpy(q->items + tail * q->item_size, item, q->item_size);
        q->count++;
        pthread_cond_signal(&q->not_empty);
    }
    pthread_mutex_unlock(&q->lock);
    return err;
}

cq_err_t cq_os_queue_receive(cq_os_queue_t q, void *item, uint32_t timeout_ms)
{
    pthread_mutex_lock(&q->lock);
    cq_err_t err = wait_until(&q->not_empty, &q->lock, timeout_ms, has_item, q);
    if (err == CQ_OK) {
        memcpy(item, q->items + q->head * q->item_size, q->item_size);
        q->head = (q->head + 1) % q->length;
        q->count--;
        pthread_cond_signal(&q->not_full);
    }
    pthread_mutex_unlock(&q->lock);
    return err;
}

cq_err_t cq_os_queue_send_from_isr(cq_os_queue_t q, const void *item)
{
    return cq_os_queue_send(q, item, CQ_OS_NO_WAIT);
}

/* ---------------------------------------------------------------- mutexes */

cq_err_t cq_os_mutex_create(cq_os_mutex_t *mutex)
{
    struct cq_os_mutex *m = calloc(1, sizeof(*m));
    if (m == NULL) {
        return CQ_ENOMEM;
    }
    if (pthread_mutex_init(&m->lock, NULL) != 0) {
        free(m);
        return CQ_ENOMEM;
    }
    *mutex = m;
    return CQ_OK;
}

void cq_os_mutex_delete(cq_os_mutex_t m)
{
    if (m != NULL) {
        pthread_mutex_destroy(&m->lock);
        free(m);
    }
}

cq_err_t cq_os_mutex_lock(cq_os_mutex_t m, uint32_t timeout_ms)
{
    if (timeout_ms == CQ_OS_FOREVER) {
        return pthread_mutex_lock(&m->lock) == 0 ? CQ_OK : CQ_EIO;
    }
    if (timeout_ms == CQ_OS_NO_WAIT) {
        return pthread_mutex_trylock(&m->lock) == 0 ? CQ_OK : CQ_EAGAIN;
    }
    /* pthread_mutex_timedlock uses CLOCK_REALTIME; poll instead, it is short. */
    for (uint32_t waited = 0;; waited++) {
        if (pthread_mutex_trylock(&m->lock) == 0) {
            return CQ_OK;
        }
        if (waited >= timeout_ms) {
            return CQ_ETIMEOUT;
        }
        cq_os_sleep_ms(1);
    }
}

void cq_os_mutex_unlock(cq_os_mutex_t m)
{
    pthread_mutex_unlock(&m->lock);
}
