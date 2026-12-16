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
// What is NOT known until a V0.3 card is on the bench (bring-up tests 3
// and 4 answer both):
//   * whether the pulse still comes with the tag's own power off, running
//     on the phone's field alone. ST's staff say it does for the open-drain
//     part; nobody has seen it on this board;
//   * whether the tag's factory GPO setting is the field-change one. This
//     code does not write the tag's configuration.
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
