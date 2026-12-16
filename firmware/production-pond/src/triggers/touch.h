// A finger on the bare copper pad (SW1 on V0.3), as an input.
//
// ══ EXPERIMENTAL, AND NOTHING LISTENS TO IT YET ══
// What a touch should DO has not been decided. This way of reading the pad
// has run on one card (bring-up test 5, 2026-12-16), and it works: the
// reading RISES with a finger and the microphone keeps running. A finger on
// the front moved it by at least 8/64 of its resting value, where the
// test's bar tops out. A finger on the back moved it 3/64 to 4/64, and so
// did a hand held close behind the card. There is no
// "is it touched" function here on purpose: the front is clear of
// everything else, but by how much has not been measured, and a threshold
// picked before it has would be a guess with a name.
//
// How it works. The pad is a capacitor to ground, and a finger makes it
// bigger. The ADC's own sampling capacitor is the yardstick:
//   1. convert ground, which leaves the sampling capacitor empty;
//   2. drive the pad high, which fills it;
//   3. let go of the pad and convert it. The charge spreads over both, and
//      the more the pad held, the higher the result.
// The chip has a real touch controller (PTC) on this pin as well, but it
// needs Microchip's closed library; this needs nothing.
//
// The pad shares ADC1 with the microphone. A reading borrows the ADC for
// under 100 us and hands it back as it found it, so the mic keeps listening,
// one or two samples short.
//
// On V0.2 the pin reaches nothing and the reading is the pin itself.

#pragma once

#include <stdint.h>

// One reading, 0..1023. Bigger means more capacitance on the pad.
// Leaves the pad parked (not driven, input buffer off) and ADC1 as it was.
uint16_t touch_read_raw();
