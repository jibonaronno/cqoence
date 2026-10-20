/*
 * ESP-IDF implementation of the JerryScript v3 port API: fatal errors,
 * logging, time, source files and the external engine context.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>

#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#include "jcontext.h"
#include "jerry_port_esp.h"
#include "jerryscript-port.h"

static const char *TAG = "jerry";

#define CONTEXT_ALIGNMENT JMEM_ALIGNMENT
// jerry_init() places the heap right after the context, at this offset.
#define HEAP_OFFSET JERRY_ALIGNUP(sizeof(jerry_context_t), JMEM_ALIGNMENT)

static jerry_context_t *s_context;
static size_t s_context_total;

static size_t configured_heap_size(void)
{
    size_t heap = (size_t)CONFIG_JERRYSCRIPT_HEAP_SIZE_KB * 1024u;
#if !JERRY_CPOINTER_32_BIT
    // 16-bit compressed pointers address at most 512 KB.
    if (heap > 512u * 1024u) {
        heap = 512u * 1024u;
    }
#endif
    return heap;
}

esp_err_t jerry_port_esp_alloc_context(bool *in_psram)
{
    if (s_context != NULL) {
        return ESP_OK;
    }

    size_t total = HEAP_OFFSET + configured_heap_size();
    bool psram = true;
    s_context = heap_caps_aligned_alloc(CONTEXT_ALIGNMENT, total, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (s_context == NULL) {
        psram = false;
        s_context = heap_caps_aligned_alloc(CONTEXT_ALIGNMENT, total, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    if (s_context == NULL) {
        ESP_LOGE(TAG, "Cannot allocate %u bytes for the JavaScript context and heap", (unsigned)total);
        return ESP_ERR_NO_MEM;
    }

    s_context_total = total;
    if (in_psram != NULL) {
        *in_psram = psram;
    }
    return ESP_OK;
}

size_t jerry_port_esp_heap_size(void)
{
    return s_context_total > HEAP_OFFSET ? s_context_total - HEAP_OFFSET : 0;
}

size_t jerry_port_context_alloc(size_t context_size)
{
    if (s_context == NULL && jerry_port_esp_alloc_context(NULL) != ESP_OK) {
        jerry_port_fatal(JERRY_FATAL_OUT_OF_MEMORY);
    }
    if (context_size > s_context_total) {
        jerry_port_fatal(JERRY_FATAL_OUT_OF_MEMORY);
    }
    return s_context_total;
}

struct jerry_context_t *jerry_port_context_get(void)
{
    return s_context;
}

void jerry_port_context_free(void)
{
    heap_caps_free(s_context);
    s_context = NULL;
    s_context_total = 0;
}

void jerry_port_init(void)
{
}

void jerry_port_fatal(jerry_fatal_code_t code)
{
    const char *reason;
    switch (code) {
    case JERRY_FATAL_OUT_OF_MEMORY: reason = "out of memory"; break;
    case JERRY_FATAL_REF_COUNT_LIMIT: reason = "reference count limit"; break;
    case JERRY_FATAL_DISABLED_BYTE_CODE: reason = "disabled byte code"; break;
    case JERRY_FATAL_UNTERMINATED_GC_LOOPS: reason = "unterminated GC loops"; break;
    case JERRY_FATAL_FAILED_ASSERTION: reason = "failed assertion"; break;
    default: reason = "unknown"; break;
    }
    ESP_LOGE(TAG, "Fatal engine error %d (%s)", (int)code, reason);
    abort();
}

void jerry_port_sleep(uint32_t sleep_time)
{
    vTaskDelay(pdMS_TO_TICKS(sleep_time));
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

jerry_char_t *jerry_port_source_read(const char *file_name_p, jerry_size_t *out_size_p)
{
    FILE *file = fopen(file_name_p, "rb");
    if (file == NULL) {
        return NULL;
    }

    jerry_char_t *buffer_p = NULL;
    long size = -1;
    if (fseek(file, 0, SEEK_END) == 0) {
        size = ftell(file);
    }
    if (size >= 0 && fseek(file, 0, SEEK_SET) == 0) {
        buffer_p = heap_caps_malloc_prefer((size_t)size + 1, 2, MALLOC_CAP_SPIRAM, MALLOC_CAP_DEFAULT);
    }
    if (buffer_p != NULL && fread(buffer_p, 1, (size_t)size, file) != (size_t)size) {
        free(buffer_p);
        buffer_p = NULL;
    }
    fclose(file);

    if (buffer_p != NULL) {
        *out_size_p = (jerry_size_t)size;
    }
    return buffer_p;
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
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (double)tv.tv_sec * 1000.0 + (double)tv.tv_usec / 1000.0;
}
