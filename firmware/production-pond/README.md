# production-pond firmware

The firmware a pond card ships with. One binary runs on V0.2 and on
V0.3_NFC_IE8T3. Build it with `pio run -e production-pond` from `firmware/`.

## Layers

`src/` is sorted into folders, and a folder includes only from folders below
it. `main.cpp` sits on top and is the one place that decides what happens
when.

| Folder | Holds | May include |
| --- | --- | --- |
| `show/` | the walk, the lottery, the reveals, the flame | everything below |
| `triggers/` | things a person does to the card: blowing | `drivers/`, `board/` |
| `card/` | who this card is: its record, its key, its claim URL | `drivers/`, `board/` |
| `drivers/` | one chip or peripheral each: LEDs, PWM, mic, tag, sleep, random | `board/` |
| `board/` | the pins, and the power rail that differs between board revisions | nothing |

- `triggers/` and `card/` sit side by side and may not include each other. A
  trigger reports that a gesture happened; `main.cpp` decides what it means.
- `config.h` (timings and thresholds) and `fortune.h` (the four outcomes) are
  vocabulary for every layer, and include no project file themselves.
- Only `card/` may include `secrets.h`.
- Every include is written from `src/` and names its layer:
  `#include "drivers/leds.h"`.

These rules are tests, not a convention: `Layers` in `../sim/test_sim.py`
reads every `#include` line and fails on the first one that breaks them.

## Adding something

- **A new input** (a tap, a touch, a button): a pair of files in `triggers/`
  that answers "did it happen", and one line in `main.cpp` that says what it
  starts. Nothing in `show/` or `card/` changes.
- **A new board revision:** `board/pins.h` and `board/power.cpp`. If the
  drivers have to know which board they are on, the change is in the wrong
  layer.
- **A new animation:** `show/`. It may read a trigger, the way the walk
  watches for blows, but it never touches a register.

## Checking a change without a card

`../sim` compiles these same source files for your computer and runs the card
from coin-in to its final sleep, on a model of either board. `make test`
there takes a few seconds and compares every run with a recorded trace, so a
change that was meant to move files and nothing else can prove it. See
`../sim/README.md`.

## The card key

`src/secrets.h` holds the card key and is gitignored. Copy
`secrets.h.example` to compile; a card flashed with that placeholder cannot
join the pond. `../../tools/build-hex.sh` builds the hex from the real key once it is in place.
