# SPDX-FileCopyrightText: 2026 The CQOENCE Authors
# SPDX-License-Identifier: Apache-2.0

# The following lines of boilerplate have to be in your project's
# CMakeLists in this exact order for cmake to work correctly
cmake_minimum_required(VERSION 3.22)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
# The CQOENCE SDK (sdk/ports/esp32s3/cq_sdk): the PLC runtime when
# CONFIG_ST_RUNTIME_SDK is on (menuconfig "ST PLC runtime").
set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../sdk/ports/esp32s3/cq_sdk")
# "Trim" the build. Include the minimal set of components, main, and anything it depends on.
idf_build_set_property(MINIMAL_BUILD ON)
project(espusbncm)
