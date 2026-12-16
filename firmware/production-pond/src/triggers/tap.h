// A phone arriving at the card, as an input. V0.3 only.
//
// ══ NOTHING LISTENS TO THIS YET ══
// What a tap should DO has not been decided, so nothing in the show calls
// these and the pin stays parked. This file is the seam: the day a tap
// means something, main.cpp arms it and asks tap_seen(), and no driver or
// animation changes. firmware/bringup-v03 is its only caller today.
//
// How it works. The tag (ST25DV04KC) has an output, GPO, wired to PC2. It
// is open drain: it can only pull the line low, and the board gives it
// nothing to pull against, so arming turns on the MCU's own pull-up. The
// tag pulses the line low when a phone's field arrives. PC2 is one of the
// chip's fully asynchronous pins, so that falling edge can wake it from
// power-down, where no clock runs.
//
// What the datasheet says:
//   * the tag leaves the factory set to pulse on a field change, about
//     0.19 ms long. This code does not write the tag's configuration;
//   * with the tag's own power off, running on the phone's field alone, it
//     pulses when the field ARRIVES and cannot when it leaves. ST's staff
//     say the same of the open-drain part;
//   * with the tag's own power on it pulses when the field leaves as well.
//     tap_seen() cannot tell the two apart: whoever gives a tap a meaning
//     on a powered tag gets two per phone.
//
// What the bench saw, on the first V0.3 card (2026-12-16, bring-up tests 3
// and 4; firmware/bringup-v03/README.md has the table):
//   * with the rail OFF, five phone approaches woke the card five times
//     from power-down, and nothing woke it in between, handled or not. So
//     a tap needs no power kept on and costs nothing while asleep;
//   * with the rail on it woke as well, about twice as often. The video
//     could not show which wakes were the field leaving;
//   * a locked Android phone woke nothing. Android looks for tags only
//     while unlocked, so that is the phone and not this line.
//
// One blind spot, by construction: a pulse already under way when tap_arm()
// runs is missed, because the edge has gone by. Arm before a phone can
// arrive, not in answer to one.
//
// On V0.2 the pin reaches nothing and a tap is never seen.

#pragma once

// Start listening: pull-up on, wake on a falling edge. Forgets any tap
// seen before, so "arm, wait, ask" always answers about a new one.
void tap_arm();

// Stop listening and park the pin again: no pull-up, input buffer off.
void tap_disarm();

// Has a phone arrived since tap_arm()? Stays true until the next tap_arm().
// Safe to ask with interrupts off, which is how sleep_until() asks.
bool tap_seen();
