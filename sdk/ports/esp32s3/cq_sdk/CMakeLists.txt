# SPDX-FileCopyrightText: 2026 The CQOENCE Authors
# SPDX-License-Identifier: Apache-2.0

# The CQOENCE SDK for the ESP32-S3, as one ESP-IDF component ("cq_sdk"):
# the portable core and drivers (sdk/core, sdk/drivers), cq_os.h on
# FreeRTOS, this port, the board table of the model chosen in menuconfig, and
# sdk/js/host.js linked into the firmware.
#
# A project adds it with EXTRA_COMPONENT_DIRS (see espusbncm/CMakeLists.txt).
# With CONFIG_ST_RUNTIME_SDK off the component builds nothing, so the older
# runtime in espusbncm/main can be used instead.

set(SDK "${CMAKE_CURRENT_LIST_DIR}/../../..")

set(srcs "")
set(embed "")
if(CONFIG_ST_RUNTIME_SDK)
    if(CONFIG_CQ_BOARD_HLPD_V2)
        set(cq_board "hlpd-v2")
    else()
        set(cq_board "hlpd-v1")
    endif()
    set(srcs
        "${SDK}/core/cq_core.c"
        "${SDK}/core/cq_bindings.c"
        "${SDK}/core/cq_io.c"
        "${SDK}/core/cq_jerry_port.c"
        "${SDK}/core/cq_err.c"
        "${SDK}/core/cq_periph.c"
        "${SDK}/core/cq_netcfg.c"
        "${SDK}/drivers/cq_ioexp.c"
        "${SDK}/os/cq_os_freertos.c"
        "cq_port_esp32s3.c"
        "${SDK}/boards/${cq_board}/board.c")
    set(embed "${SDK}/js/host.js")
endif()

idf_component_register(
    SRCS ${srcs}
    INCLUDE_DIRS "include" "${SDK}/include"
    PRIV_INCLUDE_DIRS "${SDK}/core" "${SDK}/drivers"
    EMBED_TXTFILES ${embed}
    PRIV_REQUIRES jerryscript esp_driver_gpio esp_driver_i2c esp_driver_uart esp_driver_rmt esp_adc esp_timer esp_system esp_hw_support
                  esp_psram spi_flash nvs_flash freertos log heap joltwallet__littlefs
)

if(CONFIG_ST_RUNTIME_SDK)
    if(CONFIG_JERRYSCRIPT_HEAP_SIZE_KB GREATER 512)
        set(cpointer_32 1)
    else()
        set(cpointer_32 0)
    endif()
    # The JavaScript heap is JerryScript's (menuconfig "JerryScript"); the
    # PLC task's stack is the one the older runtime used.
    target_compile_definitions(${COMPONENT_LIB} PRIVATE
        CQ_CORE_HEAP_KB=${CONFIG_JERRYSCRIPT_HEAP_SIZE_KB}
        CQ_CORE_PLC_STACK=${CONFIG_ST_JS_TASK_STACK_SIZE}
        JERRY_CPOINTER_32_BIT=${cpointer_32})
endif()
