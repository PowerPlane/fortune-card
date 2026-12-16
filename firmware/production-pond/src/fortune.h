// The four fortunes, as numbers. Shared vocabulary: the lottery picks one,
// the reveal animates it, and the tag carries it as the digit '1'..'4'.

#pragma once

#include <stdint.h>

// Indices returned by the lottery. They match the reveal dispatch order
// in anim_run_reveal() and, plus one, the digit ndef_patch_fortune() writes.
constexpr uint8_t FORTUNE_GREAT     = 0;
constexpr uint8_t FORTUNE_LITTLE    = 1;
constexpr uint8_t FORTUNE_UNCERTAIN = 2;
constexpr uint8_t FORTUNE_BAD       = 3;
constexpr uint8_t FORTUNE_COUNT     = 4;
