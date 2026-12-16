# Phase 4: scoping notes for the open slots

Date: 2026-12-16. Follows `2026-12-10-pond-firmware-cleanup-design.md`.

**Status: notes only.** Nothing in this file is built, and nothing in it is
approved. Phases 0 to 3 left five documented, empty slots. This file says,
for each one, what exists today, what filling it would take, which earlier
promises it would touch, and what David has to decide first.

The five slots:

| # | Slot | Where it is in the code today |
| --- | --- | --- |
| 1 | Play id | The server already reads an optional `&n=`. No firmware writes one. |
| 2 | Tap (PC2) and touch (PC3) | `firmware/production-pond/src/triggers/tap.h`, `touch.h`. Called by nothing. |
| 3 | Feed the duck | No code. A flow would be a new file in `pond/src/client/flows/`. |
| 4 | Land around the pond | `engine/world.ts` (world shape) and the draw list in `engine/pond-view.ts`. |
| 5 | Spencer's personal pond | `pond/src/worker/scope.ts`. The pond itself is built in the collab repo. |

## The short version

- **Nothing here blocks the Insert Coin launch.** Every slot is an addition.
- **Land** is the only slot that is web only: no hardware, no schema, no card
  change. Its cost is art and David's eye, not engineering risk.
- **Feed the duck** is a second product flow, not a variation. It needs the
  tap trigger, a play id, V0.3 cards, a firmware mode, a new web flow, and a
  decision about what a duck is before it has a fortune. On an iPhone the
  page cannot hear a tap, so each tap is a fresh page load.
- **The play id** is half built already (server and tables). The open choice
  is whether it is signed, and that choice touches the card URL promise.
- **Tap** is proven on the bench and ready to bind. **Touch** works but has
  no threshold, and cannot wake a sleeping card the way tap can.
- **The personal pond** already exists in
  `Dav1dyang/fortune-card-spencer-collab`. Its firmware is the code from
  before the sleep fix, so it still has the 3 to 4 mA hang.

What depends on what:

| To build | Needs first |
| --- | --- |
| Land | Nothing |
| Tap with a meaning | A decision on the meaning. A microamp reading of the card asleep. |
| Touch with a meaning | A measured threshold (more cards, a raw-number bring-up test) |
| Play id | A decision: unsigned or signed |
| Feed the duck | Tap, play id, V0.3 cards, and the answers in section 3 |
| Personal pond in this repo | Play id, a schema change, and Spencer |

---

## 1. The play id

Two other slots lean on this one, so it comes first.

### Today

The tag holds one URL, 68 bytes, written by the card itself
(`firmware/lib/card-identity/ndef_record.h`):

```
https://ducky.davidyang.work/?d=<digit>&c=<serial>&g=<counter>&t=<token>
```

- `d` is the fortune, 1 to 4, or 0 for none. It is the one byte patched per
  show, and it goes back to 0 after 300 seconds (`NDEF_EXPIRY_SECONDS`).
- `c` is the card serial. `g` is the claim counter, which moves only on the
  four-blow gesture. `t` is SipHash-2-4 over serial and counter with the
  card key, cut to 40 bits.
- **The digit is not signed.** The token covers the serial and the counter
  and nothing else (`pond/src/card/identity.ts`, `cardToken`).

Nothing in that URL changes between one show and the next show of the same
fortune. So for the 300 seconds a fortune is live, the URL can be opened by
more than one phone, and each one gets its own session and its own duck.
What limits it today is counting, not proof: 60 sessions per card per day
and 10 per browser per day (`pond/src/worker/limits.ts`), and a browser
that already holds a live session is not given a second one
(`mintFromQuery` in `pond/src/worker/index.ts`).

The server half of a play id is already there:

- `mintFromQuery` reads `&n=` (up to 32 safe characters) and passes it on.
- `mintSession` inserts it into `nonces`, whose primary key is
  `(card_id, nonce)`. A second session for the same card and nonce fails.
- `sessions.nonce` stores it. The daily cron sweeps old nonces.
- Both tables are in `schema/0001_init.sql`, so they are in production now.

What is missing is a card that writes one.

### Options

**A. Unsigned nonce.** The card appends `&n=` and a few random characters,
new for every show.

- Card: the record grows, so cards already provisioned must rewrite it once.
  The card's provisioning record carries a version byte (`0x01` today) that
  can mark which layout a card holds. Each show writes a few more bytes at
  about 6 ms each.
- Server: nothing. It works as written.
- Stops: one show being turned into two ducks by two phones.
- Does not stop: someone editing the URL by hand. They can already edit `d`.
- Promises: the URL gains a field. The card key and the token are unchanged.
  Cards on today's firmware send no `n` and keep working.

**B. Signed play counter.** A second counter in the card's EEPROM, moved on
every show, and covered by the token along with the fortune digit.

- Card: a second version of the token (serial, claim counter, play counter,
  digit). `card_identity.c` and `identity.ts` both change, with new test
  vectors. One EEPROM write per show; the endurance figure needs checking in
  the [ATtiny1616 datasheet](https://ww1.microchip.com/downloads/en/DeviceDoc/ATtiny1614-16-17-DataSheet-DS40002204A.pdf).
  The tag itself is rated for 1 million write cycles at 25 °C
  ([ST25DV04KC, ST product page](https://www.st.com/en/nfc/st25dv04kc.html)).
  Rewriting counter and token is 14 bytes, about 84 ms, the same as arming
  a claim today.
- Server: must accept both token versions. To refuse an old copied URL for
  good it needs the highest play counter seen per card, which is a new
  column on `cards`. That is a schema change.
- Stops: replay, and for the first time, a fortune typed into the URL.
- Promises: touches both "card URL unchanged" and "no schema change". The
  key value stays the same; what it signs changes.

**C. Leave it.** Today's limits are enough for a pond where a duck costs
nothing and wins nothing.

### Recommendation

C until a feature needs it, then A. A is small, needs no schema change and
keeps every flashed card working. B is only worth its cost if a play ever
carries value that is worth forging: a prize, or the personal pond's journal
being treated as a true record.

### For David

1. Does anything planned give a duck or a fortune real value (a prize, a
   count that matters)? If not, B is not worth it.

---

## 2. Tap (PC2) and touch (PC3)

### Today

Both are built as inputs and bound to nothing. David's answer on 2026-12-10
was that their meaning is "not defined yet", so they were made easy to use
later.

| | Tap | Touch |
| --- | --- | --- |
| Code | `tap_arm()`, `tap_disarm()`, `tap_seen()` | `touch_read_raw()` |
| Can wake a sleeping card | Yes: `sleep_prepare()`, then `sleep_until(tap_seen)` | No |
| Bench, first V0.3 card | 5 phone approaches, 5 wakes, no false wakes, tag unpowered | Reading rises with a finger. Front at least 8/64 above rest, back 3/64 to 4/64 |
| Not known | Microamps while waiting. What the pull-up feeds into an unpowered tag | A threshold. Behaviour across cards, pockets, metal tables |
| On V0.2 | Never seen. The pin reaches nothing | Reads the bare pin. Meaningless |

Parts: [ATtiny1616](https://ww1.microchip.com/downloads/en/DeviceDoc/ATtiny1614-16-17-DataSheet-DS40002204A.pdf),
[ST25DV04KC](https://cdn.sparkfun.com/assets/f/5/4/e/d/st25dv04kc-2450072.pdf).
The full bench table is in `firmware/bringup-v03/README.md`.

### Binding a tap

The layer rule puts the decision in `main.cpp` and nowhere else. The shape:

1. Call `tap_arm()` before a phone can arrive. A pulse already under way
   when it is armed is missed.
2. Where the card would sleep for good (`sleep_forever()` at the end of
   `clear_and_sleep`), call `sleep_prepare()` and `sleep_until(tap_seen)`
   instead.
3. On waking, do the thing.

Four facts any tap behaviour has to respect:

- **Wait with the tag's power off.** Powered, the tag pulses when the phone
  leaves as well as when it arrives, so one phone reads as two taps.
  Unpowered, it pulses once, and the bench showed that is enough to wake.
- **The phone that woke the card is sitting on the antenna.** A phone's
  field wins over the card's own writes to the tag, so the card cannot
  count on writing anything while that phone is there. Writes belong after
  the phone has gone, with the retries the firmware already has.
- **A locked Android phone does nothing.** Android looks for tags only while
  unlocked. An iPhone XS or later reads with the screen on, and asks for an
  unlock if locked
  ([Apple, background tag reading](https://developer.apple.com/documentation/corenfc/adding-support-for-background-tag-reading)).
  An iPhone has not been tried on this card.
- **V0.2 must fall back.** The same binary runs on both boards, and on V0.2
  a tap never comes. Anything that waits for a tap needs a way out that does
  not depend on one.

"Leave the coin in and tap whenever" is a battery claim, and the meter used
so far cannot read below 1 mA. `docs/power-drain.md` estimates about 0.2 mA
asleep on V0.2, where the mic and tag stay powered, which is a flat cell in
about six and a half weeks. V0.3 switches them off and should be far lower,
but that has not been measured. The claim needs a microamp reading of the
card asleep with the tap armed before it is made to anyone.

### Binding a touch

Touch is not ready to bind. In order:

1. A variant of bring-up test 5 that shows the raw number, not a bar that
   tops out. This was noted after the bench run and not asked for.
2. Readings from several cards: finger on the front, finger on the back,
   hand near, in a pocket, on a wood table, on a metal one.
3. A threshold with margin, and a second lower one for release.

Touch needs the ADC, so the CPU must be awake to read it. It can be read
during a show. In the 300-second window the card is in a timed sleep, and
reading there means waking on a schedule to look, which costs power that
has not been measured. The chip's own touch controller could wake it, but
needs Microchip's closed library.

### What they could mean

Listed so the choices are visible, not to pick one:

- Tap: start a show with the coin already in (this is feed the duck).
- Touch: replay the last reveal. Start a show without pulling the coin. A
  quiet way to claim a card where blowing is awkward.

### Costs

- Flash: `production-pond` is 11,187 of 16,384 bytes (at `519a064`). The
  whole bring-up sketch, with both triggers and five tests, is 4,953, so the
  triggers are small. Their size alone was not measured.
- Tests: a bound trigger needs new situations in `firmware/sim` (14 recorded
  today, on 2 boards). The simulator already has `--touch-finger`.

### For David

2. Is there a meaning for tap or touch you want independent of feed the
   duck? If not, both stay unbound until section 3 is decided.
3. Can you borrow or buy a meter that reads microamps? The sleep current
   and the tap pull-up question both wait on it.

---

## 3. Feed the duck

### What David said (2026-12-10)

> I'm also thinking about potentially having the other design to A/B test
> this, to have the phone trying to feed the duck. So if the duck come by in
> front of your phone, and then you got the duck, then you can tap and then
> lead the duck to show you what's the luck of the day, and then get the
> duck back from the card after for another tap. But that's for scoping for
> a potential redesign and the interactions.

### How these notes read it

1. On the phone, a duck swims up and you catch it.
2. You tap the card. The duck "goes into" the card.
3. The card runs its show and lands on a fortune: the luck of the day.
4. You tap again. The duck comes back to the phone with that fortune.
5. Later you can do it again.

Today runs the other way round: the coin starts the show, the card decides,
and one tap at the end collects the result.

### What the platform allows

- **A web page cannot hear a tap on an iPhone.** Web NFC exists in Chrome on
  Android only. Safari, Firefox and Samsung Internet do not have it
  ([caniuse](https://caniuse.com/webnfc),
  [Chrome docs](https://developer.chrome.com/docs/capabilities/nfc)).
  So on every phone the tap is handled by the phone itself: it reads the
  tag's URL and opens it. On an iPhone that is a pop-up the person has to
  press first.
- **So each tap is a fresh page load**, not an event inside the pond. Step 2
  is a load of `/?d=0&c=…` and step 4 is a load of `/?d=N&c=…`. What ties
  them together has to be remembered between loads, in the browser or on the
  server. The page can animate the hand-over after it loads. It cannot react
  at the instant of contact.
- **The server already recognises step 2.** A signed URL with no fortune
  registers the card and is told apart from a typed one
  (`ensureCard`, called from `mintFromQuery`).
- **The card can be woken by step 2**, on V0.3, per section 2.
- **The card cannot write the fortune while the phone is on it.** This fits
  the idea: the show runs after the phone lifts, and the write lands before
  it comes back.
- **Not known:** whether an iPhone shows its pop-up again for the same card
  seconds after the first tap. Apple's page says it appears "each time it
  reads a new tag". That needs trying with a real phone before the two-tap
  rhythm is designed around it.

### What each layer would need

**Card firmware**

- A second way through `main.cpp`: coin in, then wait asleep for a tap, then
  the show. Today the coin going in is the start.
- After the 300 seconds, go back to waiting for the next tap in place of
  sleeping for good. That is what makes "another tap" possible, and it is
  the battery question from section 2.
- A fallback for V0.2, which never sees a tap. The firmware cannot tell the
  boards apart today. Either two builds, or a probe (cut the tag's power and
  see whether it still answers). The probe is an idea, not a tested one.
- A decision on whether four blows (claim the card) and blowing out the fire
  still work the same way inside a tap-started show.

**Card URL**

- A play id (section 1), so that the fortune from one show is collected
  once.
- Possibly a marker that says which kind of card is talking, so the server
  can pick the flow.

**Server**

- A browser holding a live session is not given another for 30 minutes,
  whether or not its duck has been released. "Another tap" inside that time
  gets nothing today. With a play id the rule can become one session per
  play.
- Which flow a visit gets. The page is handed a small block naming the view
  (`pondShell` in `pond/src/worker/shell.ts`). A flow name would be one more
  field in it.

**Database**

- A duck row requires a fortune (`ducks.fortune` is `NOT NULL`, 0 to 3), and
  a duck is created at release, after its fortune is known. A duck you catch
  before it has a fortune, or one duck that collects a new fortune each day,
  does not fit that row. See question 4. One of the answers needs a new
  table.

**Client**

- A new flow in `flows/`. The layer rule already lets a flow use the engine,
  the UI and the core, and stops the reverse.
- "Catch a duck" as a gesture on the water. Today a tap on a duck opens its
  card.
- Something that remembers, between the two page loads, that a duck is out
  at the card.

### About the A/B

Two things said earlier need correcting or sharpening.

- The 2026-12-10 preview said the flow would be "picked by the server so no
  reflash". That holds for the web half only. Whether a card waits for a tap
  or starts on the coin is decided by its firmware. So the arm of the
  experiment is the card: some cards flashed one way, some the other. The
  alternative is one firmware that does both (coin starts a show, a later
  tap starts another) with the web presenting them differently.
- Nothing is recorded today that could compare the two. Sessions are swept
  daily and there is no analytics. Counting needs either custom events in
  Vercel Web Analytics or a small table, and the table is a schema change.
- With about a hundred cards this will not be statistics. It will be
  watching people use each kind at an event, and that may be the better
  test anyway.

### The cheapest way to feel it

A throwaway firmware build that waits for a tap and then runs today's show,
with the web untouched. Tap, watch the LEDs, tap again, and the existing
arrival opens. That answers "does tapping first feel better" with no web
work, no schema change and no play id. It needs a go-ahead to flash the
V0.3 card, and it is a spike: it would not be merged.

### Assessment

This is a redesign, not a feature. Done properly it is firmware, web, a
schema decision and bench time, and it only runs on V0.3. It serves the
Insert Coin launch only if it ships with it. Building it before launch puts
the launch at risk for an experiment. The spike above is a day's question;
the full flow is weeks.

### For David

4. Whose duck is it? (a) A new visitor catches a wild duck, which becomes
   theirs with its first fortune. (b) Someone who already has a duck brings
   it to the card for a new luck of the day, many times. (c) Both. This
   decides the database question.
5. With the coin in, does the card still start a show by itself, or wait
   for the tap?
6. What would make one design "win"? More ducks released, more return
   visits, or what you see people do at a table?
7. Do you want the spike now, after launch, or not at all?

---

## 4. Land around the pond

### Today

- The pond is a square that wraps. Swim off one side and arrive on the
  other. `engine/world.ts` holds that in four functions (`worldSide`,
  `duckSpread`, `wrapDelta`, `wrap`), called 55 times across the camera,
  the view and duck placement.
- Wrapping is camera rule 2, and `docs/pond/POND-CAMERA.md` is blunt about
  why: clamping at an edge caused most of the camera bugs in this project.
- Drawing is a list, bottom first: water, shadows, ducks, effects
  (`PondView.layers`). The comment there names the place for scenery:
  between water and shadows.
- Ducks are placed inside a centred square that grows with the population
  (`duckSpread`: 238 sprite pixels across for 49 ducks). The world is never
  smaller than 2.4 screens, and the rest is open water.
- Ducks then wander on a meandering heading. No force was found that keeps
  them inside that square.
- All art is pixel data in code (`engine/sprites.ts`), three flat colours,
  made from David's SVGs with `tools/pixelize.html`. The water is dithered.
- `POND-CAMERA.md` lists scenery under "deliberately not built": "No beach,
  no reeds, no houses. Later, maybe."

### Three shapes it could take

**A. Things in the water.** Islands, reeds, lily pads, rocks, on the pond as
it is.

- Needs: a scenery layer, and a rule that ducks steer round things.
- Camera: untouched.
- Limit: it is not land around the pond. There is still no shore.

**B. A lake with a shore, in a world that still wraps.** The world square
becomes a lake in the middle with land around it. Pan across the land and
you arrive back at the same lake from the other side.

- Needs: a scenery layer for the land and the shoreline; a force that keeps
  ducks in the lake; a rule for how big the lake is against the screen; the
  whistle, the bump and the falling-in animation checked at the shore.
- Camera: untouched. Rule 2 stands.
- Odd: the same pond comes round again past the land. It does today past
  the water, and nobody has minded.

**C. A real edge.** A pond that stops, in a world that does not wrap. This
is the "second world shape" the code comments describe.

- Needs: a second set of the four world functions, chosen per pond, and
  then every camera rule tested again against an edge.
- Camera: either it clamps at the edge, which is the thing that caused the
  bugs, or the land goes on for ever and the camera stays free.
- Gain over B: panning away never brings the pond back.

### Recommendation

B. On screen it reads as land around the pond, and it leaves the camera
alone. C buys one thing, that the pond does not repeat, at the price of
reopening the part of the code with the worst history.

### What it costs whichever shape

- **Art first.** Grass, shore, maybe reeds, in the pond's style. The code
  can only be sized once there is a picture of what it should look like.
- **The check changes.** Phase 2 was held to 33 screenshots identical to
  `main`. Land changes all of them on purpose, so the check becomes David
  looking at a new set, plus new tests for "no duck on the land".
- **One number to choose.** With 49 ducks the population square is smaller
  than a phone screen. If the lake is exactly that square it is a puddle in
  a field. The lake needs its own size rule.
- No schema change, no card change, no server change.

### For David

8. Which shape: A, B or C?
9. Will you draw the land, or should a first pass be generated in code for
   you to react to?
10. Should the lake fill most of the screen when the pond opens, or sit
    small with land visible all round?

---

## 5. Spencer's personal pond

### Today

It is built, in its own repo: `Dav1dyang/fortune-card-spencer-collab`, last
commit `9c84127` (2026-11-29). From its README and design note
(`internal-docs/2026-08-27-personal-pond-and-internet-sculptures.md`):

- Each browser has a private pond of its own fortunes. The pond is found by
  the `pond_v` cookie, whose hash is stored in a new column, `ducks.visitor`
  (`pond/schema/0003_personal_pond.sql`).
- The visitor flow has no names, contact sharing, bumping, reporting,
  speech, keeper offers or public links.
- It is its own deployment with its own card key. Its host is not chosen,
  and its README says not to flash cards until it is.
- Its design note asks for the same play id as section 1, and plans one
  recovery link per pond.

Compared against this repo on 2026-12-16:

- **Its `firmware/production-pond` is the code from before Phase 3.** Every
  file matches `fortune-card` at `773ed9d` byte for byte, apart from one
  comment in `pins.h`. So it has the sleep hang (3 to 4 mA after great and
  little luck), no rail driver and no layers.
- Its `firmware/lib/card-identity` matches this repo's today, exactly.
- Its pond was forked before Phases 1 and 2 of this cleanup, so neither the
  state fixes nor the layers are in it.
- Its schematic has no `MIC_NFC_PWR` net, so its board looks like the V0.2
  arrangement. The board was not traced further than that.

In this repo, "which pond" is one value, `PondScope`, with one member,
`public`. `listPond` switches on it, and a second member stops the build at
each place that must say what it means (`pond/src/worker/scope.ts`).

### Ways to live with two ponds

**A. Two repos, port by hand.** As now. The collab README has a recipe for
pulling fixes. It still works for `firmware/lib`, `pond/src/card` and
`pond/src/flasher`, which did not move. It no longer works as a plain
cherry-pick for the pond firmware or the client, because Phases 2 and 3
moved those files into layer folders.

**B. One codebase, two deployments.** This repo's pond gains a `personal`
scope chosen per deployment. The collab repo keeps its board, its name, its
Vercel project, its database and its key. Needs the `ducks.visitor` column
here (a schema change, additive), the second `PondScope` member, route
groups switched off per scope, and the personal flow in `flows/`. This is
building the personal pond in this repo, which David said not to do.

**C. Rebase the collab onto this repo's `main`.** One large merge, done
once by whoever owns the collab, then back to A.

### Recommendation

Nothing in this repo. The seam is in place and costs nothing to leave.

One thing in the collab repo is worth doing soon and is small: carry the
sleep fix across before any collab card is flashed, because a card that
hangs at 3 to 4 mA flattens its cell in days. That is work in Spencer's
repo, so it needs David's word and probably Spencer's.

### For David

11. Is the collab going to stay a separate codebase (A), or do you and
    Spencer want it to follow this repo (B or C)?
12. Should the sleep fix be carried into the collab repo now?

---

## What these notes did not check

- An iPhone on this card: whether it reads, and whether a second tap on the
  same card brings the pop-up back.
- Microamps asleep, with or without the tap armed.
- EEPROM endurance on the ATtiny1616, for a counter written every show.
- The collab board beyond one net name, and whether the collab pond's tests
  pass today.
- Vercel Web Analytics limits on the current plan.
- How the bump, the whistle and the falling-in animation behave at a shore.
  They were read, not tried.

## Unchanged by this file

No code, schema, card URL, card key or deployment is changed by these
notes. The decisions left open in the design doc are still open: the
newest-200 limit, the `fires` and `says` sweep, read-back of tag writes,
the millis timer, and the sleep fix on a V0.2 card.
