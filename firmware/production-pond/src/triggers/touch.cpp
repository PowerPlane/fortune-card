#include "triggers/touch.h"

#include <Arduino.h>

#include "config.h"
#include "board/pins.h"

static uint16_t convert_once() {
    TOUCH_ADC.INTFLAGS = ADC_RESRDY_bm;
    TOUCH_ADC.COMMAND = ADC_STCONV_bm;
    while (!(TOUCH_ADC.INTFLAGS & ADC_RESRDY_bm)) { /* about 25 us */ }
    return TOUCH_ADC.RES;
}

uint16_t touch_read_raw() {
    const uint8_t ctrla = TOUCH_ADC.CTRLA;
    const uint8_t ctrlc = TOUCH_ADC.CTRLC;
    const uint8_t mux   = TOUCH_ADC.MUXPOS;

    // Stop whatever the mic had running, then one conversion at a time,
    // measured against the battery so the result is a share of it.
    TOUCH_ADC.CTRLA = 0;
    TOUCH_ADC.CTRLC = ADC_PRESC_DIV16_gc | ADC_REFSEL_VDDREF_gc;
    TOUCH_ADC.CTRLA = ADC_ENABLE_bm;

    // 1. Empty the sampling capacitor.
    TOUCH_ADC.MUXPOS = ADC_MUXPOS_GND_gc;
    (void)convert_once();

    // 2. Fill the pad.
    TOUCH_PAD_PINCTRL = PORT_ISC_INPUT_DISABLE_gc;
    TOUCH_PAD_PORT.OUTSET = TOUCH_PAD_bm;
    TOUCH_PAD_PORT.DIRSET = TOUCH_PAD_bm;
    delayMicroseconds(TOUCH_CHARGE_US);

    // 3. Let go -- direction first, so the pin is never driven low and the
    // charge stays on the pad -- and share it out.
    TOUCH_PAD_PORT.DIRCLR = TOUCH_PAD_bm;
    TOUCH_PAD_PORT.OUTCLR = TOUCH_PAD_bm;
    TOUCH_ADC.MUXPOS = TOUCH_ADC_MUXPOS;
    const uint16_t raw = convert_once();

    // Hand the ADC back. A free-running ADC has to be told to start again.
    TOUCH_ADC.CTRLA  = 0;
    TOUCH_ADC.MUXPOS = mux;
    TOUCH_ADC.CTRLC  = ctrlc;
    TOUCH_ADC.CTRLA  = ctrla;
    if ((ctrla & ADC_ENABLE_bm) && (ctrla & ADC_FREERUN_bm)) {
        TOUCH_ADC.COMMAND = ADC_STCONV_bm;
    }
    return raw;
}
