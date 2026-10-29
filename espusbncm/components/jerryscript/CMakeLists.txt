# SPDX-FileCopyrightText: 2026 The CQOENCE Authors
# SPDX-License-Identifier: Apache-2.0

# JerryScript engine (jerry-core only) compiled directly with the ESP-IDF toolchain.
#
# The pinned upstream release is downloaded once into this directory (like
# managed_components/) and verified by SHA-256. Set the JERRYSCRIPT_DIR
# environment variable to use an existing checkout instead (offline builds).

set(JERRY_VERSION "3.0.0")
set(JERRY_SHA256 "4d586d922ba575d95482693a45169ebe6cb539c4b5a0d256a6651a39e47bf0fc")

if(DEFINED ENV{JERRYSCRIPT_DIR})
    file(TO_CMAKE_PATH "$ENV{JERRYSCRIPT_DIR}" JERRY_ROOT)
else()
    set(JERRY_ROOT "${CMAKE_CURRENT_LIST_DIR}/jerryscript-${JERRY_VERSION}")
endif()

if(NOT EXISTS "${JERRY_ROOT}/jerry-core/api/jerryscript.c")
    if(DEFINED ENV{JERRYSCRIPT_DIR})
        message(FATAL_ERROR "JERRYSCRIPT_DIR=${JERRY_ROOT} does not contain jerry-core")
    endif()
    set(staging "${CMAKE_CURRENT_LIST_DIR}/.download")
    set(archive "${staging}/jerryscript-${JERRY_VERSION}.tar.gz")
    file(REMOVE_RECURSE "${staging}")
    message(STATUS "Downloading JerryScript v${JERRY_VERSION}")
    file(DOWNLOAD
        "https://github.com/jerryscript-project/jerryscript/archive/refs/tags/v${JERRY_VERSION}.tar.gz"
        "${archive}"
        EXPECTED_HASH SHA256=${JERRY_SHA256}
        TLS_VERIFY ON
        STATUS download_status)
    list(GET download_status 0 download_code)
    if(NOT download_code EQUAL 0)
        list(GET download_status 1 download_message)
        message(FATAL_ERROR "JerryScript download failed: ${download_message}")
    endif()
    file(ARCHIVE_EXTRACT INPUT "${archive}" DESTINATION "${staging}"
        PATTERNS "jerryscript-${JERRY_VERSION}/jerry-core/*" "jerryscript-${JERRY_VERSION}/LICENSE")
    file(RENAME "${staging}/jerryscript-${JERRY_VERSION}" "${JERRY_ROOT}")
    file(REMOVE_RECURSE "${staging}")
endif()

set(JERRY_CORE "${JERRY_ROOT}/jerry-core")
file(GLOB_RECURSE JERRY_CORE_SRCS "${JERRY_CORE}/*.c")

# The JerryScript port API: the SDK core has its own (sdk/core/cq_jerry_port.c)
# when CONFIG_ST_RUNTIME_SDK is on; the older runtime uses port/jerry_port_esp.c.
set(JERRY_PORT_SRCS "")
if(NOT CONFIG_ST_RUNTIME_SDK)
    set(JERRY_PORT_SRCS "port/jerry_port_esp.c")
endif()

idf_component_register(
    SRCS ${JERRY_CORE_SRCS} ${JERRY_PORT_SRCS}
    INCLUDE_DIRS "${JERRY_CORE}/include" "port/include"
    PRIV_INCLUDE_DIRS
        "${JERRY_CORE}"
        "${JERRY_CORE}/api"
        "${JERRY_CORE}/debugger"
        "${JERRY_CORE}/ecma/base"
        "${JERRY_CORE}/ecma/builtin-objects"
        "${JERRY_CORE}/ecma/builtin-objects/typedarray"
        "${JERRY_CORE}/ecma/operations"
        "${JERRY_CORE}/jcontext"
        "${JERRY_CORE}/jmem"
        "${JERRY_CORE}/jrt"
        "${JERRY_CORE}/lit"
        "${JERRY_CORE}/parser/js"
        "${JERRY_CORE}/parser/regexp"
        "${JERRY_CORE}/vm"
    REQUIRES esp_common
    PRIV_REQUIRES esp_system freertos heap log
)

if(CONFIG_JERRYSCRIPT_HEAP_SIZE_KB GREATER 512)
    set(jerry_cpointer_32 1)
else()
    set(jerry_cpointer_32 0)
endif()
if(CONFIG_JERRYSCRIPT_ERROR_MESSAGES)
    set(jerry_error_messages 1)
else()
    set(jerry_error_messages 0)
endif()
if(CONFIG_JERRYSCRIPT_LINE_INFO)
    set(jerry_line_info 1)
else()
    set(jerry_line_info 0)
endif()

# Engine profile "es.next" (all built-ins). The context and heap are
# allocated by the port at jerry_init() so they can live in PSRAM.
target_compile_definitions(${COMPONENT_LIB} PRIVATE
    JERRY_NDEBUG
    JERRY_EXTERNAL_CONTEXT=1
    JERRY_CPOINTER_32_BIT=${jerry_cpointer_32}
    JERRY_ERROR_MESSAGES=${jerry_error_messages}
    JERRY_LINE_INFO=${jerry_line_info}
    JERRY_MEM_STATS=1
    JERRY_LOGGING=0
    JERRY_VM_HALT=1
    JERRY_STACK_LIMIT=${CONFIG_JERRYSCRIPT_STACK_LIMIT_KB}
)

# Third-party code: optimise for speed regardless of the project setting and
# keep upstream warnings from failing the build.
target_compile_options(${COMPONENT_LIB} PRIVATE -O2 -Wno-error -Wno-unused-parameter -Wno-implicit-fallthrough
    -Wno-attributes -Wno-unterminated-string-initialization)
