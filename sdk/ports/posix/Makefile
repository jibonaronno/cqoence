# SPDX-FileCopyrightText: 2026 The CQOENCE Authors
# SPDX-License-Identifier: Apache-2.0

# The PC port: a CQOENCE PLC on Linux, emulating one hardware model.
#
#   make                     build build/hlpd-v1/cq-plc
#   make BOARD=hlpd-v2       build build/hlpd-v2/cq-plc
#   make run [BOARD=...]     build and start it (IDE at http://localhost:8080/ide/)
#   make clean
#
# Needs gcc and make. The engine bundles must exist: `npm run bundle` in
# jsengine/st-engine. JerryScript's jerry-core is compiled once into
# build/jerry/ and shared by every board.

BOARD   ?= hlpd-v1
ROOT    := $(abspath ../../..)
SDK     := $(ROOT)/sdk
JERRY   := $(ROOT)/espusbncm/components/jerryscript/jerryscript-3.0.0/jerry-core
BUILD   := build
CC      ?= gcc

JERRY_DEFS := -DJERRY_NDEBUG -DJERRY_EXTERNAL_CONTEXT=1 -DJERRY_CPOINTER_32_BIT=1 \
              -DJERRY_ERROR_MESSAGES=1 -DJERRY_LINE_INFO=0 -DJERRY_MEM_STATS=1 \
              -DJERRY_LOGGING=0 -DJERRY_VM_HALT=1 -DJERRY_STACK_LIMIT=0
JERRY_INC  := -I$(JERRY)/include -I$(JERRY) -I$(JERRY)/api -I$(JERRY)/debugger \
              -I$(JERRY)/ecma/base -I$(JERRY)/ecma/builtin-objects \
              -I$(JERRY)/ecma/builtin-objects/typedarray -I$(JERRY)/ecma/operations \
              -I$(JERRY)/jcontext -I$(JERRY)/jmem -I$(JERRY)/jrt -I$(JERRY)/lit \
              -I$(JERRY)/parser/js -I$(JERRY)/parser/regexp -I$(JERRY)/vm
JERRY_SRCS := $(shell find $(JERRY) -name '*.c')
JERRY_OBJS := $(patsubst $(JERRY)/%.c,$(BUILD)/jerry/%.o,$(JERRY_SRCS))

SDK_SRCS := $(SDK)/core/cq_core.c $(SDK)/core/cq_bindings.c $(SDK)/core/cq_io.c \
            $(SDK)/core/cq_jerry_port.c $(SDK)/core/cq_err.c $(SDK)/core/cq_periph.c $(SDK)/core/cq_netcfg.c $(SDK)/drivers/cq_ioexp.c \
            $(SDK)/os/cq_os_posix.c $(SDK)/os/cq_net_bsd.c \
            cq_port_posix.c uart_posix.c ws_server.c main.c
SDK_CFLAGS := -std=c11 -O2 -g -Wall -Wextra -Werror -pthread $(JERRY_DEFS) \
              -I$(SDK)/include -I$(SDK)/core -I$(SDK)/drivers -I$(JERRY)/include -I. \
              -DCQ_CORE_HEAP_KB=4096 -DCQ_REPO_ROOT='"$(ROOT)"'

OUT := $(BUILD)/$(BOARD)/cq-plc

.PHONY: all run clean

all: $(OUT)

$(BUILD)/jerry/%.o: $(JERRY)/%.c
	@mkdir -p $(dir $@)
	@$(CC) -std=c99 -O2 -w $(JERRY_DEFS) $(JERRY_INC) -c $< -o $@

$(BUILD)/libjerry-core.a: $(JERRY_OBJS)
	@rm -f $@
	@ar rcs $@ $^
	@echo "jerry-core: $@"

$(OUT): $(SDK_SRCS) $(SDK)/boards/$(BOARD)/board.c $(wildcard $(SDK)/include/*.h $(SDK)/core/*.h $(SDK)/drivers/*.[ch] *.h) $(BUILD)/libjerry-core.a
	@mkdir -p $(dir $@)
	$(CC) $(SDK_CFLAGS) $(SDK_SRCS) $(SDK)/boards/$(BOARD)/board.c $(BUILD)/libjerry-core.a -lm -o $@

run: $(OUT)
	./$(OUT)

clean:
	rm -rf $(BUILD)
