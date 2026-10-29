# SPDX-FileCopyrightText: 2026 The CQOENCE Authors
# SPDX-License-Identifier: Apache-2.0

idf_component_register(SRCS "tusb_ncm_main.c" "web_server.c" "js_runtime.c" "js_bindings.c" "js_hal_bindings.c" "device_settings.c"
                       INCLUDE_DIRS ""
                       PRIV_REQUIRES esp_http_server esp_netif esp_timer jerryscript nvs_flash
                       EMBED_TXTFILES "js/host.js"
                       )

# The www LittleFS image is assembled in the build directory on every build:
#   /            websrc/ (device pages)
#   /ide/        Web IDE + engine and SDK bundles (also loaded by the firmware)
#   /selftest/   engine test bundles (only with CONFIG_ST_RUNTIME_SELFTEST)
set(ST_ENGINE_DIR "${CMAKE_CURRENT_LIST_DIR}/../../jsengine/st-engine")
set(WWW_STAGE_DIR "${CMAKE_BINARY_DIR}/www")

# Ladder editor scripts and styles (not the .md / .json design notes next to them).
file(GLOB LADDER_FILES CONFIGURE_DEPENDS
    "${ST_ENGINE_DIR}/web-ide/ladder/*.js"
    "${ST_ENGINE_DIR}/web-ide/ladder/*.css")
file(GLOB LADDER_PROFILES CONFIGURE_DEPENDS "${ST_ENGINE_DIR}/web-ide/ladder/io-profiles/*.js")

set(stage_commands
    COMMAND ${CMAKE_COMMAND} -E rm -rf "${WWW_STAGE_DIR}"
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${CMAKE_CURRENT_LIST_DIR}/../websrc" "${WWW_STAGE_DIR}"
    COMMAND ${CMAKE_COMMAND} -E make_directory "${WWW_STAGE_DIR}/ide"
    COMMAND ${CMAKE_COMMAND} -E copy
        "${ST_ENGINE_DIR}/web-ide/index.html"
        "${ST_ENGINE_DIR}/web-ide/ide.css"
        "${ST_ENGINE_DIR}/web-ide/ide.js"
        "${ST_ENGINE_DIR}/web-ide/tabs.js"
        "${ST_ENGINE_DIR}/dist/st-runtime.js"
        "${ST_ENGINE_DIR}/dist/cq-sdk.js"
        "${WWW_STAGE_DIR}/ide"
    COMMAND ${CMAKE_COMMAND} -E make_directory "${WWW_STAGE_DIR}/ide/ladder/io-profiles"
    COMMAND ${CMAKE_COMMAND} -E copy ${LADDER_FILES} "${WWW_STAGE_DIR}/ide/ladder"
    COMMAND ${CMAKE_COMMAND} -E copy ${LADDER_PROFILES} "${WWW_STAGE_DIR}/ide/ladder/io-profiles")
if(CONFIG_ST_RUNTIME_SELFTEST)
    list(APPEND stage_commands
        COMMAND ${CMAKE_COMMAND} -E make_directory "${WWW_STAGE_DIR}/selftest"
        COMMAND ${CMAKE_COMMAND} -E copy
            "${ST_ENGINE_DIR}/dist/smoke.bundle.js"
            "${ST_ENGINE_DIR}/dist/common.bundle.js"
            "${ST_ENGINE_DIR}/dist/image.bundle.js"
            "${WWW_STAGE_DIR}/selftest")
endif()
add_custom_target(www_stage ${stage_commands} VERBATIM)

littlefs_create_partition_image(www ${WWW_STAGE_DIR} FLASH_IN_PROJECT DEPENDS www_stage)
