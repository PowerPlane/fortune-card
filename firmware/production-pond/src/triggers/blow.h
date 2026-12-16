// Blowing on the microphone, as an input: four separate breaths.
//
// This file only DETECTS the gesture. What it means -- today, "this card is
// mine, open setup" -- is decided by whoever calls it (main.cpp), and what
// then goes onto the tag is card/claim.h.
//
// ══ WHY THERE IS NO WINDOW ══
// The gesture used to get 2.5 seconds of its own, after the boot flash and
// before the show, with the LEDs off. It did not work, and the bench found
// it immediately: an invisible pause is indistinguishable from the card
// thinking, and it was over before anybody would react. You had to already
// be blowing as you pushed the coin in.
//
// So the show itself is the window now. The mic stays up, the animations
// pump the watcher between frames, and four blows count whenever they
// arrive. Landing them abandons the show — no lottery, no reveal, no
// fortune patched onto the tag — because setting a card up is not a turn
// at the game, and burning a fortune nobody will claim was the old
// behaviour's other half.

#pragma once

#include <stdbool.h>
#include <stdint.h>

// Start watching for the gesture. Non-blocking; the show pumps it.
void blow_watch_begin();

// Pump the watcher for `ms`, sampling the mic and counting blows, then
// return false. Returns true EARLY — and immediately on every later call —
// once CLAIM_BLOWS have landed, which is how the animations know to stop
// spending time on frames nobody is going to see.
//
// The caller owns mic_init/mic_deinit; the mic must be up.
bool blow_watch_delay(uint16_t ms);

// Have the four blows landed? Cheap, and safe to ask after the show.
bool blow_watch_done();

// Wait in the dark for the gesture, for at most `seconds`.
//
// Four blows return true; the time running out returns false. main.cpp
// uses it for setup mode, where four more blows are the way out. Each blow
// lights one ducky frame — the count is shown HERE and not during the
// show, because here the banks are idle and whoever is blowing meant to be.
//
// Blocking, and the CPU stays awake throughout. Requires the mic to be up.
bool blow_wait_counted(uint16_t seconds);

