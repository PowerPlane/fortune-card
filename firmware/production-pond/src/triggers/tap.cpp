#include "triggers/tap.h"

#include <Arduino.h>
#include <avr/interrupt.h>

#include "config.h"
#include "board/pins.h"

static volatile bool s_seen = false;

// The one pin interrupt on port C. Every flag that fired is cleared, not
// only ours: a flag left set would run this again the moment it returned.
ISR(PORTC_PORT_vect) {
    const uint8_t fired = TAG_GPO_PORT.INTFLAGS;
    TAG_GPO_PORT.INTFLAGS = fired;
    if (fired & TAG_GPO_bm) s_seen = true;
}

void tap_arm() {
    // Sense off first, so that neither the pull-up bringing the line up nor
    // a pulse from before can count as a tap after this returns.
    TAG_GPO_PINCTRL = PORT_PULLUPEN_bm | PORT_ISC_INPUT_DISABLE_gc;
    TAG_GPO_PORT.DIRCLR = TAG_GPO_bm;
    delayMicroseconds(TAP_PULLUP_SETTLE_US);
    s_seen = false;
    TAG_GPO_PORT.INTFLAGS = TAG_GPO_bm;
    TAG_GPO_PINCTRL = PORT_PULLUPEN_bm | PORT_ISC_FALLING_gc;
}

void tap_disarm() {
    TAG_GPO_PINCTRL = PORT_ISC_INPUT_DISABLE_gc;
    TAG_GPO_PORT.INTFLAGS = TAG_GPO_bm;
    s_seen = false;
}

bool tap_seen() {
    return s_seen;
}
