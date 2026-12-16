// The simulator's card key: the PUBLISHED test key from
// firmware/lib/card-identity/card-identity.json (00 01 ... 0f).
//
// The Makefile compiles a copy of the firmware that leaves the real,
// gitignored secrets.h behind, so this is the only key a trace can ever
// contain. Never flash anything built with it.

#pragma once

#include <stdint.h>

static const uint8_t FIRMWARE_SECRET[16] = {
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
    0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
};
