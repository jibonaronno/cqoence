// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_os.h on FreeRTOS: the ESP32-S3 (ESP-IDF), STM32 and RP2350 ports.
 *
 * Differences between FreeRTOS builds handled here:
 *  - ESP-IDF counts task stacks in bytes, vanilla FreeRTOS in words
 *    (StackType_t); cq_os_task_create always takes bytes.
 *  - ESP-IDF can pin a task to a core (xTaskCreatePinnedToCore); elsewhere
 *    the core number is ignored (SMP builds may use vTaskCoreAffinitySet).
 */

#include "cq_os.h"

#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

/* cq_os_prio_t -> FreeRTOS priority, above the idle task. */
static UBaseType_t priority(cq_os_prio_t prio)
{
    static const UBaseType_t map[] = { tskIDLE_PRIORITY, tskIDLE_PRIORITY + 1, tskIDLE_PRIORITY + 4,
                                       tskIDLE_PRIORITY + 5, tskIDLE_PRIORITY + 6 };
    unsigned i = (unsigned)prio;
    UBaseType_t p = i < sizeof(map) / sizeof(map[0]) ? map[i] : tskIDLE_PRIORITY + 1;
    return p < configMAX_PRIORITIES ? p : configMAX_PRIORITIES - 1;
}

static TickType_t ticks(uint32_t timeout_ms)
{
    if (timeout_ms == CQ_OS_FOREVER) {
        return portMAX_DELAY;
    }
    TickType_t t = pdMS_TO_TICKS(timeout_ms);
    return (timeout_ms > 0 && t == 0) ? 1 : t;
}

/* ------------------------------------------------------------------ tasks */

cq_err_t cq_os_task_create(cq_os_task_t *task, const char *name, cq_os_task_fn fn, void *arg,
                           size_t stack_bytes, cq_os_prio_t prio, int core)
{
    if (task == NULL || fn == NULL) {
        return CQ_EINVAL;
    }
    TaskHandle_t handle = NULL;
    BaseType_t ok;
#ifdef ESP_PLATFORM
    const uint32_t depth = (uint32_t)stack_bytes;                       /* bytes on ESP-IDF */
    BaseType_t pin = (core >= 0 && core < portNUM_PROCESSORS) ? core : tskNO_AFFINITY;
    ok = xTaskCreatePinnedToCore((TaskFunction_t)fn, name, depth, arg, priority(prio), &handle, pin);
#else
    const configSTACK_DEPTH_TYPE depth = (configSTACK_DEPTH_TYPE)(stack_bytes / sizeof(StackType_t));
    (void)core;
    ok = xTaskCreate((TaskFunction_t)fn, name, depth, arg, priority(prio), &handle);
#endif
    if (ok != pdPASS) {
        return CQ_ENOMEM;
    }
    *task = (cq_os_task_t)handle;
    return CQ_OK;
}

void cq_os_task_delete(cq_os_task_t task)
{
    vTaskDelete((TaskHandle_t)task);
}

void cq_os_sleep_ms(uint32_t ms)
{
    vTaskDelay(ticks(ms));
}

/* One tick: lets lower-priority tasks (the idle task and its watchdog) run. */
void cq_os_yield(void)
{
    vTaskDelay(1);
}

/* ----------------------------------------------------------------- queues */

cq_err_t cq_os_queue_create(cq_os_queue_t *queue, size_t item_size, size_t length)
{
    if (queue == NULL || item_size == 0 || length == 0) {
        return CQ_EINVAL;
    }
    QueueHandle_t q = xQueueCreate((UBaseType_t)length, (UBaseType_t)item_size);
    if (q == NULL) {
        return CQ_ENOMEM;
    }
    *queue = (cq_os_queue_t)q;
    return CQ_OK;
}

void cq_os_queue_delete(cq_os_queue_t queue)
{
    if (queue != NULL) {
        vQueueDelete((QueueHandle_t)queue);
    }
}

cq_err_t cq_os_queue_send(cq_os_queue_t queue, const void *item, uint32_t timeout_ms)
{
    return xQueueSend((QueueHandle_t)queue, item, ticks(timeout_ms)) == pdTRUE ? CQ_OK : CQ_EAGAIN;
}

cq_err_t cq_os_queue_receive(cq_os_queue_t queue, void *item, uint32_t timeout_ms)
{
    return xQueueReceive((QueueHandle_t)queue, item, ticks(timeout_ms)) == pdTRUE ? CQ_OK : CQ_EAGAIN;
}

cq_err_t cq_os_queue_send_from_isr(cq_os_queue_t queue, const void *item)
{
    BaseType_t woken = pdFALSE;
    BaseType_t ok = xQueueSendFromISR((QueueHandle_t)queue, item, &woken);
    portYIELD_FROM_ISR(woken);
    return ok == pdTRUE ? CQ_OK : CQ_EAGAIN;
}

/* ---------------------------------------------------------------- mutexes */

cq_err_t cq_os_mutex_create(cq_os_mutex_t *mutex)
{
    SemaphoreHandle_t m = xSemaphoreCreateMutex();
    if (m == NULL) {
        return CQ_ENOMEM;
    }
    *mutex = (cq_os_mutex_t)m;
    return CQ_OK;
}

void cq_os_mutex_delete(cq_os_mutex_t mutex)
{
    if (mutex != NULL) {
        vSemaphoreDelete((SemaphoreHandle_t)mutex);
    }
}

cq_err_t cq_os_mutex_lock(cq_os_mutex_t mutex, uint32_t timeout_ms)
{
    if (xSemaphoreTake((SemaphoreHandle_t)mutex, ticks(timeout_ms)) == pdTRUE) {
        return CQ_OK;
    }
    return timeout_ms == CQ_OS_NO_WAIT ? CQ_EAGAIN : CQ_ETIMEOUT;
}

void cq_os_mutex_unlock(cq_os_mutex_t mutex)
{
    xSemaphoreGive((SemaphoreHandle_t)mutex);
}
