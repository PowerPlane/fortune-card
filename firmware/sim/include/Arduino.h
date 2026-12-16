// A pretend ATtiny1616 for running the card's firmware on a computer.
//
// The firmware is compiled unchanged against this header in place of
// megaTinyCore's. Every register it touches is a `Reg8` that reports reads
// and writes to the model in ../sim.cpp, which keeps a virtual clock and
// writes down what the firmware did: which pins it drove, what it said to
// the tag, when it slept.
//
// Only the parts of the chip this firmware uses are here. The register bit
// values are the ones in Microchip's iotn1616.h, because the trace prints
// raw register values and they should read the same as on the bench.

#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

struct Reg8;
struct Reg16;

namespace sim {
uint8_t  reg_read(Reg8 *r);
void     reg_write(Reg8 *r, uint8_t value);
uint16_t reg16_read(Reg16 *r);
}  // namespace sim

// One byte of I/O space. `v` is the stored value; megaTinyCore hands out
// `volatile uint8_t *` to PINnCTRL registers, so the model also checks for
// writes that went straight to `v`.
struct Reg8 {
    volatile uint8_t v;
    operator uint8_t() { return sim::reg_read(this); }
    Reg8 &operator=(uint8_t x) { sim::reg_write(this, x); return *this; }
    Reg8 &operator=(const Reg8 &) = delete;
    Reg8 &operator|=(uint8_t x) { sim::reg_write(this, (uint8_t)(sim::reg_read(this) | x)); return *this; }
    Reg8 &operator&=(uint8_t x) { sim::reg_write(this, (uint8_t)(sim::reg_read(this) & x)); return *this; }
    Reg8 &operator^=(uint8_t x) { sim::reg_write(this, (uint8_t)(sim::reg_read(this) ^ x)); return *this; }
};

struct Reg16 {
    volatile uint16_t v;
    operator uint16_t() { return sim::reg16_read(this); }
};

// ── Peripherals ─────────────────────────────────────────────────────────

struct PORT_t {
    Reg8 DIR, DIRSET, DIRCLR, DIRTGL;
    Reg8 OUT, OUTSET, OUTCLR, OUTTGL;
    Reg8 IN, INTFLAGS;
    Reg8 PIN0CTRL, PIN1CTRL, PIN2CTRL, PIN3CTRL;
    Reg8 PIN4CTRL, PIN5CTRL, PIN6CTRL, PIN7CTRL;
};

struct ADC_t {
    Reg8 CTRLA, CTRLB, CTRLC, CTRLD, CTRLE, SAMPCTRL;
    Reg8 MUXPOS, COMMAND, EVCTRL, INTCTRL, INTFLAGS, DBGCTRL, TEMP;
    Reg16 RES;
};

struct RTC_t {
    Reg8 CTRLA, STATUS, INTCTRL, INTFLAGS, TEMP, DBGCTRL, CLKSEL;
    Reg8 PITCTRLA, PITSTATUS, PITINTCTRL, PITINTFLAGS;
};

// Factory serial number: plain bytes, read-only on the chip.
struct SIGROW_t {
    uint8_t SERNUM0, SERNUM1, SERNUM2, SERNUM3, SERNUM4;
    uint8_t SERNUM5, SERNUM6, SERNUM7, SERNUM8, SERNUM9;
};

struct SimIO {
    PORT_t porta, portb, portc;
    ADC_t adc0, adc1;
    RTC_t rtc;
};

extern SimIO sim_io;
extern SIGROW_t sim_sigrow;

#define PORTA  (sim_io.porta)
#define PORTB  (sim_io.portb)
#define PORTC  (sim_io.portc)
#define ADC0   (sim_io.adc0)
#define ADC1   (sim_io.adc1)
#define RTC    (sim_io.rtc)
#define SIGROW (sim_sigrow)

// ── Bit values, as in iotn1616.h ────────────────────────────────────────

// PORT.PINnCTRL
constexpr uint8_t PORT_ISC_INTDISABLE_gc    = 0x00;
constexpr uint8_t PORT_ISC_BOTHEDGES_gc     = 0x01;
constexpr uint8_t PORT_ISC_RISING_gc        = 0x02;
constexpr uint8_t PORT_ISC_FALLING_gc       = 0x03;
constexpr uint8_t PORT_ISC_INPUT_DISABLE_gc = 0x04;
constexpr uint8_t PORT_ISC_LEVEL_gc         = 0x05;
constexpr uint8_t PORT_ISC_gm               = 0x07;
constexpr uint8_t PORT_PULLUPEN_bm          = 0x08;
constexpr uint8_t PORT_INVEN_bm             = 0x80;
constexpr uint8_t PIN0_bm = 0x01, PIN1_bm = 0x02, PIN2_bm = 0x04, PIN3_bm = 0x08;

// ADC
constexpr uint8_t ADC_ENABLE_bm        = 0x01;
constexpr uint8_t ADC_FREERUN_bm       = 0x02;
constexpr uint8_t ADC_RESSEL_10BIT_gc  = 0x00;
constexpr uint8_t ADC_RESSEL_8BIT_gc   = 0x04;
constexpr uint8_t ADC_RUNSTBY_bm       = 0x80;
constexpr uint8_t ADC_SAMPNUM_ACC1_gc  = 0x00;
constexpr uint8_t ADC_PRESC_DIV2_gc    = 0x00;
constexpr uint8_t ADC_PRESC_DIV4_gc    = 0x01;
constexpr uint8_t ADC_PRESC_DIV8_gc    = 0x02;
constexpr uint8_t ADC_PRESC_DIV16_gc   = 0x03;
constexpr uint8_t ADC_PRESC_DIV32_gc   = 0x04;
constexpr uint8_t ADC_PRESC_DIV64_gc   = 0x05;
constexpr uint8_t ADC_REFSEL_INTREF_gc = 0x00;
constexpr uint8_t ADC_REFSEL_VDDREF_gc = 0x10;
constexpr uint8_t ADC_SAMPCAP_bm       = 0x40;
constexpr uint8_t ADC_STCONV_bm        = 0x01;
constexpr uint8_t ADC_RESRDY_bm        = 0x01;
constexpr uint8_t ADC_MUXPOS_AIN6_gc   = 0x06;
constexpr uint8_t ADC_MUXPOS_AIN9_gc   = 0x09;
constexpr uint8_t ADC_MUXPOS_GND_gc    = 0x1F;

// RTC and its periodic interrupt timer
constexpr uint8_t RTC_RTCEN_bm            = 0x01;
constexpr uint8_t RTC_CTRLABUSY_bm        = 0x01;
constexpr uint8_t RTC_CNTBUSY_bm          = 0x02;
constexpr uint8_t RTC_CLKSEL_INT32K_gc    = 0x00;
constexpr uint8_t RTC_CLKSEL_INT1K_gc     = 0x01;
constexpr uint8_t RTC_PITEN_bm            = 0x01;
constexpr uint8_t RTC_PERIOD_gm           = 0x78;
constexpr uint8_t RTC_PERIOD_CYC1024_gc   = 0x48;
constexpr uint8_t RTC_PERIOD_CYC8192_gc   = 0x60;
constexpr uint8_t RTC_PERIOD_CYC16384_gc  = 0x68;
constexpr uint8_t RTC_PERIOD_CYC32768_gc  = 0x70;
constexpr uint8_t RTC_PI_bm               = 0x01;

// ── Pins ────────────────────────────────────────────────────────────────
//
// The number is port * 8 + bit. megaTinyCore numbers them differently, and
// nothing in the firmware depends on the numbers.

#define PIN_PA0 0
#define PIN_PA1 1
#define PIN_PA2 2
#define PIN_PA3 3
#define PIN_PA4 4
#define PIN_PA5 5
#define PIN_PA6 6
#define PIN_PA7 7
#define PIN_PB0 8
#define PIN_PB1 9
#define PIN_PB2 10
#define PIN_PB3 11
#define PIN_PB4 12
#define PIN_PB5 13
#define PIN_PC0 16
#define PIN_PC1 17
#define PIN_PC2 18
#define PIN_PC3 19
#define NOT_A_PIN 255

#define LOW  0
#define HIGH 1
#define INPUT        0
#define OUTPUT       1
#define INPUT_PULLUP 2

inline PORT_t *digitalPinToPortStruct(uint8_t pin) {
    switch (pin >> 3) {
        case 0: return &PORTA;
        case 1: return &PORTB;
        case 2: return &PORTC;
        default: return nullptr;
    }
}
inline uint8_t digitalPinToBitPosition(uint8_t pin) { return (uint8_t)(pin & 7); }
inline uint8_t digitalPinToBitMask(uint8_t pin) { return (uint8_t)(1u << (pin & 7)); }
inline volatile uint8_t *getPINnCTRLregister(PORT_t *port, uint8_t bit) {
    if (port == nullptr || bit > 7) return nullptr;
    return &((&port->PIN0CTRL) + bit)->v;
}

void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t value);
uint8_t digitalRead(uint8_t pin);

uint32_t millis();
uint32_t micros();
void delay(uint32_t ms);
void delayMicroseconds(uint16_t us);

// The sketch.
void setup();
void loop();
