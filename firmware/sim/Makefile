# Build the card simulator: the firmware's own sources, compiled for this
# computer against the pretend chip in include/, linked with sim.cpp.
#
#   make            build build/pond-f0 .. build/pond-f3 (one per forced fortune)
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
SRC      ?= $(FIRMWARE)/production-pond/src
LIB      := $(FIRMWARE)/lib/card-identity
BUILD    := build
STAGE    := $(BUILD)/src

CXX      ?= c++
CC       ?= cc
CXXFLAGS := -std=c++17 -O1 -g -Wall -Wno-unused-function -Wno-unknown-pragmas
CFLAGS   := -std=c11 -O1 -g -Wall
DEFINES  := -DINSERT_COIN_PRODUCTION -DINSERT_COIN_NFC -DINSERT_COIN_POND -DF_CPU=10000000L
INCLUDES := -Iinclude -I$(STAGE) -I$(LIB)

FORTUNES := 0 1 2 3
BINARIES := $(foreach f,$(FORTUNES),$(BUILD)/pond-f$(f))

SOURCES  := $(shell find $(SRC) -name '*.cpp' -o -name '*.h' | sort)
STAGED   := $(patsubst $(SRC)/%,%,$(filter %.cpp,$(SOURCES)))
LIB_OBJS := $(BUILD)/lib/card_identity.o $(BUILD)/lib/ndef_record.o

.PHONY: all test record clean
all: $(BINARIES)

# One stamp for the whole copy, so a removed or renamed source cannot
# leave a stale file behind in the build.
$(BUILD)/stage.stamp: $(SOURCES)
	rm -rf $(STAGE)
	mkdir -p $(STAGE)
	cd $(SRC) && find . \( -name '*.cpp' -o -name '*.h' \) ! -name 'secrets.h' \
		-exec sh -c 'mkdir -p "$$0/$$(dirname "$$1")" && cp "$$1" "$$0/$$1"' "$(abspath $(STAGE))" {} \;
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

$(BUILD)/pond-f$(1): $(patsubst %.cpp,$(BUILD)/f$(1)/%.o,$(STAGED)) $(BUILD)/sim.o $(LIB_OBJS)
	$(CXX) $$^ -o $$@
endef
$(foreach f,$(FORTUNES),$(eval $(call FORTUNE_RULES,$(f))))

test: all
	python3 test_sim.py

record: all
	RECORD=1 python3 test_sim.py

clean:
	rm -rf $(BUILD)
