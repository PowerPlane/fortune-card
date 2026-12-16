// The card, pretended.
//
// Runs the firmware's own setup() on a computer against a model of the
// board, with a virtual clock, and prints what the firmware did: every pin
// it configured, every byte it sent the tag, how long each LED bank was
// lit, every sleep. One line per event:
//
//     <ms since coin in>  <ms since the line above>  <what happened>
//
// It exists for two jobs. Moving code between files must leave this output
// identical, which is how a tidy-up is proved to have changed nothing. And
// the rules a board imposes ("the tag has no power until PC1 is driven
// high") can be written as tests and watched to fail before the firmware
// obeys them.
//
// What it is not: cycle accurate. The clock moves only on delays, sleeps,
// I2C traffic and ADC polls, so a software-PWM period is 1.0 ms here and
// about 1.5 ms on the bench. And the model of each part is only as good as
// the datasheet reading behind it; anything measured on a real card wins.
//
// Everything is integer arithmetic so a trace is the same on every machine.

#include <Arduino.h>
#include <EEPROM.h>
#include <Wire.h>
#include <avr/interrupt.h>
#include <avr/sleep.h>

#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <utility>
#include <vector>

#include "card_identity.h"
#include "ndef_record.h"
#include "secrets.h"

SimIO sim_io;
SIGROW_t sim_sigrow;
TwoWire Wire;
EEPROMClass EEPROM;

// Interrupt handlers the firmware may or may not define. These weak ones
// stand in when it does not, and say so if the interrupt ever fires.
extern "C" {
__attribute__((weak)) void RTC_PIT_vect(void) {
    std::fprintf(stderr, "sim: RTC_PIT_vect fired with no handler\n");
    std::exit(2);
}
__attribute__((weak)) void PORTC_PORT_vect(void) {
    std::fprintf(stderr, "sim: PORTC_PORT_vect fired with no handler\n");
    std::exit(2);
}
}

namespace {

// ── What to simulate ────────────────────────────────────────────────────

enum class Board { V02, V03 };

using Span = std::pair<int64_t, int64_t>;  // [from, to) in microseconds

struct Options {
    Board board = Board::V02;
    // A card that has been through its first boot: identity in EEPROM, the
    // whole record on the tag. `false` is a card straight off the flasher.
    bool provisioned = true;
    uint16_t counter = 0;
    char tag_digit = '0';
    // The RTC/PIT fault as megaTinyCore's errata notes describe it. It is
    // the working explanation for a measured 3.7 mA, not a proven one.
    bool erratum = true;
    bool tag_absent = false;
    std::vector<Span> blows;    // somebody blowing on the microphone
    std::vector<Span> rf_busy;  // a phone on the antenna: the tag NACKs I2C
    std::vector<int64_t> taps;  // a phone arriving: one pulse on the GPO line
    std::vector<Span> touches;  // a finger on the touch pad (V0.3 only)
    std::vector<std::pair<int, int>> eeprom;  // bytes already in EEPROM at the coin
    // What a finger is worth on the touch pad, in ADC counts. Negative: a
    // finger that drains the pad instead of adding to it.
    int touch_finger = 220;
    // A fault nobody has seen, there to prove the bring-up sketch would
    // show it: once the pad has borrowed the ADC, the microphone's
    // free-running conversions do not start again.
    bool adc_stalls_after_touch = false;
    bool led_peak = false;      // say at the end how many banks were ever lit at once
    int64_t mic_startup_us = 5000;
    int64_t limit_us = 2LL * 3600 * 1000 * 1000;
} opt;

// ── Constants of the model ──────────────────────────────────────────────

constexpr int64_t ADC_SAMPLE_US = 21;      // 13 ADC clocks at 10 MHz / 16
constexpr int64_t POLL_US = 4;             // one millis() call, or one look at an ADC flag
constexpr int64_t TAG_BOOT_US = 1000;      // ST25DV: 0.6 ms after VCC, rounded up
constexpr int64_t TAG_WRITE_US = 5000;     // ST25DV: 5 ms per I2C write cycle
constexpr int64_t EEPROM_WRITE_US = 4000;  // ATtiny1616 EEPROM byte
constexpr int64_t GPO_PULSE_US = 188;       // ST25DV04KC: 301 us - IT_TIME x 37.65 us, IT_TIME = 3 from the factory
// The touch pad, read by sharing charge with the ADC's sampling capacitor.
// These three numbers are INVENTED: nobody has measured the pad. The model
// checks the order the firmware does things in, not what a finger is worth.
constexpr int TOUCH_IDLE = 300;
constexpr int TOUCH_NO_PAD = 120;          // V0.2: the bare pin
constexpr int MIC_BIAS = 560;              // "somewhat above mid-rail"
constexpr int MIC_BLOW_AMPLITUDE = 350;
constexpr int64_t MIC_BLOW_PERIOD_US = 2500;
constexpr uint8_t LED_PORTA_MASK = 0xFE;   // banks 0..6 on PA1..PA7
constexpr uint8_t LED_PORTB_MASK = 0x0C;   // banks 7..8 on PB2..PB3
constexpr int NUM_LED_BANKS = 9;

struct SimEnd {};

// ── Clock, trace ────────────────────────────────────────────────────────

int64_t now_us = 0;
int64_t last_line_us = 0;
bool ended = false;

// LED bookkeeping. A PWM show changes the LED pins thousands of times a
// second, so the trace folds each stretch between two other events into
// one line: how long each bank was lit, and a hash of every change.
uint16_t led_mask = 0;
int64_t led_since_us = 0;
int64_t led_segment_start_us = 0;
int64_t led_on_us[NUM_LED_BANKS] = {0};
uint32_t led_changes = 0;
int led_peak = 0;  // the most banks ever lit at the same moment
uint32_t led_hash = 2166136261u;

// Timed sleeps wake once a second; three hundred identical lines say
// less than one.
uint32_t sleep_wakes = 0;
int64_t sleep_start_us = 0;

void print_line(const char *text) {
    const int64_t delta = now_us - last_line_us;
    std::printf("%9lld.%03lld %+9lld.%03lld  %s\n",
                (long long)(now_us / 1000), (long long)(now_us % 1000),
                (long long)(delta / 1000), (long long)(delta % 1000), text);
    last_line_us = now_us;
}

void led_account() {
    const int64_t lit = now_us - led_since_us;
    for (int b = 0; b < NUM_LED_BANKS; b++) {
        if (led_mask & (1u << b)) led_on_us[b] += lit;
    }
    led_since_us = now_us;
}

void flush_leds(bool even_if_steady) {
    led_account();
    bool lit = false;
    for (int b = 0; b < NUM_LED_BANKS; b++) lit = lit || led_on_us[b] > 0;
    // A bank that simply stayed lit is carried into the next line that has
    // changes to report, so steady light does not print a line per event.
    if (led_changes == 0 && !(even_if_steady && lit)) return;
    std::string line = "leds";
    for (int b = 0; b < NUM_LED_BANKS; b++) {
        if (led_on_us[b] == 0) continue;
        char part[48];
        std::snprintf(part, sizeof(part), " bank%d=%lld.%03lldms", b,
                      (long long)(led_on_us[b] / 1000), (long long)(led_on_us[b] % 1000));
        line += part;
        led_on_us[b] = 0;
    }
    char tail[64];
    std::snprintf(tail, sizeof(tail), " (%u changes, %08x)", led_changes, led_hash);
    line += tail;
    led_changes = 0;
    led_hash = 2166136261u;
    led_segment_start_us = now_us;
    print_line(line.c_str());
}

void flush_folded(bool final = false) {
    if (sleep_wakes > 0) {
        char line[128];
        const int64_t slept = now_us - sleep_start_us;
        std::snprintf(line, sizeof(line),
                      "sleep power-down: woke on the PIT x%u, %lld.%03lld ms asleep",
                      sleep_wakes, (long long)(slept / 1000), (long long)(slept % 1000));
        sleep_wakes = 0;
        print_line(line);
    }
    flush_leds(final);
}

__attribute__((format(printf, 1, 2))) void emit(const char *fmt, ...) {
    flush_folded();
    char line[512];
    va_list args;
    va_start(args, fmt);
    std::vsnprintf(line, sizeof(line), fmt, args);
    va_end(args);
    print_line(line);
}

// ── Registers ───────────────────────────────────────────────────────────

uint8_t shadow[sizeof(SimIO)];
const char *reg_name[sizeof(SimIO)];

size_t index_of(const void *r) {
    return (size_t)((const uint8_t *)r - (const uint8_t *)&sim_io);
}

void name_port(PORT_t &p, const char *n) {
    static char store[3][18][20];
    static int port_count = 0;
    Reg8 *regs[18] = {&p.DIR, &p.DIRSET, &p.DIRCLR, &p.DIRTGL, &p.OUT, &p.OUTSET,
                      &p.OUTCLR, &p.OUTTGL, &p.IN, &p.INTFLAGS, &p.PIN0CTRL,
                      &p.PIN1CTRL, &p.PIN2CTRL, &p.PIN3CTRL, &p.PIN4CTRL,
                      &p.PIN5CTRL, &p.PIN6CTRL, &p.PIN7CTRL};
    const char *fields[18] = {"DIR", "DIRSET", "DIRCLR", "DIRTGL", "OUT", "OUTSET",
                              "OUTCLR", "OUTTGL", "IN", "INTFLAGS", "PIN0CTRL",
                              "PIN1CTRL", "PIN2CTRL", "PIN3CTRL", "PIN4CTRL",
                              "PIN5CTRL", "PIN6CTRL", "PIN7CTRL"};
    for (int i = 0; i < 18; i++) {
        std::snprintf(store[port_count][i], 20, "%s.%s", n, fields[i]);
        reg_name[index_of(regs[i])] = store[port_count][i];
    }
    port_count++;
}

void name_adc(ADC_t &a, const char *n) {
    static char store[2][13][20];
    static int adc_count = 0;
    Reg8 *regs[13] = {&a.CTRLA, &a.CTRLB, &a.CTRLC, &a.CTRLD, &a.CTRLE, &a.SAMPCTRL,
                      &a.MUXPOS, &a.COMMAND, &a.EVCTRL, &a.INTCTRL, &a.INTFLAGS,
                      &a.DBGCTRL, &a.TEMP};
    const char *fields[13] = {"CTRLA", "CTRLB", "CTRLC", "CTRLD", "CTRLE", "SAMPCTRL",
                              "MUXPOS", "COMMAND", "EVCTRL", "INTCTRL", "INTFLAGS",
                              "DBGCTRL", "TEMP"};
    for (int i = 0; i < 13; i++) {
        std::snprintf(store[adc_count][i], 20, "%s.%s", n, fields[i]);
        reg_name[index_of(regs[i])] = store[adc_count][i];
    }
    adc_count++;
}

void name_rtc() {
    RTC_t &r = sim_io.rtc;
    reg_name[index_of(&r.CTRLA)] = "RTC.CTRLA";
    reg_name[index_of(&r.STATUS)] = "RTC.STATUS";
    reg_name[index_of(&r.INTCTRL)] = "RTC.INTCTRL";
    reg_name[index_of(&r.INTFLAGS)] = "RTC.INTFLAGS";
    reg_name[index_of(&r.TEMP)] = "RTC.TEMP";
    reg_name[index_of(&r.DBGCTRL)] = "RTC.DBGCTRL";
    reg_name[index_of(&r.CLKSEL)] = "RTC.CLKSEL";
    reg_name[index_of(&r.PITCTRLA)] = "RTC.PITCTRLA";
    reg_name[index_of(&r.PITSTATUS)] = "RTC.PITSTATUS";
    reg_name[index_of(&r.PITINTCTRL)] = "RTC.PITINTCTRL";
    reg_name[index_of(&r.PITINTFLAGS)] = "RTC.PITINTFLAGS";
}

const char *name_of(const void *r) {
    const char *n = reg_name[index_of(r)];
    return n ? n : "(unnamed register)";
}

// ── The chip's state that is not a register ─────────────────────────────

bool iflag = false;        // global interrupt enable
bool in_isr = false;
bool sleep_enabled = false;
uint8_t sleep_mode = SLEEP_MODE_IDLE;

// Periodic interrupt timer.
bool pit_running = false;
int64_t pit_period_us = 0;
int64_t pit_next_us = 0;
bool rtc_stuck_busy = false;  // the erratum, once tripped

// ADCs.
struct Adc {
    ADC_t *regs;
    bool converting = false;
    int64_t ready_us = 0;
    bool flag = false;
};
Adc adcs[2];

// Spin detection: the same register read over and over while nothing else
// happens is firmware waiting for something that will never come.
const void *spin_reg = nullptr;
uint32_t spin_count = 0;
constexpr uint32_t SPIN_LIMIT = 200000;

// ── The board ───────────────────────────────────────────────────────────

bool rail_high = false;      // V0.3: PC1 driven high
bool rail_driven = false;    // V0.3: PC1 is an output at all
int64_t rail_on_us = 0;
uint32_t mic_samples = 0;

uint8_t tag_mem[512];
bool tag_written = false;
int64_t tag_busy_until_us = 0;
uint16_t tag_pointer = 0;

uint8_t eeprom[256];
size_t next_tap = 0;

// Touch pad: what the firmware has done to get a reading ready.
bool pad_charged = false;      // PC3 was driven high since the last reading
bool sample_cap_empty = false; // the ADC last converted ground
uint32_t touch_samples = 0;

bool wire_begun = false;
uint32_t wire_hz = 100000;
uint8_t wire_addr = 0;
std::vector<uint8_t> wire_tx;
std::vector<uint8_t> wire_rx;
size_t wire_rx_at = 0;

bool in_span(const std::vector<Span> &spans, int64_t t) {
    for (const Span &s : spans) {
        if (t >= s.first && t < s.second) return true;
    }
    return false;
}

bool peripherals_powered() {
    return opt.board == Board::V02 || rail_high;
}

int mic_value(int64_t t) {
    if (!peripherals_powered()) return 0;
    if (opt.board == Board::V03) {
        const int64_t up = t - rail_on_us;
        if (up < opt.mic_startup_us) return (int)(MIC_BIAS * up / opt.mic_startup_us);
    }
    // Three counts of noise either way, from a counter rather than a clock
    // so it does not depend on when the firmware happened to look.
    mic_samples++;
    uint32_t x = mic_samples * 2654435761u;
    x ^= x >> 15;
    int v = MIC_BIAS + (int)(x % 7) - 3;
    for (const Span &s : opt.blows) {
        if (t < s.first || t >= s.second) continue;
        const int64_t phase = (t - s.first) % MIC_BLOW_PERIOD_US;
        const int64_t half = MIC_BLOW_PERIOD_US / 2;
        const int64_t swing = 2 * MIC_BLOW_AMPLITUDE;
        v += (int)(phase < half ? -MIC_BLOW_AMPLITUDE + swing * phase / half
                                : MIC_BLOW_AMPLITUDE - swing * (phase - half) / half);
    }
    if (v < 0) v = 0;
    if (v > 1023) v = 1023;
    return v;
}

// PC3 through the ADC. A reading means something only if the pad was
// charged, then let go, and the sampling capacitor was emptied first; the
// result is how the charge divides between the two.
int touch_value(bool cap_was_empty) {
    const bool out = sim_io.portc.DIR.v & 0x08;
    if (out) return (sim_io.portc.OUT.v & 0x08) ? 1023 : 0;
    if (sim_io.portc.PIN3CTRL.v & PORT_PULLUPEN_bm) return 1023;
    if (!pad_charged || !cap_was_empty) {
        emit("error: the touch pad was read without %s", !pad_charged
                 ? "being charged first" : "the sampling capacitor being emptied first");
        return 20;
    }
    pad_charged = false;
    touch_samples++;
    uint32_t x = touch_samples * 2246822519u;
    x ^= x >> 13;
    int v = (opt.board == Board::V03 ? TOUCH_IDLE : TOUCH_NO_PAD) + (int)(x % 3);
    if (opt.board == Board::V03 && in_span(opt.touches, now_us)) v += opt.touch_finger;
    return v;
}

// ── Pins ────────────────────────────────────────────────────────────────

PORT_t *port_at(int p) {
    return p == 0 ? &sim_io.porta : p == 1 ? &sim_io.portb : &sim_io.portc;
}
int pins_on(int p) { return p == 0 ? 8 : p == 1 ? 6 : 4; }

bool is_led_pin(int p, int bit) {
    return (p == 0 && (LED_PORTA_MASK >> bit & 1)) || (p == 1 && (LED_PORTB_MASK >> bit & 1));
}

std::string pin_state(int p, int bit) {
    PORT_t *port = port_at(p);
    const uint8_t ctrl = (&port->PIN0CTRL + bit)->v;
    const bool out = port->DIR.v >> bit & 1;
    std::string s;
    if (out) {
        s = "out";
        // An LED pin's level is the show, and is folded into `leds` lines.
        if (!is_led_pin(p, bit)) s += (port->OUT.v >> bit & 1) ? " high" : " low";
    } else {
        s = "in";
    }
    if (ctrl & PORT_PULLUPEN_bm) s += ", pull-up";
    switch (ctrl & PORT_ISC_gm) {
        case PORT_ISC_INTDISABLE_gc: break;
        case PORT_ISC_INPUT_DISABLE_gc: s += ", input off"; break;
        case PORT_ISC_BOTHEDGES_gc: s += ", wakes on both edges"; break;
        case PORT_ISC_RISING_gc: s += ", wakes on rising"; break;
        case PORT_ISC_FALLING_gc: s += ", wakes on falling"; break;
        case PORT_ISC_LEVEL_gc: s += ", wakes on low"; break;
        default: s += ", sense ?"; break;
    }
    if (ctrl & PORT_INVEN_bm) s += ", inverted";
    return s;
}

std::string pin_seen[3][8];

void update_leds() {
    const uint8_t a = sim_io.porta.OUT.v & sim_io.porta.DIR.v & LED_PORTA_MASK;
    const uint8_t b = sim_io.portb.OUT.v & sim_io.portb.DIR.v & LED_PORTB_MASK;
    const uint16_t mask = (uint16_t)((a >> 1) | ((uint16_t)(b >> 2) << 7));
    if (mask == led_mask) return;
    led_account();
    led_mask = mask;
    const int lit_now = __builtin_popcount(mask);
    if (lit_now > led_peak) led_peak = lit_now;
    led_changes++;
    const uint32_t at = (uint32_t)(now_us - led_segment_start_us);
    const uint8_t bytes[6] = {(uint8_t)at, (uint8_t)(at >> 8), (uint8_t)(at >> 16),
                              (uint8_t)(at >> 24), (uint8_t)mask, (uint8_t)(mask >> 8)};
    for (uint8_t byte : bytes) {
        led_hash ^= byte;
        led_hash *= 16777619u;
    }
}

void update_rail() {
    if (opt.board != Board::V03) return;
    const bool driven = sim_io.portc.DIR.v >> 1 & 1;
    const bool high = driven && (sim_io.portc.OUT.v >> 1 & 1);
    if (high == rail_high && driven == rail_driven) return;
    const bool was_high = rail_high;
    rail_high = high;
    rail_driven = driven;
    if (high && !was_high) {
        rail_on_us = now_us;
        emit("board: rail on, mic and tag powered");
    } else if (!high && was_high) {
        if (now_us < tag_busy_until_us) {
            emit("error: the tag lost power in the middle of a write");
        }
        emit(driven ? "board: rail off" : "board: rail off, left floating");
    }
}

void pins_changed(int p) {
    for (int bit = 0; bit < pins_on(p); bit++) {
        std::string s = pin_state(p, bit);
        if (s == pin_seen[p][bit]) continue;
        pin_seen[p][bit] = s;
        emit("pin P%c%d: %s", 'A' + p, bit, s.c_str());
    }
    update_leds();
    if (p == 2) {
        update_rail();
        if ((sim_io.portc.DIR.v & 0x08) && (sim_io.portc.OUT.v & 0x08)) pad_charged = true;
    }
}

// megaTinyCore hands PINnCTRL registers out as bare pointers, and writes
// through those skip reg_write(). Catch them up at every model call.
void poll_direct_writes() {
    for (int p = 0; p < 3; p++) {
        PORT_t *port = port_at(p);
        bool changed = false;
        for (int bit = 0; bit < 8; bit++) {
            Reg8 *r = &port->PIN0CTRL + bit;
            const size_t i = index_of(r);
            if (shadow[i] != r->v) {
                shadow[i] = r->v;
                changed = true;
            }
        }
        if (changed) pins_changed(p);
    }
}

// ── Time ────────────────────────────────────────────────────────────────

[[noreturn]] void finish(const char *how);

void run_isr(void (*handler)(void)) {
    in_isr = true;
    handler();
    in_isr = false;
}

bool pit_irq_pending() {
    return (sim_io.rtc.PITINTCTRL.v & RTC_PI_bm) && (sim_io.rtc.PITINTFLAGS.v & RTC_PI_bm);
}

// The GPO line reaches PC2 only on V0.3, and only a fitted tag drives it.
bool gpo_wired() {
    return opt.board == Board::V03 && !opt.tag_absent;
}

bool tap_sense_armed() {
    const uint8_t ctrl = sim_io.portc.PIN2CTRL.v;
    const uint8_t isc = ctrl & PORT_ISC_gm;
    // No pull-up means no high level to fall from: the GPO is open drain
    // and the board gives it nothing to pull against.
    return (ctrl & PORT_PULLUPEN_bm) &&
           (isc == PORT_ISC_FALLING_gc || isc == PORT_ISC_BOTHEDGES_gc);
}

void service() {
    while (pit_running && now_us >= pit_next_us) {
        sim_io.rtc.PITINTFLAGS.v |= RTC_PI_bm;
        pit_next_us += pit_period_us;
    }
    while (next_tap < opt.taps.size() && now_us >= opt.taps[next_tap]) {
        if (gpo_wired() && tap_sense_armed()) {
            sim_io.portc.INTFLAGS.v |= 0x04;
            emit("board: phone arrived, GPO pulsed low");
        }
        next_tap++;
    }
    if (iflag && !in_isr) {
        for (int guard = 0; guard < 4 && pit_irq_pending(); guard++) run_isr(RTC_PIT_vect);
        for (int guard = 0; guard < 4 && (sim_io.portc.INTFLAGS.v & 0x0F); guard++) {
            run_isr(PORTC_PORT_vect);
        }
    }
    if (now_us > opt.limit_us && !ended) finish("stopped: ran past the time limit");
}

void advance(int64_t us) {
    now_us += us;
    spin_reg = nullptr;
    spin_count = 0;
    service();
}

void model_call() {
    poll_direct_writes();
    service();
}

// ── The end of a run ────────────────────────────────────────────────────

std::string tag_url() {
    if (!tag_written) return "(blank)";
    std::string s;
    for (size_t i = NDEF_URI_TEXT_OFFSET; i < NDEF_URI_TEXT_OFFSET + NDEF_URI_LEN; i++) {
        const uint8_t c = tag_mem[i];
        if (c >= 0x20 && c < 0x7F) {
            s += (char)c;
        } else {
            char hex[8];
            std::snprintf(hex, sizeof(hex), "\\x%02x", c);
            s += hex;
        }
    }
    return s;
}

void snapshot() {
    for (int p = 0; p < 3; p++) {
        for (int bit = 0; bit < pins_on(p); bit++) {
            emit("  P%c%d %s", 'A' + p, bit, pin_state(p, bit).c_str());
        }
    }
    emit("  ADC0 %s, ADC1 %s, PIT %s, TWI %s",
         (sim_io.adc0.CTRLA.v & ADC_ENABLE_bm) ? "on" : "off",
         (sim_io.adc1.CTRLA.v & ADC_ENABLE_bm) ? "on" : "off",
         pit_running ? "running" : "off", wire_begun ? "on" : "off");

    // What would draw current while the card lies asleep.
    if (led_mask) emit("  leak: an LED bank is still lit");
    if (sim_io.adc0.CTRLA.v & ADC_ENABLE_bm) emit("  leak: ADC0 left on");
    if (sim_io.adc1.CTRLA.v & ADC_ENABLE_bm) emit("  leak: ADC1 left on");
    if (pit_running) emit("  leak: the PIT and its 32 kHz oscillator left running");
    if (wire_begun) emit("  leak: TWI left enabled");
    const bool unpowered = opt.board == Board::V03 && !rail_high;
    for (int p = 0; p < 3; p++) {
        PORT_t *port = port_at(p);
        for (int bit = 0; bit < pins_on(p); bit++) {
            if (p == 0 && bit == 0) continue;  // UPDI, the chip's own
            const uint8_t ctrl = (&port->PIN0CTRL + bit)->v;
            const bool out = port->DIR.v >> bit & 1;
            const bool pullup = ctrl & PORT_PULLUPEN_bm;
            const bool buffer_on = (ctrl & PORT_ISC_gm) != PORT_ISC_INPUT_DISABLE_gc;
            if (!out && buffer_on && !pullup) {
                emit("  leak: P%c%d floats with its input buffer on", 'A' + p, bit);
            }
            const bool to_rail_part = (p == 1 && bit <= 1) || (p == 2 && bit == 0);
            if (unpowered && to_rail_part && (pullup || (out && (port->OUT.v >> bit & 1)))) {
                emit("  leak: P%c%d feeds a part whose power is off", 'A' + p, bit);
            }
        }
    }
    if (tap_sense_armed() && unpowered) {
        emit("  note: PC2's pull-up holds the GPO line of a tag with no power; "
             "nobody has measured what that draws");
    }
    if (opt.board == Board::V03) {
        if (rail_high) emit("  leak: mic and tag still powered, about 0.2 mA");
        else if (!rail_driven) emit("  leak: the rail is left floating, not driven low");
    } else {
        emit("  note: on this board the mic and tag sit on the battery, about 0.2 mA");
    }
}

[[noreturn]] void finish(const char *how) {
    ended = true;
    flush_folded(true);
    if (opt.led_peak) emit("leds: at most %d bank%s lit at once", led_peak, led_peak == 1 ? "" : "s");
    emit("%s", how);
    emit("tag url: %s", tag_url().c_str());
    emit("eeprom: %02x %02x %02x %02x %02x %02x %02x %02x", eeprom[0], eeprom[1], eeprom[2],
         eeprom[3], eeprom[4], eeprom[5], eeprom[6], eeprom[7]);
    std::fflush(stdout);
    throw SimEnd{};
}

// ── Register behaviour ──────────────────────────────────────────────────

Adc *adc_of(const void *r) {
    for (Adc &a : adcs) {
        const uint8_t *base = (const uint8_t *)a.regs;
        if ((const uint8_t *)r >= base && (const uint8_t *)r < base + sizeof(ADC_t)) return &a;
    }
    return nullptr;
}

int port_of(const void *r) {
    for (int p = 0; p < 3; p++) {
        const uint8_t *base = (const uint8_t *)port_at(p);
        if ((const uint8_t *)r >= base && (const uint8_t *)r < base + sizeof(PORT_t)) return p;
    }
    return -1;
}

void adc_written(Adc &a, Reg8 *r, uint8_t value) {
    ADC_t &regs = *a.regs;
    if (r == &regs.INTFLAGS) {
        // Write one to clear. A free-running ADC is already on to the next.
        if (value & ADC_RESRDY_bm) {
            a.flag = false;
            if (a.converting && (regs.CTRLA.v & ADC_FREERUN_bm)) {
                while (a.ready_us <= now_us) a.ready_us += ADC_SAMPLE_US;
            } else {
                a.converting = false;
            }
        }
        return;
    }
    if (r == &regs.COMMAND) {
        const bool stalled = opt.adc_stalls_after_touch && touch_samples > 0 &&
                             &a == &adcs[1] && regs.MUXPOS.v == ADC_MUXPOS_AIN6_gc;
        if ((value & ADC_STCONV_bm) && (regs.CTRLA.v & ADC_ENABLE_bm) && !stalled) {
            a.converting = true;
            a.flag = false;
            a.ready_us = now_us + ADC_SAMPLE_US;
        }
        emit("%s = 0x%02x", name_of(r), value);
        return;
    }
    const uint8_t old = r->v;
    r->v = value;
    if (r == &regs.CTRLA && !(value & ADC_ENABLE_bm)) {
        a.converting = false;
        a.flag = false;
    }
    if (old != value) emit("%s = 0x%02x", name_of(r), value);
}

void rtc_written(Reg8 *r, uint8_t value) {
    RTC_t &rtc = sim_io.rtc;
    if (r == &rtc.STATUS || r == &rtc.PITSTATUS) return;  // read-only
    if (r == &rtc.PITINTFLAGS || r == &rtc.INTFLAGS) {
        r->v &= (uint8_t)~value;  // write one to clear
        return;
    }
    const uint8_t old = r->v;
    r->v = value;
    if (r == &rtc.PITCTRLA) {
        const bool enable = value & RTC_PITEN_bm;
        if (enable && !pit_running) {
            const uint8_t period = (value & RTC_PERIOD_gm) >> 3;
            const int64_t cycles = period == 0 ? 0 : (1LL << (period + 1));
            const int64_t hz = (rtc.CLKSEL.v & 0x03) == RTC_CLKSEL_INT1K_gc ? 1024 : 32768;
            pit_period_us = cycles * 1000000 / hz;
            pit_running = pit_period_us > 0;
            pit_next_us = now_us + pit_period_us;
            // The PIT is running with the RTC itself disabled. On this
            // silicon that leaves RTC.STATUS reporting busy from here on.
            if (opt.erratum && !(rtc.CTRLA.v & RTC_RTCEN_bm)) rtc_stuck_busy = true;
        } else if (!enable) {
            pit_running = false;
        }
    }
    if (old != value) emit("%s = 0x%02x", name_of(r), value);
}

void port_written(int p, Reg8 *r, uint8_t value) {
    PORT_t &port = *port_at(p);
    if (r == &port.DIRSET) port.DIR.v |= value;
    else if (r == &port.DIRCLR) port.DIR.v &= (uint8_t)~value;
    else if (r == &port.DIRTGL) port.DIR.v ^= value;
    else if (r == &port.OUTSET) port.OUT.v |= value;
    else if (r == &port.OUTCLR) port.OUT.v &= (uint8_t)~value;
    else if (r == &port.OUTTGL) port.OUT.v ^= value;
    else if (r == &port.INTFLAGS) port.INTFLAGS.v &= (uint8_t)~value;
    else if (r == &port.IN) return;
    else r->v = value;
    shadow[index_of(r)] = r->v;
    pins_changed(p);
}

uint8_t port_in(int p) {
    PORT_t &port = *port_at(p);
    uint8_t in = 0;
    for (int bit = 0; bit < pins_on(p); bit++) {
        const uint8_t ctrl = (&port.PIN0CTRL + bit)->v;
        bool level;
        if (port.DIR.v >> bit & 1) level = port.OUT.v >> bit & 1;
        else level = ctrl & PORT_PULLUPEN_bm;
        if (p == 2 && bit == 2 && gpo_wired()) {
            for (int64_t t : opt.taps) {
                if (now_us >= t && now_us < t + GPO_PULSE_US) level = false;
            }
        }
        if (level) in |= (uint8_t)(1u << bit);
    }
    return in;
}

}  // namespace

// ── Register hooks ──────────────────────────────────────────────────────

uint8_t sim::reg_read(Reg8 *r) {
    service();
    if (r == spin_reg) {
        if (++spin_count > SPIN_LIMIT) {
            char how[96];
            std::snprintf(how, sizeof(how), "hung: awake, waiting on %s forever", name_of(r));
            finish(how);
        }
    } else {
        spin_reg = r;
        spin_count = 0;
    }

    if (Adc *a = adc_of(r)) {
        if (r == &a->regs->INTFLAGS) {
            if (a->converting) {
                advance(POLL_US);  // a poll loop is not free; this is what moves the clock
                spin_reg = nullptr;
                if (now_us >= a->ready_us) a->flag = true;
            }
            return a->flag ? ADC_RESRDY_bm : 0;
        }
        return r->v;
    }
    if (r == &sim_io.rtc.STATUS) return rtc_stuck_busy ? RTC_CNTBUSY_bm : 0;
    const int p = port_of(r);
    if (p >= 0 && r == &port_at(p)->IN) return port_in(p);
    return r->v;
}

void sim::reg_write(Reg8 *r, uint8_t value) {
    service();
    spin_reg = nullptr;
    spin_count = 0;
    if (Adc *a = adc_of(r)) {
        adc_written(*a, r, value);
    } else if (port_of(r) >= 0) {
        port_written(port_of(r), r, value);
    } else {
        rtc_written(r, value);
    }
    shadow[index_of(r)] = r->v;
}

uint16_t sim::reg16_read(Reg16 *r) {
    for (Adc &a : adcs) {
        if (r != &a.regs->RES) continue;
        const uint8_t mux = a.regs->MUXPOS.v;
        if (&a != &adcs[1]) return 0;
        const bool was_empty = sample_cap_empty;
        sample_cap_empty = mux == ADC_MUXPOS_GND_gc;
        if (mux == ADC_MUXPOS_AIN6_gc) return (uint16_t)mic_value(now_us);
        if (mux == ADC_MUXPOS_AIN9_gc) return (uint16_t)touch_value(was_empty);
        return 0;
    }
    return r->v;
}

// ── Arduino ─────────────────────────────────────────────────────────────

void pinMode(uint8_t pin, uint8_t mode) {
    model_call();
    PORT_t *port = digitalPinToPortStruct(pin);
    if (!port) return;
    const uint8_t bit = digitalPinToBitPosition(pin);
    Reg8 *ctrl = &port->PIN0CTRL + bit;
    if (mode == OUTPUT) {
        port->DIRSET = (uint8_t)(1u << bit);
    } else {
        port->DIRCLR = (uint8_t)(1u << bit);
        if (mode == INPUT_PULLUP) *ctrl |= PORT_PULLUPEN_bm;
        else *ctrl &= (uint8_t)~PORT_PULLUPEN_bm;
    }
}

void digitalWrite(uint8_t pin, uint8_t value) {
    model_call();
    PORT_t *port = digitalPinToPortStruct(pin);
    if (!port) return;
    const uint8_t bit = digitalPinToBitPosition(pin);
    if (value) port->OUTSET = (uint8_t)(1u << bit);
    else port->OUTCLR = (uint8_t)(1u << bit);
    // megaTinyCore keeps the old AVR habit: writing to an input pin moves
    // its pull-up.
    if (!(port->DIR.v >> bit & 1)) {
        Reg8 *ctrl = &port->PIN0CTRL + bit;
        if (value) *ctrl |= PORT_PULLUPEN_bm;
        else *ctrl &= (uint8_t)~PORT_PULLUPEN_bm;
    }
}

uint8_t digitalRead(uint8_t pin) {
    model_call();
    PORT_t *port = digitalPinToPortStruct(pin);
    if (!port) return LOW;
    return (uint8_t)(port->IN >> digitalPinToBitPosition(pin) & 1);
}

uint32_t millis() {
    poll_direct_writes();
    advance(POLL_US);
    return (uint32_t)(now_us / 1000);
}

uint32_t micros() {
    poll_direct_writes();
    advance(POLL_US);
    return (uint32_t)now_us;
}

void delay(uint32_t ms) {
    poll_direct_writes();
    advance((int64_t)ms * 1000);
}

void delayMicroseconds(uint16_t us) {
    poll_direct_writes();
    advance(us);
}

// ── Interrupts and sleep ────────────────────────────────────────────────

void cli() {
    model_call();
    iflag = false;
}

void sei() {
    poll_direct_writes();
    // On the chip one more instruction runs before a pending interrupt is
    // taken; here it is taken at the next model call, which is the same
    // thing for `sei(); sleep_cpu();`.
    iflag = true;
}

void set_sleep_mode(uint8_t mode) {
    model_call();
    sleep_mode = mode;
}

void sleep_enable() {
    model_call();
    sleep_enabled = true;
}

void sleep_disable() {
    model_call();
    sleep_enabled = false;
}

void sleep_cpu() {
    poll_direct_writes();
    if (!sleep_enabled) return;

    // Already pending: the chip dozes for no time at all and takes it.
    if (iflag && (pit_irq_pending() || (sim_io.portc.INTFLAGS.v & 0x0F))) {
        service();
        return;
    }

    int64_t wake_us = -1;
    if (iflag) {
        if (pit_running && (sim_io.rtc.PITINTCTRL.v & RTC_PI_bm)) wake_us = pit_next_us;
        if (gpo_wired() && tap_sense_armed() && next_tap < opt.taps.size()) {
            const int64_t tap = opt.taps[next_tap] > now_us ? opt.taps[next_tap] : now_us;
            if (wake_us < 0 || tap < wake_us) wake_us = tap;
        }
    }
    if (wake_us < 0) {
        if (iflag && tap_sense_armed()) {
            emit("sleep power-down: until a phone arrives, and none does");
            snapshot();
            finish("asleep, waiting for a phone");
        }
        emit("sleep power-down: for good, nothing can wake it");
        snapshot();
        finish("asleep for good");
    }
    if (wake_us > opt.limit_us) finish("stopped: ran past the time limit");

    const bool by_pit = pit_running && wake_us == pit_next_us;
    if (by_pit) {
        if (sleep_wakes == 0) sleep_start_us = now_us;
    } else {
        flush_folded();
    }
    now_us = wake_us;
    spin_reg = nullptr;
    spin_count = 0;
    if (by_pit) sleep_wakes++;
    service();
}

// ── I2C and the tag ─────────────────────────────────────────────────────

namespace {

const char *tag_refusal(uint8_t address) {
    if (address != 0x53 && address != 0x57) return "nobody at that address";
    if (opt.tag_absent) return "no tag fitted";
    if (!peripherals_powered()) return "tag has no power";
    if (opt.board == Board::V03 && now_us < rail_on_us + TAG_BOOT_US) return "tag still booting";
    if (now_us < tag_busy_until_us) return "tag busy with the last write";
    if (in_span(opt.rf_busy, now_us)) return "a phone has the tag";
    return nullptr;
}

const char *bus_fault() {
    if (!wire_begun) return "Wire.begin() was not called";
    if (!(sim_io.portb.PIN0CTRL.v & PORT_PULLUPEN_bm) ||
        !(sim_io.portb.PIN1CTRL.v & PORT_PULLUPEN_bm)) {
        return "no pull-ups on SCL and SDA";
    }
    return nullptr;
}

std::string hex_bytes(const uint8_t *data, size_t n) {
    std::string s;
    char part[4];
    for (size_t i = 0; i < n; i++) {
        std::snprintf(part, sizeof(part), i ? " %02x" : "%02x", data[i]);
        s += part;
    }
    return s;
}

int64_t byte_us() { return 9LL * 1000000 / (wire_hz ? wire_hz : 100000); }

}  // namespace

void TwoWire::begin() {
    model_call();
    if (!wire_begun) emit("i2c: on");
    wire_begun = true;
}

void TwoWire::end() {
    model_call();
    if (wire_begun) emit("i2c: off");
    wire_begun = false;
}

void TwoWire::setClock(uint32_t hz) {
    model_call();
    if (hz != wire_hz) emit("i2c: clock %u Hz", (unsigned)hz);
    wire_hz = hz;
}

void TwoWire::usePullups() {
    model_call();
    sim_io.portb.PIN0CTRL |= PORT_PULLUPEN_bm;
    sim_io.portb.PIN1CTRL |= PORT_PULLUPEN_bm;
}

void TwoWire::beginTransmission(uint8_t address) {
    model_call();
    wire_addr = address;
    wire_tx.clear();
}

size_t TwoWire::write(uint8_t byte) {
    wire_tx.push_back(byte);
    return 1;
}

uint8_t TwoWire::endTransmission(bool send_stop) {
    model_call();
    (void)send_stop;
    const std::string sent = hex_bytes(wire_tx.data(), wire_tx.size());
    if (const char *fault = bus_fault()) {
        emit("i2c write 0x%02x [%s]: failed, %s", wire_addr, sent.c_str(), fault);
        return 4;
    }
    if (const char *why = tag_refusal(wire_addr)) {
        advance(byte_us());
        emit("i2c write 0x%02x [%s]: no answer, %s", wire_addr, sent.c_str(), why);
        return 2;
    }
    advance(byte_us() * (int64_t)(1 + wire_tx.size()));
    if (wire_tx.size() >= 2) {
        tag_pointer = (uint16_t)((wire_tx[0] << 8) | wire_tx[1]);
        if (wire_tx.size() > 2 && wire_addr == 0x53) {
            for (size_t i = 2; i < wire_tx.size(); i++) {
                tag_mem[(tag_pointer + (i - 2)) % sizeof(tag_mem)] = wire_tx[i];
            }
            tag_written = true;
            tag_busy_until_us = now_us + TAG_WRITE_US;
        }
    }
    emit("i2c write 0x%02x [%s]: ok", wire_addr, sent.c_str());
    return 0;
}

uint8_t TwoWire::requestFrom(uint8_t address, uint8_t quantity) {
    model_call();
    wire_rx.clear();
    wire_rx_at = 0;
    if (const char *fault = bus_fault()) {
        emit("i2c read 0x%02x x%u: failed, %s", address, quantity, fault);
        return 0;
    }
    if (const char *why = tag_refusal(address)) {
        advance(byte_us());
        emit("i2c read 0x%02x x%u: no answer, %s", address, quantity, why);
        return 0;
    }
    advance(byte_us() * (int64_t)(1 + quantity));
    for (uint8_t i = 0; i < quantity; i++) {
        wire_rx.push_back(address == 0x53 ? tag_mem[(tag_pointer + i) % sizeof(tag_mem)] : 0);
    }
    emit("i2c read 0x%02x @0x%04x [%s]: ok", address, tag_pointer,
         hex_bytes(wire_rx.data(), wire_rx.size()).c_str());
    tag_pointer = (uint16_t)(tag_pointer + quantity);
    return quantity;
}

int TwoWire::available() { return (int)(wire_rx.size() - wire_rx_at); }

int TwoWire::read() {
    if (wire_rx_at >= wire_rx.size()) return -1;
    return wire_rx[wire_rx_at++];
}

// ── EEPROM ──────────────────────────────────────────────────────────────

uint8_t EEPROMClass::read(int address) {
    model_call();
    return eeprom[address & 0xFF];
}

void EEPROMClass::write(int address, uint8_t value) {
    model_call();
    eeprom[address & 0xFF] = value;
    advance(EEPROM_WRITE_US);
    emit("eeprom[%d] = 0x%02x", address & 0xFF, value);
}

void EEPROMClass::update(int address, uint8_t value) {
    if (eeprom[address & 0xFF] == value) {
        model_call();
        return;
    }
    write(address, value);
}

// ── Starting a run ──────────────────────────────────────────────────────

namespace {

[[noreturn]] void usage(const char *bad) {
    std::fprintf(stderr,
                 "sim: cannot use '%s'\n"
                 "usage: sim [--board v02|v03] [--virgin] [--counter N] [--tag-digit C]\n"
                 "           [--no-erratum] [--tag-absent] [--blow FROM:TO]... [--rf-busy FROM:TO]...\n"
                 "           [--tap AT]... [--touch FROM:TO]... [--eeprom ADDRESS=VALUE]...\n"
                 "           [--touch-finger COUNTS] [--adc-stalls-after-touch] [--led-peak]\n"
                 "           [--mic-startup-ms N] [--limit-ms N]\n"
                 "times are milliseconds since the coin went in\n",
                 bad);
    std::exit(64);
}

Span parse_span(const char *text) {
    char *end = nullptr;
    const long long from = std::strtoll(text, &end, 10);
    if (*end != ':') usage(text);
    const long long to = std::strtoll(end + 1, &end, 10);
    if (*end != '\0' || to <= from) usage(text);
    return Span(from * 1000, to * 1000);
}

void parse(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        const std::string a = argv[i];
        auto value = [&]() -> const char * {
            if (i + 1 >= argc) usage(argv[i]);
            return argv[++i];
        };
        if (a == "--board") {
            const std::string b = value();
            if (b == "v02") opt.board = Board::V02;
            else if (b == "v03") opt.board = Board::V03;
            else usage(b.c_str());
        } else if (a == "--virgin") opt.provisioned = false;
        else if (a == "--counter") opt.counter = (uint16_t)std::atoi(value());
        else if (a == "--tag-digit") opt.tag_digit = value()[0];
        else if (a == "--no-erratum") opt.erratum = false;
        else if (a == "--tag-absent") opt.tag_absent = true;
        else if (a == "--blow") opt.blows.push_back(parse_span(value()));
        else if (a == "--rf-busy") opt.rf_busy.push_back(parse_span(value()));
        else if (a == "--tap") opt.taps.push_back(std::atoll(value()) * 1000);
        else if (a == "--touch") opt.touches.push_back(parse_span(value()));
        else if (a == "--touch-finger") opt.touch_finger = std::atoi(value());
        else if (a == "--adc-stalls-after-touch") opt.adc_stalls_after_touch = true;
        else if (a == "--led-peak") opt.led_peak = true;
        else if (a == "--eeprom") {
            const char *text = value();
            char *end = nullptr;
            const long address = std::strtol(text, &end, 10);
            if (*end != '=' || address < 0 || address > 255) usage(text);
            const long byte = std::strtol(end + 1, &end, 10);
            if (*end != '\0' || byte < 0 || byte > 255) usage(text);
            opt.eeprom.push_back({(int)address, (int)byte});
        }
        else if (a == "--mic-startup-ms") opt.mic_startup_us = std::atoll(value()) * 1000;
        else if (a == "--limit-ms") opt.limit_us = std::atoll(value()) * 1000;
        else usage(argv[i]);
    }
}

void power_on() {
    std::memset((void *)&sim_io, 0, sizeof(sim_io));
    std::memset(reg_name, 0, sizeof(reg_name));
    name_port(sim_io.porta, "PORTA");
    name_port(sim_io.portb, "PORTB");
    name_port(sim_io.portc, "PORTC");
    name_adc(sim_io.adc0, "ADC0");
    name_adc(sim_io.adc1, "ADC1");
    name_rtc();
    adcs[0].regs = &sim_io.adc0;
    adcs[1].regs = &sim_io.adc1;

    // megaTinyCore's init() leaves ADC0 enabled for analogRead().
    sim_io.adc0.CTRLA.v = ADC_ENABLE_bm;
    std::memcpy(shadow, &sim_io, sizeof(shadow));
    for (int p = 0; p < 3; p++) {
        for (int bit = 0; bit < 8; bit++) pin_seen[p][bit] = pin_state(p, bit);
    }

    for (int i = 0; i < 10; i++) (&sim_sigrow.SERNUM0)[i] = (uint8_t)i;
    std::memset(eeprom, 0xFF, sizeof(eeprom));
    std::memset(tag_mem, 0x00, sizeof(tag_mem));

    if (opt.provisioned) {
        uint8_t sernum[10];
        for (int i = 0; i < 10; i++) sernum[i] = (uint8_t)i;
        char serial[CARD_SERIAL_LEN + 1];
        char token[CARD_TOKEN_LEN + 1];
        card_serial(sernum, serial);
        card_token(FIRMWARE_SECRET, serial, opt.counter, token);
        ndef_build(tag_mem, sizeof(tag_mem), serial, opt.counter, token, opt.tag_digit);
        tag_written = true;

        card_provision_t record;
        std::memset(&record, 0, sizeof(record));
        record.counter = opt.counter;
        card_provision_seal(&record);
        std::memcpy(eeprom, &record, sizeof(record));
    }
    for (const auto &byte : opt.eeprom) eeprom[byte.first] = (uint8_t)byte.second;
}

}  // namespace

int main(int argc, char **argv) {
    parse(argc, argv);
    power_on();
    emit("coin in: board %s, %s card", opt.board == Board::V03 ? "V0.3" : "V0.2",
         opt.provisioned ? "provisioned" : "virgin");
    try {
        setup();
        // A sketch that falls out of setup() into an empty loop() is a CPU
        // awake at full current until the cell is flat.
        for (int i = 0; i < 1000; i++) loop();
        finish("hung: awake, setup() returned and loop() does nothing");
    } catch (const SimEnd &) {
    }
    return 0;
}
