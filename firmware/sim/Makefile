# Build the card simulator: the firmware's own sources, compiled for this
# computer against the pretend chip in include/, linked with sim.cpp.
#
#   make            build build/pond/pond-f0 .. f3 (one per forced fortune),
#                   build/nfc/nfc-f0 from the frozen production-nfc sources, and
#                   build/v03/v03-f0, the V0.3 bring-up sketch, and
#                   build/probe/probe-f0, which drives one driver directly
#   make test       build, then run the tests (python3, standard library only)
#   make record     rewrite golden/*.trace from what the firmware does now
#   make clean
#
# ══ THE REAL CARD KEY NEVER GETS IN HERE ══
# `#include "secrets.h"` looks beside the including file first, so compiling
# production-pond/src in place would pick up the real, gitignored key and
# put bytes derived from it into every trace. The sources are therefore
# COPIED to build/src without secrets.h, and the copy can only find
# include/secrets.h: the published test key.

FIRMWARE := ..
NAME     ?= pond
SRC      ?= $(FIRMWARE)/production-pond/src
# ONLY: build just these folders and files of SRC. EXTRA: a second folder of
# sources laid over them. Together they are how a sketch that borrows the
# pond firmware's lower layers is built (see `v03` below).
ONLY     ?=
EXTRA    ?=
LIB      := $(FIRMWARE)/lib/card-identity
BUILD    := build/$(NAME)
STAGE    := $(BUILD)/src

CXX      ?= c++
CC       ?= cc
CXXFLAGS := -std=c++17 -O1 -g -Wall -Wno-unused-function -Wno-unknown-pragmas
CFLAGS   := -std=c11 -O1 -g -Wall
DEFINES  ?= -DINSERT_COIN_PRODUCTION -DINSERT_COIN_NFC -DINSERT_COIN_POND -DF_CPU=10000000L
INCLUDES := -Iinclude -I$(STAGE) -I$(LIB)

FORTUNES ?= 0 1 2 3
BINARIES := $(foreach f,$(FORTUNES),$(BUILD)/$(NAME)-f$(f))

PICKED   := $(if $(ONLY),$(addprefix $(SRC)/,$(ONLY)),$(SRC))
SOURCES  := $(shell find $(PICKED) $(EXTRA) \( -name '*.cpp' -o -name '*.h' \) ! -name 'secrets.h' | sort)
STAGED   := $(patsubst $(SRC)/%,%,$(filter $(SRC)/%.cpp,$(SOURCES))) \
            $(if $(EXTRA),$(patsubst $(EXTRA)/%,%,$(filter $(EXTRA)/%.cpp,$(SOURCES))))
LIB_OBJS := $(BUILD)/lib/card_identity.o $(BUILD)/lib/ndef_record.o

.PHONY: all binaries nfc v03 probe test record clean
all: binaries nfc v03 probe
binaries: $(BINARIES)

# production-nfc is frozen, but it shares the timed sleep, so its copy of
# that fix is run here too. Great luck is the path that sleeps twice.
nfc:
	$(MAKE) binaries NAME=nfc SRC=$(FIRMWARE)/production-nfc/src FORTUNES=0 \
		DEFINES="-DINSERT_COIN_PRODUCTION -DINSERT_COIN_NFC -DF_CPU=10000000L"

# The V0.3 bring-up sketch: its own main.cpp on the pond firmware's board,
# drivers and triggers. No card key is involved at all.
v03:
	$(MAKE) binaries NAME=v03 FORTUNES=0 EXTRA=$(FIRMWARE)/bringup-v03/src \
		ONLY="board drivers triggers config.h fortune.h" \
		DEFINES="-DINSERT_COIN_BRINGUP_V03 -DF_CPU=10000000L"

# Not a firmware anyone flashes: a few lines that call the pond firmware's
# drivers in an order no path through the real show reaches (see probe/).
probe:
	$(MAKE) binaries NAME=probe FORTUNES=0 EXTRA=probe \
		ONLY="board drivers config.h fortune.h" \
		DEFINES="-DF_CPU=10000000L"

# One stamp for the whole copy, so a removed or renamed source cannot
# leave a stale file behind in the build.
$(BUILD)/stage.stamp: $(SOURCES)
	rm -rf $(STAGE)
	mkdir -p $(STAGE)
	cd $(SRC) && find $(if $(ONLY),$(ONLY),.) \( -name '*.cpp' -o -name '*.h' \) ! -name 'secrets.h' \
		-exec sh -c 'mkdir -p "$$0/$$(dirname "$$1")" && cp "$$1" "$$0/$$1"' "$(abspath $(STAGE))" {} \;
	$(if $(EXTRA),cd $(EXTRA) && find . \( -name '*.cpp' -o -name '*.h' \) ! -name 'secrets.h' \
		-exec sh -c 'mkdir -p "$$0/$$(dirname "$$1")" && cp "$$1" "$$0/$$1"' "$(abspath $(STAGE))" {} \;)
	test ! -e $(STAGE)/secrets.h
	touch $@

$(BUILD)/lib/%.o: $(LIB)/%.c
	mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -I$(LIB) -c $< -o $@

$(BUILD)/sim.o: sim.cpp include/Arduino.h include/Wire.h include/EEPROM.h include/secrets.h
	mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS) $(INCLUDES) -c $< -o $@

# Every firmware file is compiled once per forced fortune. Only the
# lottery reads FORCE_FORTUNE, but four small builds are quicker to trust
# than a rule about which files may look at it.
define FORTUNE_RULES
$(BUILD)/f$(1)/%.o: $(BUILD)/stage.stamp include/Arduino.h
	mkdir -p $$(dir $$@)
	$(CXX) $(CXXFLAGS) $(DEFINES) -DFORCE_FORTUNE=$(1) $(INCLUDES) -c $(STAGE)/$$*.cpp -o $$@

$(BUILD)/$(NAME)-f$(1): $(patsubst %.cpp,$(BUILD)/f$(1)/%.o,$(STAGED)) $(BUILD)/sim.o $(LIB_OBJS)
	$(CXX) $$^ -o $$@
endef
$(foreach f,$(FORTUNES),$(eval $(call FORTUNE_RULES,$(f))))

test: all
	python3 test_sim.py

record: all
	RECORD=1 python3 test_sim.py

clean:
	rm -rf build
