// Bring-up for the V0.3 board (hardware/V0.3_NFC_IE8T3): five checks of the
// three things that board adds, answered on the card's own LEDs.
//
//   1  RAIL          does PC1 switch the microphone, and how long does the
//                    mic take to wake?
//   2  TAG           does the tag answer, every time, through eight power
//                    cycles?
//   3  TAP           does a phone arriving wake the card from deep sleep,
//                    with the tag's own power OFF?
//   4  TAP, POWERED  the same with the tag's power left ON, for when 3
//                    stays dark
//   5  TOUCH         does a finger on the pad move the reading?
//
// One hex. Each time the coin goes in, the card blinks the number of the
// test on the first ducky LED, then runs it. Pull the coin and put it back
// for the next one. See ../README.md for what each result looks like.
//
// It uses the pond firmware's own board, drivers and triggers folders, so
// what passes here is the code that ships. It never writes to the tag, and
// in EEPROM it writes one byte, far from where the pond firmware keeps the
// card's record.

#include <Arduino.h>
#include <EEPROM.h>

#include "board/pins.h"
#include "board/power.h"
#include "board/unused_pins.h"
#include "drivers/leds.h"
#include "drivers/mic.h"
#include "drivers/ndef.h"
#include "drivers/pwm.h"
#include "drivers/sleepy.h"
#include "triggers/tap.h"
#include "triggers/touch.h"

namespace {

enum : uint8_t { TEST_RAIL = 1, TEST_TAG, TEST_TAP, TEST_TAP_POWERED, TEST_TOUCH, TEST_LAST = TEST_TOUCH };

// The last byte of EEPROM. The pond firmware's record is at the start.
constexpr int STEP_ADDR = 255;

constexpr uint16_t ALL_BANKS = (1u << NUM_BANKS) - 1u;
// Dim on purpose: there are no LED resistors, and nine banks at once is
// most of what a coin cell can give.
constexpr uint8_t  SHOW_DUTY = 12;
constexpr uint32_t RESULT_MS = 20000;

// ── Saying things with LEDs ─────────────────────────────────────────────
// A steady bar is a measurement. Blinking means it could not be made.

void show(uint16_t mask, uint32_t ms) {
    for (uint8_t i = 0; i < NUM_BANKS; i++) pwm_set(i, (mask >> i & 1) ? SHOW_DUTY : 0);
    pwm_hold(ms);
    pwm_all_off();
}

void blink(uint16_t mask, uint32_t ms) {
    for (uint32_t done = 0; done < ms; done += 500) {
        show(mask, 250);
        delay(250);
    }
}

uint16_t bar(uint8_t banks) {
    return banks >= NUM_BANKS ? ALL_BANKS : (uint16_t)((1u << banks) - 1u);
}

// Which test this is, on the first ducky LED alone, at full brightness:
// a single two-LED bank, and it has to be countable across a bench.
void announce(uint8_t test) {
    for (uint8_t i = 0; i < test; i++) {
        bank_set(BANK_DUCKY_FRAME_1, true);
        delay(200);
        bank_set(BANK_DUCKY_FRAME_1, false);
        delay(300);
    }
    delay(600);
}

// ── 1: the rail and the microphone ──────────────────────────────────────

uint16_t mic_fresh() {
    (void)mic_read_raw_blocking();  // whatever was waiting
    return mic_read_raw_blocking();
}

uint16_t mic_average(uint8_t n) {
    uint32_t sum = 0;
    for (uint8_t i = 0; i < n; i++) sum += mic_fresh();
    return (uint16_t)(sum / n);
}

void test_rail() {
    constexpr uint8_t  WATCH_MS = 40;
    constexpr uint16_t ALIVE = 100;  // a powered mic idles near mid-rail, about 500
    constexpr uint8_t  STEADY = 8;   // counts either side of where it ends up
    static uint16_t seen[WATCH_MS];

    // Rail low, and long enough that nothing is left on it.
    digitalWrite(POWER_RAIL_PIN, LOW);
    pinMode(POWER_RAIL_PIN, OUTPUT);
    delay(100);
    mic_init();
    if (mic_average(8) > ALIVE) {
        // The mic is alive with the rail held low: PC1 does not switch it.
        // That is a V0.2 board, or a V0.3 with the rail bridged.
        mic_deinit();
        blink(1u << BANK_FIRE_RED, RESULT_MS);
        return;
    }

    digitalWrite(POWER_RAIL_PIN, HIGH);
    const uint32_t t0 = micros();
    for (uint8_t i = 0; i < WATCH_MS; i++) {
        while ((uint32_t)(micros() - t0) < (uint32_t)i * 1000u) {}
        seen[i] = mic_fresh();
    }
    delay(300);
    const uint16_t settled = mic_average(16);
    mic_deinit();

    if (settled <= ALIVE) {
        // Rail high and still nothing from the mic.
        blink(1u << BANK_FIRE_ORANGE, RESULT_MS);
        return;
    }
    // The first millisecond from which it never again strays.
    uint8_t steady_from = WATCH_MS;
    while (steady_from > 0) {
        const int16_t off = (int16_t)seen[steady_from - 1] - (int16_t)settled;
        if (off > STEADY || off < -STEADY) break;
        steady_from--;
    }
    // One bank for every 2 ms: n banks lit means steady within 2n ms.
    const uint8_t banks = (uint8_t)(steady_from / 2 + 1);
    if (banks > NUM_BANKS) blink(ALL_BANKS, RESULT_MS);  // slower than the bar can say
    else show(bar(banks), RESULT_MS);
}

// ── 2: the tag, through power cycles ────────────────────────────────────

bool tag_answers() {
    uint8_t first;
    ndef_init();
    const bool ok = ndef_read_record(&first, 1);
    ndef_deinit();
    return ok;
}

void test_tag() {
    constexpr uint8_t CYCLES = NUM_BANKS - 1;
    uint16_t answered = 0;

    power_rail_on();
    if (tag_answers()) answered |= 1u;
    for (uint8_t i = 1; i <= CYCLES; i++) {
        power_rail_off();
        delay(50);
        power_rail_on();
        if (tag_answers()) answered |= (uint16_t)(1u << i);
    }
    // One bank per answer, in order. A gap in the bar is a cycle the tag
    // did not come back from.
    if (answered == 0) blink(1u << BANK_FIRE_RED, RESULT_MS);
    else show(answered, RESULT_MS);
}

// ── 3 and 4: a phone arriving wakes the card ────────────────────────────

[[noreturn]] void test_tap(bool tag_powered) {
    power_rail_on();   // the tag gets one clean start either way
    sleep_prepare();   // lights, ADCs, bus pins, rail, timer: all off
    if (tag_powered) power_rail_on();

    uint8_t phones = 0;
    for (;;) {
        tap_arm();
        sleep_until(tap_seen);
        // Awake again: one more bank for every phone. The bar going up
        // with no phone near is as much a result as it staying dark.
        phones = (uint8_t)(phones % NUM_BANKS + 1);
        show(bar(phones), 1500);
    }
}

// ── 5: the touch pad ────────────────────────────────────────────────────

uint16_t touch_average(uint8_t n) {
    uint32_t sum = 0;
    for (uint8_t i = 0; i < n; i++) sum += touch_read_raw();
    return (uint16_t)(sum / n);
}

void test_touch() {
    // The mic runs throughout, as it would in the show, so this is also the
    // check that a touch reading hands the ADC back.
    power_rail_on();
    mic_init();

    // Hands off for the first moment: this is what "nothing" reads.
    const uint16_t nothing = touch_average(16);
    // One more bank for each 1/64th the reading rises above that.
    const uint16_t step = nothing / 64 > 2 ? nothing / 64 : 2;

    const uint32_t t0 = millis();
    while ((uint32_t)(millis() - t0) < 60000u) {
        const uint16_t now = touch_average(4);
        uint16_t more = now > nothing ? (uint16_t)((now - nothing) / step) : 0;
        if (more > NUM_BANKS - 1) more = NUM_BANKS - 1;
        // The first ducky LED glows faintly the whole time, so a dark card
        // is a finished test and not a pad that reads nothing.
        pwm_set(BANK_DUCKY_FRAME_1, 3);
        for (uint8_t i = 1; i < NUM_BANKS; i++) pwm_set(i, i <= more ? SHOW_DUTY : 0);
        pwm_hold(50);
    }
    pwm_all_off();
}

}  // namespace

void setup() {
    bank_init();
    pwm_init();
    configure_unused_pins();

    uint8_t test = EEPROM.read(STEP_ADDR);
    if (test < TEST_RAIL || test > TEST_LAST) test = TEST_RAIL;
    announce(test);
    // Only now, a full second in: a coin that bounces on its way into the
    // holder restarts the same test instead of skipping one.
    EEPROM.update(STEP_ADDR, test == TEST_LAST ? (uint8_t)TEST_RAIL : (uint8_t)(test + 1));

    switch (test) {
        case TEST_RAIL:        test_rail();     break;
        case TEST_TAG:         test_tag();      break;
        case TEST_TAP:         test_tap(false); break;  // never returns
        case TEST_TAP_POWERED: test_tap(true);  break;  // never returns
        case TEST_TOUCH:       test_touch();    break;
    }
    sleep_forever();
}

void loop() {}
