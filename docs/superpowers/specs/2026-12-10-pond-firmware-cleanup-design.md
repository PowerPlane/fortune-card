# Pond and firmware cleanup: design

Date: 2026-12-10. Approved by David in the project thread (final preview plus
"Start Phases 0 and 1"). This is the short design record. Phases 0 and 1 are
planned in detail here; Phases 2 to 4 get their own task lists when they start.

## Intent

The pond web app and the card firmware both work, and both grew one fix at a
time. Before the V0.3 board arrives, make them clean, layered and easy to
extend, without changing what a visitor sees or losing anything in the
production database.

## Goals

- Fix every broken state, edge case and transition found in the audit.
- Reorganize code into reusable layers so later features are additions, not
  rewrites.
- One firmware binary for V0.2 and V0.3 boards.
- Leave documented, unbuilt slots for: phone tap (PC2), touch pad (PC3), land
  around the pond, a "feed the duck" A/B flow, and Spencer's personal pond.

## Non-goals

- No visual redesign. Only broken states, copy and transitions change.
- No schema change. `pond/schema/0001_init.sql` stays the frozen contract.
- Not building the personal pond, feed the duck, land, tap or touch behaviour.
- No production deploy by Claude. David reviews each PR and deploys.

## Anti-goals (a failure even if the code works)

- Any production row lost or changed by this work.
- A flashed card that stops verifying (card URL or card key changed).
- A screen that looks or behaves differently where nothing was broken.
- Row cleanup (for example sweeping `fires` or `says`) added without asking.

## Constraints

- `firmware/production-pond/src/secrets.h` is gitignored and never committed.
  No new card key is ever generated.
- Env values (`TURSO_URL`, `TURSO_TOKEN`, `CARD_SECRET`, `SESSION_SECRET`,
  `CRON_SECRET`, `ADMIN_PASSWORD`) are never read, decrypted or printed.
- `public/*.js` is committed and must match `npm run build:client` byte for
  byte. There is no `build` script and no build at deploy.
- Vercel Hobby: daily cron only. Turso free plan.
- V0.3: PC1 (`MIC_NFC_PWR`) must be driven HIGH when on and driven LOW for
  over 1 ms to cut power, never left floating (ST errata ES0617 1.1.1).
- The sleep fix on `claude/sweet-noether-g11mp1` is only syntax-checked. It
  needs a bench test before it is trusted.

## Approaches considered

1. **Fix states in place, then layer (chosen).** Phase 1 fixes bugs with tests
   in the current file layout. Phase 2 moves code into layers with behaviour
   held constant and checked against screenshots. Each PR is either a
   behaviour change or a move, never both, so each is easy to review.
2. **Layer first, then fix.** Cleaner end state sooner, but the bug fixes
   would land on top of a large move and be hard to verify, and broken states
   stay in production longer.
3. **Rewrite the client around a framework or state machine library.** The
   most "designed" option and the riskiest: the canvas client is tuned by
   hand, has 479 passing tests, and the constraint is that nothing visible
   changes. Rejected.

## Target layers

Solid items exist today. Items marked (slot) are documented seams, not built.

**Card firmware** (`firmware/production-pond`)

| Layer | Holds |
| --- | --- |
| Show | walk, lottery, reveals |
| Triggers | coin, blow; tap PC2 (slot), touch PC3 (slot) |
| Drivers | LEDs, mic, NFC, sleep |
| Board | pins and power per revision: V0.2, V0.3 |

`production` and `production-nfc` are frozen except for the sleep fix.

**Shared contract** (`firmware/lib/card-identity` in C, `pond/src/card` in TS)

Card URL: fortune digit, card serial, claim counter, signature. Reserved:
play id (slot), for a per-play nonce that feed the duck and the personal
pond both need.

**Pond web** (`pond/`)

| Layer | Holds |
| --- | --- |
| Flows | classic (today); feed the duck (slot), chosen server-side |
| UI | sheets, dialogs, copy; one overlay manager for scrim, focus, Escape |
| Engine | water, ducks, effects; scenery layer (slot); world shape (wrap today, shore later) |
| Server | routes by domain, sessions; pond scope argument (slot) |
| Data | Turso, schema unchanged |

The pond world is a wrapping torus today (`camera.ts`: `wrap`, `wrapDelta`).
Land needs an edge, so "world shape" becomes its own module in Phase 2 and
drawing becomes an ordered layer list: water, scenery, ripples, ducks, effects.

### Pond web, as built in Phase 2

Client (`pond/src/client/`). A file may import its own layer or one below,
never one above; `pond/test/layers.test.ts` fails the build otherwise.

| Layer | Folder | Holds |
| --- | --- | --- |
| Flows | `flows/` | pond screen, arrival, pond bar, release, studio, my duck, keeper |
| UI | `ui/` | overlay, sheets, duck card, notices, say bubbles, whistle, zoom buttons, duck list, all copy |
| Engine | `engine/` | world shape, camera, pond view, duck placement, sprites, particles, gestures |
| Core | `core/` | types, API client, codecs, polling. No DOM. |

`main.ts` and `admin.ts` sit above all four and only start things.

Server (`pond/src/worker/`). `index.ts` adds the security headers and the
visitor cookie, then tries each route group in order: `routes/pond.ts`,
`ducks.ts`, `social.ts`, `keeper.ts`, `admin.ts`. Each is handed one
`RouteContext`, which carries the `PondScope`. There is one scope today,
`public`, and `listPond` requires it.

Two things differ from the sketch above, on purpose:

- The draw list is water, shadows, ducks, effects. Ripples are dithered
  into the water's own buffer, so they are part of the water layer and not
  one of their own. Scenery goes between water and shadows and has no
  entry until there is something to draw.
- World shape is `engine/world.ts` (`wrap`, `wrapDelta`, `worldSide`,
  `duckSpread`). It still describes a torus. A shore is a second shape
  behind the same four functions, not a rewrite of the camera.

The gate was `npm run screens`: 33 pictures, identical to `main` after
every step.

### Card firmware, as built in Phase 3

`firmware/production-pond/src/`. A folder includes only from folders below
it; `Layers` in `firmware/sim/test_sim.py` reads every `#include` and fails
otherwise.

| Layer | Folder | Holds |
| --- | --- | --- |
| Show | `show/` | walk, lottery, reveals, flame |
| Triggers | `triggers/` | blow; tap (PC2) and touch (PC3), built and called by nothing |
| Card | `card/` | the card's record and key, the claim URL |
| Drivers | `drivers/` | LEDs, PWM, mic, tag, sleep, random |
| Board | `board/` | pins, and the power rail that V0.3 adds |

`main.cpp` sits on top and decides what happens when. `config.h` and
`fortune.h` are vocabulary for every layer.

Three things differ from the sketch above, on purpose:

- There is a `card/` layer, beside `triggers/`. Detecting four breaths is
  an input; what goes on the tag when a card is claimed is the card's
  identity. They were one file. Neither may include the other, so what a
  gesture means is decided in `main.cpp` and nowhere else.
- "Coin" is not a trigger. The coin is power: its arrival is `setup()`.
- Board revisions are not two sets of files. One binary runs on both, so
  `board/` drives each pin the way V0.3 needs and that is harmless on V0.2,
  where the pin reaches nothing.

The slots, as they stand:

- **Tap (PC2):** `tap_arm()`, `tap_seen()`, and `sleep_prepare()` +
  `sleep_until()` to wake from deep sleep on one. Not written: reading or
  setting the tag's GPO configuration.
- **Touch (PC3):** `touch_read_raw()` only, by charge sharing through the
  mic's ADC. No threshold, because the pad has not been measured.
- Whether either works on a real board is what `firmware/bringup-v03`
  is for: five tests on the card's LEDs, one hex.

The gate was `firmware/sim`: the firmware's own sources compiled for a
computer and run from coin-in to final sleep on a model of each board. The
move into layers left all 26 recorded runs byte for byte identical. The
sleep fix and the V0.3 rail changed them, and those diffs were read.

After that, the branch was reviewed (Codex, read-only) and four things
changed. The bring-up sketch lights its results one LED group at a time,
keeps the tag's bus pulled high in the powered tap test, and in the touch
test checks the microphone survives and shows which way the reading moved.
The simulator gained a probe that drives the sleep driver directly, because
the test for a stale timer tick had never produced one. The pond firmware
now retires a claim that a busy boot could not (its own commit, one new
recorded run). And two older findings were written down without being
changed: the millis timer is TCD0, not the TCB0 `platformio.ini` asks for
(`docs/power-drain.md`), and the frozen `production-nfc` sleep can run one
second long.

The bring-up sketch then ran on the first V0.3 card (2026-12-16) and all
five tests passed: the mic is steady within 8 ms of power, the tag comes
back from every power cycle, a phone wakes the card from power-down with the
tag unpowered, and the touch pad reading rises with a finger.
`firmware/bringup-v03/README.md` has the table.

The pond firmware followed onto the same card the same day. The show ran, a
phone tap opened the pond with the card's fortune, blowing was heard, and
great and little luck both ended at 0.0 mA on the meter
(`docs/power-drain.md`, Run 3).

Still not run: the fixed firmware on a V0.2 card, where the 3.0 to 3.7 mA
was first measured.

## Phases

| Phase | What | Changes behaviour? |
| --- | --- | --- |
| 0 | Safety net: backup, staging, local dev server, screenshots | No (tools and docs only) |
| 1 | Web state fixes, tests first | Yes, only in broken states |
| 2 | Web layers, dead code, docs match code | No |
| 3 | Firmware layers, V0.3 pins and power, sleep fix | Yes on V0.3; needs bench test |
| 4 | Scoping notes for the slots | No (docs only) |

Phase 4 is `2026-12-16-phase-4-scoping-notes.md`, beside this file: what each
slot would take, and what David has to decide before any of it is built.

## Phase 0 tasks

1. `pond/tools/dev-server.ts`, `npm run dev`. A plain Node HTTP server that
   reads `vercel.json` and calls the real `api/*.ts` entry points, so local
   routing is the production routing. Defaults to a local SQLite file and
   refuses a remote database unless `--remote` is passed.
2. `pond/tools/dev-seed.ts`, `npm run dev:seed`. A handful of ducks, one
   keeper, one known private link, into a local file only.
3. `pond/tools/screens.mjs`, `npm run screens`. Drives the dev server with
   Playwright at 390 x 844, captures every reachable screen, and compares two
   capture sets.
4. `pond/tools/db-backup.ts`, `npm run db:backup`. Read-only copy of whatever
   `TURSO_URL` points at into a timestamped local SQLite file, then a row
   count check per table and an integrity check of the copy.
5. `docs/pond/HOSTING.md`: staging database and Preview environment steps,
   backup and restore steps. Fix the README's "npm run dev" to be true.

## Phase 1 tasks

Each gets a failing test first. No schema change.

| # | Broken state | Fix |
| --- | --- | --- |
| 1 | "Take my duck out" leaves the dead private key in this browser | Forget the key and the say cooldown on confirmed removal |
| 2 | Any `/e/<key>` link overwrites the saved key before it is checked | Check the key first; a dead link never replaces a working key |
| 3 | A saved key whose duck is gone still claims "you have a duck" | Resolve the saved key on every pond load; forget it on a 404 |
| 4 | Your own duck offers Bump on a plain return visit | Same resolution marks your duck, so its card says it is yours |
| 5 | Release with an expired session (401) retries forever | Say the coin's time ran out, keep the draft, offer the pond |
| 6 | Release answered "already released" (409) retries forever | Server returns the duck this session already made; client lands on the keep screen. Recovers a lost response |
| 7 | `/d/<slug>` for a missing duck opens a silent pond | Say the duck is not here, once, then the pond |
| 8 | Report sheet: Cancel leaves an empty panel; after sending there is no way out | Cancel returns to the duck's card; sent and failed states get a close |
| 9 | No Escape, no focus handling on cards and sheets | Escape closes the top card or sheet; focus moves in and returns |
| 10 | The 20 s poll runs in hidden tabs | Pause while hidden, refresh on return |
| 11 | "Your duck" screen says "no link" when merely offline | 404 says no link; offline and errors say so and offer retry |

Known and deliberately left for later: the pond lists the newest 200 ducks
only (48 live today), and `fires` and `says` rows are never swept. Both need
a decision from David before any change.

## Left to the builder

File names inside a layer, test names, and comment wording. Anything that
changes what a visitor sees, or that touches the database, the card URL or
the card key, goes back to David first.
