// sleep-twice: not a firmware anyone flashes. It exists for one test.
//
// The timed sleep leaves the PIT counting between calls. If the card stays
// awake for a second or more between two sleeps, a tick is already waiting
// when the second one starts, and it must not be counted as the first
// second of it. No path through the pond firmware does that today (its two
// sleeps follow each other within microseconds), so nothing in the golden
// traces would notice the guard being removed. This does it on purpose.

#include <Arduino.h>

#include "board/unused_pins.h"
#include "drivers/leds.h"
#include "drivers/sleepy.h"

void setup() {
    bank_init();
    configure_unused_pins();

    sleep_timed_seconds(2);
    delay(1500);  // awake across a tick
    sleep_timed_seconds(3);

    sleep_forever();
}

void loop() {}
