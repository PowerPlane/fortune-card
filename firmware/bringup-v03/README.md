# V0.3 bring-up

Five checks of the three things the V0.3_NFC_IE8T3 board adds: the switched
power rail (PC1), the tag's GPO line (PC2) and the touch pad (PC3). The card
answers on its own LEDs, so nothing needs attaching and no meter is needed.

It ran on the first V0.3 card on 2026-12-16 and all five passed: see
[Results](#results-first-card-2026-12-16) at the end. It also runs in the
simulator (`../sim`, `make test`), which checks the firmware against a model
of the board.

## Flash it

```bash
tools/build-hex.sh bringup-v03      # from the repo root; writes the hex to ~/Desktop
```

Then flash that hex the usual way. No card key is involved.

- It never writes to the tag.
- In EEPROM it writes one byte, the last one, to remember which test is
  next. The pond firmware keeps the card's record at the other end and
  ignores that byte, so flash `production-pond` afterwards as normal.

## Run it

**Put the coin in.** The first ducky LED blinks the number of the test, then
the test runs. **Pull the coin and put it back** for the next one. After the
fifth it starts again at the first.

Two rules hold for every test:

- **A steady bar is a measurement.** Count the lit groups, in the card's
  usual order: ducky 1, 2, 3, 4, great, little, uncertain, fire orange, fire red.
- **Blinking means the measurement could not be made.**

Results are dimmer than the show. The groups are lit one at a time, in turn,
too fast to see, so a full bar draws no more from the coin cell than one
group does. If the card ever restarts by itself and blinks the next test's
number, the cell sagged: note that down as a result too.

### 1 blink: the rail and the microphone (about 20 s)

Holds the rail low, checks the mic is dead, raises the rail and times how
long the mic takes to settle.

| You see | It means |
| --- | --- |
| A steady bar of n groups | The mic is steady within 2 × n ms of power. The pond firmware waits 20 ms; this is the real figure. |
| All nine blinking | 18 ms or slower, which is as far as the bar can count. The 20 ms wait has no margin left, or is too short: it needs raising either way. |
| Fire red blinking alone | The mic is alive with the rail held low: PC1 does not switch it. A V0.2 board does this. |
| Fire orange blinking alone | The rail is high and the mic reads nothing: R1, the PC1 joint, or the mic. |

### 2 blinks: the tag, through power cycles (about 20 s)

Reads one byte from the tag, then eight times over takes its power away for
50 ms, brings it back the way the pond firmware does, and reads again.

| You see | It means |
| --- | --- |
| All nine steady | The tag answered at power-up and after every cycle. |
| A bar with gaps | Each dark group is a power-up the tag did not answer after. ST's errata for this tag ([ES0617](https://www.st.com/resource/en/errata_sheet/es0617-st25dv04kc-st25dv16kc-and-st25dv64kc-device-limitations-stmicroelectronics.pdf)) describe a lock-up when its supply does not start from zero. |
| Fire red blinking alone | It never answered. |

### 3 blinks: a phone wakes the card, tag power off (until you pull the coin)

The card goes dark and into its deepest sleep, with the rail off. Bring a
phone to the antenna. Each time the card is woken it lights one more group
for a second and a half, then sleeps again. **Wait for the bar to go dark
before bringing the phone back**: nothing is listening while it is lit.

The [tag's datasheet](https://www.st.com/resource/en/datasheet/st25dv04kc.pdf) says it leaves the factory set to pulse this line
when a phone's field arrives, and that without its own power it cannot
signal the field leaving. So here, one phone should be one group.

| You see | It means |
| --- | --- |
| One more group each time the phone arrives | Tap to wake works, and costs nothing while asleep. |
| Dark, whatever the phone does | Run test 4. One known way to get here: a report on ST's forum of this line sitting low while the tag has no power, which would also mean the pull-up is feeding it the whole time. |
| Groups lighting with no phone near | The line is picking something up. Worth knowing before anything is built on it. |

### 4 blinks: the same, with the tag's power left on

Only matters if test 3 stayed dark. The bus lines to the tag are held high
here, as the pond firmware holds them whenever the tag has power.

**Expect two groups per phone in this one.** With its own power the tag also
pulses when the field goes away (same datasheet), so the bar steps once as
the phone arrives and, if the first group has gone dark by then, once more
as it leaves. The bar counts wake-ups, not phones.

| You see | It means |
| --- | --- |
| Works here, dark in test 3 | The tag needs its own power to signal. Tap to wake would then keep the rail up, about 0.2 mA for as long as the coin is in. |
| Dark in both | The line does not reach PC2, or this tag's setting is not the factory one. This sketch does not read the tag's settings; that would be the next thing to add. |

### 5 blinks: the touch pad (one minute)

The first ducky LED is lit for the whole minute. **Keep your fingers off
the card for the first second**: that is when it learns what "nothing"
reads. Then touch the pad.

Nobody has measured this pad, so which way a finger moves the reading is
part of the answer. If the reading rises, the bar grows from the duck's end
(ducky 2, 3, 4, ...). If it falls, the bar grows from the fire's end (fire
red, fire orange, uncertain, ...).

| You see | It means |
| --- | --- |
| The bar jumps when you touch and drops when you let go | The pad can be read this way. How many groups is how strong the signal is, and which end it grows from is the direction; a threshold can be set from both. |
| Only the first ducky LED, touched or not | This simple method does not see a finger on this pad. The chip's own touch controller, with Microchip's library, is the other route. |
| The bar flickers with nothing near it | The reading is noisy. Also worth knowing first. |
| Fire orange blinking alone | Reading the pad stopped the microphone. The pad borrows the mic's converter and has to hand it back running; this says it did not, and the pad must not be read during a show until that is fixed. |

## What to send back

One line per test is enough: "1: four groups. 2: all nine. 3: dark.
4: two per phone. 5: jumps to six from the duck's end." Each of those decides something:

- test 1 sets `RAIL_SETTLE_MS` in `production-pond/src/config.h`;
- test 2 says whether the rail can be trusted to bring the tag back;
- tests 3 and 4 say whether tap to wake is possible, and what it costs;
- test 5 says whether the pad is usable without Microchip's library.

## Results, first card, 2026-12-16

One card, one cell, room temperature, read from two phone videos frame by
frame. The sketch was built from commit 45e413e.

| Test | Seen | So |
| --- | --- | --- |
| 1 rail | A steady bar of four | The mic is steady within 8 ms of power. `RAIL_SETTLE_MS` stays at 20. |
| 2 tag | All nine steady, twice | The tag answered at power-up and after all eight power cycles. |
| 3 tap, tag unpowered | Five phone approaches, five wakes. Dark for 24 s before the first, and for 40 s on another run while the card was being handled | Tap to wake works with the rail off, so it costs nothing while the card sleeps. No false wakes. |
| 4 tap, tag powered | Six wakes, none without a phone, coming about twice as fast as in test 3 | Works too, and is not needed. The video cannot separate the field arriving from the field leaving, so "two per phone" is still the datasheet's word. |
| 5 touch | One to two groups with the card held by its edge. All nine from the front. Four to five from the back. Never fire orange blinking | The reading rises with a finger and the mic keeps running. Details below. |

Three more things the videos showed:

- **A locked Android phone wakes nothing**, in test 3 or 4. That is the
  phone: Android looks for tags [only while unlocked](https://developer.android.com/develop/connectivity/nfc/nfc).
  iPhones read with the screen on, [locked or not](https://developer.apple.com/documentation/corenfc/adding-support-for-background-tag-reading);
  none was tried.
- **The card restarted while counting, on three coin inserts out of
  eight.** The first video shows 3, 5 and 5 flashes for tests 2, 3 and 4:
  one or two flashes, a restart, then the full count. The order of the
  tests held, which is what saving the step late is for. Whether the cause
  is the cell bouncing in its holder or the cell dipping as the first LED
  comes on, a video cannot say. Count the flashes with that in mind.
- **A full bar never restarted the card.** Scanning one group at a time
  did its job.

The touch pad, in more detail. The bar adds a group for each 1/64 the
reading moves from rest and stops at nine:

- from the front the bar was pinned at nine, so the reading rose by at
  least 8/64 (12.5%). How much more, the bar cannot say;
- from the back, four to five groups, a rise of 3/64 to 4/64 (about 5 to 6%);
- a hand held close behind the card also read four to five groups (0:25 in
  the second video; whether a finger was resting on the back there, the
  video does not show). Holding the card by its edge read one to two.

So a front touch stands clear of everything else, and a back touch may not
stand clear of a hand holding the card. Before a threshold is chosen the
real numbers are needed, which means a version of test 5 that shows the
reading itself instead of a bar that tops out.

## Parts

- MCU: [ATtiny1616](https://ww1.microchip.com/downloads/aemDocuments/documents/MCU08/ProductDocuments/DataSheets/ATtiny1614-16-17-DataSheet-DS40002204A.pdf)
- Tag: [ST25DV04KC](https://www.st.com/resource/en/datasheet/st25dv04kc.pdf)
- Mic: LMA2718B381-OA7. No start-up time has been found for it, which is why test 1 exists.
