// Pin map for the card (ATtiny1616 VQFN-20), V0.2 and V0.3.
//
// Checked against the KiCad boards: V0-1 and V0-2 share every MCU net, and
// V0.3_NFC_IE8T3 adds three (PC1, PC2, PC3; see below). No longer a copy of
// production-nfc's pins.h, which is frozen and knows only V0.2.

#pragma once

#include <Arduino.h>

#define NUM_BANKS 9

// LED cathode-bank gate drivers (active high; gate HIGH -> bank lit).
// Each "bank" sinks the cathodes of a fixed group of LEDs to GND.
//
//   Bank 0  PA1  D1, D2          (Q1)   ducky frame 1 (boot capture)
//   Bank 1  PA2  D3, D4          (Q2)   ducky frame 2
//   Bank 2  PA3  D5, D6          (Q3)   ducky frame 3
//   Bank 3  PA4  D7, D8          (Q4)   ducky frame 4
//   Bank 4  PA5  D9..D12         (Q5)   great luck     (4 LEDs)
//   Bank 5  PA6  D13..D16        (Q7)   little luck    (4 LEDs)
//   Bank 6  PA7  D17..D20        (Q8)   uncertain luck (4 LEDs)
//   Bank 7  PB2  D21, D22        (Q9)   bad luck -- fire ORANGE
//   Bank 8  PB3  D23, D24        (Q10)  bad luck -- fire RED
//
// Individual-LED addressing is not possible: all 24 anodes sit on VCC, so
// an LED is lit whenever its bank's MOSFET is on. There are no current-limit
// resistors on any revision since May 2026; a lit 4-LED bank draws about
// 25 mA, limited only by the cell (docs/power-drain.md, Issue 3).
constexpr uint8_t LED_BANK_PINS[NUM_BANKS] = {
    PIN_PA1, PIN_PA2, PIN_PA3, PIN_PA4, PIN_PA5,
    PIN_PA6, PIN_PA7, PIN_PB2, PIN_PB3,
};

// Semantic indices used by the animation script.
constexpr uint8_t BANK_DUCKY_FRAME_1 = 0;
constexpr uint8_t BANK_DUCKY_FRAME_2 = 1;
constexpr uint8_t BANK_DUCKY_FRAME_3 = 2;
constexpr uint8_t BANK_DUCKY_FRAME_4 = 3;
constexpr uint8_t BANK_GREAT_LUCK    = 4;
constexpr uint8_t BANK_LITTLE_LUCK   = 5;
constexpr uint8_t BANK_UNCERTAIN     = 6;
constexpr uint8_t BANK_FIRE_ORANGE   = 7;
constexpr uint8_t BANK_FIRE_RED      = 8;

// Microphone analog input.
// On the ATtiny1616 txy6 pin map, PC0 is ADC1 AIN6 -- NOT ADC0 AIN6
// (ADC0 AIN6 is PA6, which is LED bank 5). Sampling ADC0 here would
// read the LED gate, not the mic.
#define MIC_PIN          PIN_PC0
#define MIC_ADC          ADC1
#define MIC_ADC_MUXPOS   ADC_MUXPOS_AIN6_gc

// I2C bus to the NFC tag (default TWI pins): ST25DV04K on V0.2,
// ST25DV04KC on V0.3. Same addresses, same user memory.
//   PB0 = SCL
//   PB1 = SDA
// No pull-up resistors on either board; ndef.cpp uses the MCU's own.
#define ST25DV_I2C_ADDR_USER   0x53
#define ST25DV_I2C_ADDR_SYSTEM 0x57

// ── Pins that differ between board revisions ───────────────────────────
//
// One binary runs on both boards, so each of these is driven the way V0.3
// needs and is harmless on V0.2, where the pin reaches nothing.
//
//          V0.2            V0.3 (hardware/V0.3_NFC_IE8T3)
//   PC1    no connect      power for the mic and the tag, through R1 (470 ohm)
//   PC2    no connect      the tag's GPO: open drain, pulses low when a phone arrives
//   PC3    no connect      SW1, a bare copper touch pad (PTC X9/Y9, ADC1 AIN9)
//
// PC1 is driven by power.cpp. PC2 is read by triggers/tap and PC3 by
// triggers/touch -- but a tap and a touch have no meaning in the show so
// far, nothing calls either, and both pins start out parked with the unused
// pins below. A trigger un-parks its own pin when it is armed.
#define POWER_RAIL_PIN     PIN_PC1

#define TAG_GPO_PIN        PIN_PC2
#define TAG_GPO_PORT       PORTC
#define TAG_GPO_bm         PIN2_bm
#define TAG_GPO_PINCTRL    PORTC.PIN2CTRL

#define TOUCH_PAD_PIN      PIN_PC3
#define TOUCH_PAD_PORT     PORTC
#define TOUCH_PAD_bm       PIN3_bm
#define TOUCH_PAD_PINCTRL  PORTC.PIN3CTRL
#define TOUCH_ADC          ADC1                  // the mic's ADC, borrowed
#define TOUCH_ADC_MUXPOS   ADC_MUXPOS_AIN9_gc

// Pins nothing reads. Their input buffers are disabled to keep sleep
// leakage down: a floating input buffer can draw microamps on its own.
//   PB4 -- /LED10 net stub: out of MCU but nothing on the other end
//   PB5 -- no connect
//   PC2, PC3 -- see above; parked until their trigger is armed
constexpr uint8_t UNUSED_PINS[] = {
    PIN_PB4, PIN_PB5, TAG_GPO_PIN, TOUCH_PAD_PIN,
};
constexpr uint8_t NUM_UNUSED_PINS = sizeof(UNUSED_PINS) / sizeof(UNUSED_PINS[0]);
