#include "board/power.h"

#include <Arduino.h>

#include "config.h"
#include "board/pins.h"

void power_rail_on() {
    // Low before high, and low for long enough to empty C1. The level is
    // set before the pin becomes an output so it can never start high.
    digitalWrite(POWER_RAIL_PIN, LOW);
    pinMode(POWER_RAIL_PIN, OUTPUT);
    delay(RAIL_DISCHARGE_MS);

    digitalWrite(POWER_RAIL_PIN, HIGH);
    delay(RAIL_SETTLE_MS);
}

void power_rail_off() {
    // SCL and SDA: input buffers off, and with them the pull-ups that
    // ndef_deinit() leaves on between conversations.
    PORTB.PIN0CTRL = PORT_ISC_INPUT_DISABLE_gc;
    PORTB.PIN1CTRL = PORT_ISC_INPUT_DISABLE_gc;

    digitalWrite(POWER_RAIL_PIN, LOW);
}
