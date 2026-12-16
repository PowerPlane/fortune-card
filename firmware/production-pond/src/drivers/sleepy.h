// Sleep helpers.
//
// sleep_timed_seconds: RTC-PIT-driven SLEEP_MODE_PWR_DOWN for a bounded
// number of seconds. Used for the live-URL window between the reveal and
// the reset-to-'0' write.
//
// Differs from the production-nfc copy in one way that matters: the
// parameter and the internal tick counter are 16-bit. The pond variant
// holds the URL live for 300 s, and a uint8_t would wrap that to 44.
//
// sleep_forever: terminal sleep. Pulling the coin is the only restart.
//
// sleep_prepare + sleep_until: the same deep sleep, but something can end
// it. Nothing in the show uses these yet; they are what a trigger that
// wakes the card (a phone arriving, triggers/tap.h) needs.

#pragma once

#include <stdint.h>

// Named so config.h can static_assert that NDEF_EXPIRY_SECONDS actually
// fits. Narrowing this back to uint8_t now breaks the build instead of
// silently turning a 300 s window into 44 s.
using sleep_seconds_t = uint16_t;

void sleep_timed_seconds(sleep_seconds_t seconds);

// Turn off everything that draws current while the card lies asleep: the
// lights, both ADCs, the input buffers, the I2C pins, the rail to the mic
// and tag, the timer. sleep_forever() does this itself.
//
// Nothing is switched back on by waking. Whoever sleeps this way and comes
// back brings up again what it needs (mic_init, ndef_init, power_rail_on).
void sleep_prepare();

// Power-down until `woken()` says so, then return. `woken` is asked with
// interrupts off, and should report something an armed interrupt sets --
// tap_seen, for one -- because only an interrupt ends the sleep.
void sleep_until(bool (*woken)());

[[noreturn]] void sleep_forever();
