# The card simulator

Runs the firmware's own `setup()` on a computer, against a model of the
board, and writes down everything it does. No card, no programmer. It builds
the pond firmware, the frozen production-nfc firmware and the V0.3 bring-up
sketch.

```bash
cd firmware/sim
make test          # build, then check every rule and every golden trace (about 20 s)
make record        # rewrite golden/*.trace from what the firmware does now
./build/pond/pond-f2 --board v03 --blow 3300:3600   # one run, trace on stdout
./build/v03/v03-f0 --board v03 --eeprom 255=3 --tap 3000   # bring-up test 3, a phone at 3 s
```

Run any of the binaries with `--help` for the full list of situations it
can stage. `build/probe/probe-f0` is not a
firmware: it is a few lines (`probe/`) that call the pond firmware's sleep
driver in an order no path through the show reaches, for the one test that
needs it.

Needs `make`, a C++17 compiler and Python 3. Nothing to install.

## What a trace looks like

```
     6413.668        +0.000  i2c write 0x53 [00 23 33]: ok
    21121.532    +14700.424  leds bank6=8278.482ms (27668 changes, 9913f343)
   321121.532   +300000.000  sleep power-down: woke on the PIT x300, 300000.000 ms asleep
```

Milliseconds since the coin went in, milliseconds since the line above, and
what happened. LED flicker is folded: one `leds` line says how long each bank
was lit since the last one and carries a hash of every change. The run ends
with the pins as the card left them, anything that would still draw current
(`leak:` lines), the URL on the tag and the first bytes of EEPROM.

## Two jobs

**Proving a tidy-up changed nothing.** `golden/` holds the trace of fourteen
situations on each board: every fortune, a first boot, a claim, a phone in the
way. Moving code between files must leave them identical. When behaviour is
meant to change, `make record` and read the `git diff` of `golden/`: it lists
everything the card now does differently.

**Writing a board's rules down as tests.** "The tag has no power until PC1 is
driven high" is a line in `test_sim.py` that fails until the firmware obeys it.

## What is modelled

| Part | Model | Source |
|---|---|---|
| Board V0.2 | Mic and tag always powered. PC1, PC2, PC3 go nowhere. | KiCad nets |
| Board V0.3 | Mic and tag powered only while PC1 is driven high. Tag GPO on PC2. Touch pad on PC3. | KiCad nets, `hardware/V0.3_NFC_IE8T3` |
| Tap | `--tap` is a phone's field arriving: PC2 pulses low for 0.19 ms. It is seen only if a tag is fitted, the pin has a pull-up and senses a falling edge, and it can end a power-down sleep. The pulse arrives whether or not the tag has power. | [ST25DV04KC datasheet](https://www.st.com/resource/en/datasheet/st25dv04kc.pdf), GPO field change and its factory setting. Not modelled: the second pulse a powered tag gives when the field leaves. Bring-up tests 3 and 4 check all of it |
| Touch pad | A reading counts only if the ADC converted ground first and the pad was driven high and let go. `--touch` adds a finger, worth `--touch-finger` counts (negative for a finger that lowers the reading). | The numbers are invented. The model checks the order of the steps, not what a finger is worth |
| LEDs | Folded into `leds` lines. `--led-peak` adds, at the end, the most groups ever lit at the same moment. | No current or cell voltage is modelled |
| A fault to order | `--adc-stalls-after-touch`: after a touch reading, the microphone's conversions do not start again. | Nobody has seen this; it is there so the bring-up sketch can be shown to report it |
| Tag | Answers I2C only when powered, booted (1 ms), not mid-write (5 ms), and no phone has it. | [ST25DV04KC datasheet](https://www.st.com/resource/en/datasheet/st25dv04kc.pdf) |
| Mic | A bias level with a little noise; `--blow` adds a loud stretch. Reads 0 without power, ramps up after power-on. | Start-up time is modelled as 5 ms. The first V0.3 card measured steady within 8 ms (bring-up test 1, 2026-12-16) |
| Sleep | Power-down ends on a PIT tick or an armed pin edge; with neither, the run ends "asleep for good". | [ATtiny1616 datasheet](https://ww1.microchip.com/downloads/aemDocuments/documents/MCU08/ProductDocuments/DataSheets/ATtiny1614-16-17-DataSheet-DS40002204A.pdf) |
| RTC fault | Once the PIT runs with the RTC disabled, `RTC.STATUS` reads busy forever. | [megaTinyCore errata notes](https://github.com/SpenceKonde/megaTinyCore/blob/master/megaavr/extras/Errata.md); a hypothesis, see `docs/power-drain.md`. `--no-erratum` turns it off. |

## What it cannot tell you

- **Timing below a millisecond.** The clock moves on delays, sleeps, I2C
  traffic and ADC polls. A software-PWM period is 1.0 ms here and about
  1.5 ms on a card.
- **Current.** It lists what is left switched on, not microamps.
- **Whether the model is right.** A passing test means the firmware obeys the
  rule as written here. The bench is still the proof.
- **EEPROM addresses.** The provisioning record is padded on a computer
  (8 bytes) and packed on the chip (6), so `eeprom[n]` lines are off by the
  padding. The contents are the same.

## The card key

The simulator signs with the published test key from
`lib/card-identity/card-identity.json`. The Makefile compiles a copy of the
firmware that leaves the real `secrets.h` behind, so nothing derived from the
real key can reach a trace. Never flash anything built here.
