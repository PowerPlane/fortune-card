// The switched supply for the microphone and the NFC tag.
//
// On V0.3 both parts (and their decoupling capacitor) are powered from an
// MCU pin, PC1, through R1, instead of sitting on the battery. Left alone
// they draw about 0.2 mA for as long as the coin is in, which empties a
// CR2032 in six weeks with the card doing nothing; switched off with the
// rest of the card, they draw nothing.
//
// On V0.2 the same parts are wired straight to the battery and PC1 reaches
// nothing, so these calls are harmless there. That is what lets one binary
// run on both boards.
//
// The rules, each of which has a test in firmware/sim/test_sim.py:
//   * on before the ADC or I2C is touched, with time to settle;
//   * on, without a break, until the last write to the tag has finished --
//     a tag that loses power mid-write keeps a torn byte;
//   * off by being DRIVEN low, never by letting the pin float.

#pragma once

// Bring the rail up from zero and wait for the mic and tag to be usable.
// Blocks for RAIL_DISCHARGE_MS + RAIL_SETTLE_MS. Call once, early in setup().
void power_rail_on();

// Take the power away for the final sleep. The I2C pull-ups go first, so
// nothing feeds the unpowered tag through its bus pins. The pin is left
// driven low, which holds through power-down at no cost.
void power_rail_off();
