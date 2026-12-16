#!/usr/bin/env python3
"""Tests for the card firmware, run in the simulator.

    make test          build and run everything
    make record        rewrite golden/*.trace from what the firmware does now

Two kinds of test live here.

GOLDEN TRACES. Each scenario below is run on each board and its whole trace
compared with golden/<board>-<scenario>.trace. Moving code between files must
leave every trace identical; that is the proof a tidy-up changed nothing.
When behaviour is MEANT to change, run `make record` and read the diff of the
golden files: it is the list of everything the card now does differently.

RULES. Things that must stay true however the code is arranged, written as
assertions over a trace: the fortune reaches the tag before the lights, a
claim is never left armed, the tag has power before anything talks to it.

Python 3 standard library only.
"""

import os
import re
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
GOLDEN = os.path.join(HERE, "golden")
RECORD = os.environ.get("RECORD") == "1"

BOARDS = ("v02", "v03")
GREAT, LITTLE, UNCERTAIN, BAD = 0, 1, 2, 3

# Four separate breaths while the lottery spins (3.2 s to 6.1 s after the
# coin), which is the gesture that claims a card.
FOUR_BLOWS = [(3300, 3600), (3900, 4200), (4500, 4800), (5100, 5400)]
# Four more, once the card is sitting in setup mode.
FOUR_MORE = [(9000, 9300), (9600, 9900), (10200, 10500), (10800, 11100)]
FOREVER = 10_000_000

# name -> what happens to the card. Times are milliseconds since the coin.
SCENARIOS = {
    "great": dict(fortune=GREAT),
    "little": dict(fortune=LITTLE),
    "uncertain": dict(fortune=UNCERTAIN),
    "fire-burns-out": dict(fortune=BAD),
    "fire-blown-out": dict(fortune=BAD, blows=[(9000, 9400)]),
    "first-boot": dict(fortune=UNCERTAIN, virgin=True),
    "coin-pulled-mid-claim": dict(fortune=UNCERTAIN, counter=5, tag_digit="2"),
    "coin-pulled-mid-claim-phone-at-boot": dict(fortune=UNCERTAIN, counter=5, tag_digit="2",
                                                rf_busy=[(1500, 1900)]),
    "phone-in-the-way": dict(fortune=UNCERTAIN, rf_busy=[(6400, 6452)]),
    "phone-parked": dict(fortune=UNCERTAIN, rf_busy=[(6000, FOREVER)]),
    "claim": dict(fortune=UNCERTAIN, blows=FOUR_BLOWS),
    "claim-then-leave": dict(fortune=UNCERTAIN, blows=FOUR_BLOWS + FOUR_MORE),
    "claim-cannot-arm": dict(fortune=UNCERTAIN, blows=FOUR_BLOWS, rf_busy=[(5000, FOREVER)]),
    "claim-cannot-disarm": dict(fortune=UNCERTAIN, blows=FOUR_BLOWS, rf_busy=[(8000, FOREVER)]),
}

LINE = re.compile(r"^\s*(\d+)\.(\d{3})\s+([+-]\d+\.\d{3})  (.*)$")


class Event:
    __slots__ = ("us", "delta", "text")

    def __init__(self, us, delta, text):
        self.us = us
        self.delta = delta
        self.text = text

    @property
    def ms(self):
        return self.us / 1000.0

    def __repr__(self):
        return "%.3f ms: %s" % (self.ms, self.text)


class Trace:
    def __init__(self, events):
        self.events = events

    def find(self, pattern):
        """Every event whose text matches, in order."""
        rx = re.compile(pattern)
        return [e for e in self.events if rx.search(e.text)]

    def first(self, pattern):
        found = self.find(pattern)
        if not found:
            raise AssertionError("nothing in the trace matches %r\n%s" % (pattern, self.tail()))
        return found[0]

    def last(self, pattern):
        found = self.find(pattern)
        if not found:
            raise AssertionError("nothing in the trace matches %r\n%s" % (pattern, self.tail()))
        return found[-1]

    @property
    def ending(self):
        """How the run ended: the line just before the tag and eeprom dumps."""
        return self.events[-3].text

    @property
    def tag_url(self):
        return self.last(r"^tag url: ").text[len("tag url: "):]

    @property
    def leaks(self):
        return [e.text.strip() for e in self.find(r"^  leak: ")]

    def lit(self, after_ms=0, before_ms=None):
        """bank -> milliseconds lit, from the `leds` lines in a stretch of
        the run. A line reports the light since the line before it."""
        total = {}
        for e in self.find(r"^leds "):
            if e.ms <= after_ms or (before_ms is not None and e.ms > before_ms):
                continue
            for bank, ms in re.findall(r"bank(\d)=(\d+\.\d+)ms", e.text):
                total[int(bank)] = total.get(int(bank), 0.0) + float(ms)
        return total

    def golden(self):
        return "".join("%12s  %s\n" % (e.delta, e.text) for e in self.events)

    def tail(self, n=25):
        return "\n".join(repr(e) for e in self.events[-n:])


_cache = {}


def warm(runs):
    """Run a batch of simulations side by side; each is its own process."""
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        list(pool.map(lambda kw: _quietly(kw), runs))


def _quietly(kwargs):
    try:
        simulate(**kwargs)
    except (AssertionError, unittest.SkipTest):
        pass  # the test that needs this run will say so itself


def setUpModule():
    warm([dict(board=b, **SCENARIOS[n]) for b in BOARDS for n in SCENARIOS])
    warm([dict(board="v03", firmware="v03", fortune=0, eeprom=[(255, n)],
               extra=["--limit-ms", "120000"]) for n in range(1, 6)])


def simulate(board, fortune=UNCERTAIN, virgin=False, counter=None, tag_digit=None,
             blows=(), rf_busy=(), taps=(), erratum=True, extra=(), fresh=False,
             firmware="pond", eeprom=(), touch=()):
    key = (firmware, board, fortune, virgin, counter, tag_digit, tuple(blows), tuple(rf_busy),
           tuple(taps), erratum, tuple(extra), tuple(eeprom), tuple(touch))
    if key in _cache and not fresh:
        return _cache[key]
    binary = os.path.join(BUILD, firmware, "%s-f%d" % (firmware, fortune))
    if not os.path.exists(binary):
        raise unittest.SkipTest("no %s: run `make` first" % binary)
    args = [binary, "--board", board]
    if virgin:
        args.append("--virgin")
    if counter is not None:
        args += ["--counter", str(counter)]
    if tag_digit is not None:
        args += ["--tag-digit", tag_digit]
    if not erratum:
        args.append("--no-erratum")
    for a, b in blows:
        args += ["--blow", "%d:%d" % (a, b)]
    for a, b in rf_busy:
        args += ["--rf-busy", "%d:%d" % (a, b)]
    for t in taps:
        args += ["--tap", str(t)]
    for address, value in eeprom:
        args += ["--eeprom", "%d=%d" % (address, value)]
    for a, b in touch:
        args += ["--touch", "%d:%d" % (a, b)]
    args += list(extra)
    done = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          universal_newlines=True, timeout=300)
    if done.returncode != 0:
        raise AssertionError("simulator failed (%d): %s" % (done.returncode, done.stderr))
    events = []
    for line in done.stdout.splitlines():
        m = LINE.match(line)
        if not m:
            raise AssertionError("cannot read trace line: %r" % line)
        events.append(Event(int(m.group(1)) * 1000 + int(m.group(2)), m.group(3), m.group(4)))
    _cache[key] = Trace(events)
    return _cache[key]


def scenario(board, name):
    return simulate(board, **SCENARIOS[name])


class GoldenTraces(unittest.TestCase):
    """The whole behaviour of the card, scenario by scenario."""

    maxDiff = None

    def test_every_scenario_matches_its_golden_trace(self):
        os.makedirs(GOLDEN, exist_ok=True)
        expected_files = set()
        for board in BOARDS:
            for name in sorted(SCENARIOS):
                path = os.path.join(GOLDEN, "%s-%s.trace" % (board, name))
                expected_files.add(os.path.basename(path))
                got = scenario(board, name).golden()
                if RECORD:
                    with open(path, "w") as f:
                        f.write(got)
                    continue
                with self.subTest(board=board, scenario=name):
                    self.assertTrue(os.path.exists(path),
                                    "no golden trace yet: run `make record`")
                    with open(path) as f:
                        want = f.read()
                    self.assertMultiLineEqual(
                        want, got,
                        "%s on %s no longer does what golden/%s says. If that is "
                        "intended, `make record` and read the diff."
                        % (name, board, os.path.basename(path)))
        # A golden file nobody checks is a rule nobody is holding.
        strays = sorted(set(os.listdir(GOLDEN)) - expected_files)
        if RECORD:
            for stray in strays:
                os.remove(os.path.join(GOLDEN, stray))
        else:
            self.assertEqual([], strays, "golden files with no scenario")

    def test_the_same_run_twice_gives_the_same_trace(self):
        first = scenario("v02", "fire-blown-out").golden()
        again = simulate("v02", fresh=True, **SCENARIOS["fire-blown-out"]).golden()
        self.assertEqual(first, again)


class TheFortune(unittest.TestCase):
    """What a visitor's turn puts on the tag, and for how long."""

    DIGIT = r"^i2c write 0x53 \[00 23 3%d\]: ok$"

    def test_each_fortune_writes_its_own_digit(self):
        for fortune in (GREAT, LITTLE, UNCERTAIN, BAD):
            with self.subTest(fortune=fortune):
                t = simulate("v02", fortune=fortune)
                self.assertEqual(1, len(t.find(self.DIGIT % (fortune + 1))))

    def test_the_digit_is_on_the_tag_before_the_reveal_lights_up(self):
        t = scenario("v02", "uncertain")
        patched = t.first(self.DIGIT % 3)
        reveal = t.first(r"^leds bank6=")
        self.assertLess(patched.us, reveal.us)

    def test_the_digit_goes_back_to_zero_after_five_minutes(self):
        t = scenario("v02", "uncertain")
        patched = t.first(self.DIGIT % 3)
        cleared = t.last(self.DIGIT % 0)
        self.assertGreater(cleared.us, patched.us)
        self.assertIn("300000.000 ms asleep", t.first(r"^sleep power-down: woke").text)
        self.assertIn("?d=0&", t.tag_url)
        self.assertEqual("asleep for good", t.ending)

    def test_a_phone_in_the_way_is_retried_until_the_digit_takes(self):
        t = scenario("v02", "phone-in-the-way")
        refused = t.find(r"^i2c write 0x53 \[00 23 33\]: no answer, a phone has the tag$")
        self.assertGreaterEqual(len(refused), 1, "the scenario no longer puts a phone in the way")
        self.assertEqual(1, len(t.find(self.DIGIT % 3)))

    def test_a_digit_that_never_took_is_not_held_live_for_five_minutes(self):
        t = scenario("v02", "phone-parked")
        self.assertEqual([], t.find(self.DIGIT % 3))
        self.assertEqual([], t.find(r"300000\.000 ms asleep"))
        self.assertEqual("asleep for good", t.ending)

    def test_a_coin_pulled_mid_claim_is_cleaned_up_at_the_next_boot(self):
        t = scenario("v02", "coin-pulled-mid-claim")
        walk = t.first(r"^leds .*bank1=")
        zero = t.first(self.DIGIT % 0)
        disarm = t.first(r"^i2c write 0x53 \[00 32 30\]: ok$")
        self.assertLess(zero.us, walk.us)
        self.assertLess(disarm.us, walk.us)

    def test_a_claim_the_boot_could_not_clear_is_cleared_when_the_fortune_is_written(self):
        # The same card, but a phone is on the antenna as the coin goes in,
        # so the boot's clean-up gets no answer. The show goes on regardless.
        # The claim must not still be on the tag when the card sleeps.
        for board in BOARDS:
            with self.subTest(board=board):
                t = scenario(board, "coin-pulled-mid-claim-phone-at-boot")
                walk = t.first(r"^leds .*bank1=")
                refused = t.find(r"^i2c write 0x53 \[00 32 30\]: no answer")
                self.assertTrue(refused and refused[-1].us < walk.us, "the boot was meant to fail")
                # Retired the next time the card talks to the tag anyway,
                # which is when it writes the fortune: seconds, not the five
                # minutes the fortune then stays live for.
                retired = t.find(r"^i2c write 0x53 \[00 32 30\]: ok$")
                self.assertTrue(retired and retired[0].ms < 10_000, t.tail(40))
                self.assertRegex(t.tag_url, r"\?d=0&c=34A8G844&g=0000&")
                self.assertEqual("asleep for good", t.ending)

    def test_a_claim_neither_the_boot_nor_the_fortune_could_clear_is_cleared_at_the_end(self):
        # The phone stays put through the fortune as well, then goes. No
        # digit took, so nothing is held live; the claim still has to go
        # before the card sleeps.
        for board in BOARDS:
            with self.subTest(board=board):
                t = simulate(board, fortune=UNCERTAIN, counter=5, tag_digit="2",
                             rf_busy=[(1500, 7000)])
                self.assertEqual([], t.find(self.DIGIT % 3), "the digit was meant to fail")
                self.assertRegex(t.tag_url, r"\?d=0&c=34A8G844&g=0000&")
                self.assertEqual("asleep for good", t.ending)

    def test_first_boot_writes_the_whole_record_and_reads_it_back(self):
        t = scenario("v02", "first-boot")
        self.assertGreaterEqual(len(t.find(r"^i2c read 0x53 ")), 1)
        saved = t.first(r"^eeprom\[")
        read_back = t.last(r"^i2c read 0x53 ")
        self.assertLess(read_back.us, saved.us, "identity saved before the tag was verified")
        self.assertRegex(t.tag_url, r"^ducky\.davidyang\.work/\?d=0&c=34A8G844&g=0000&t=[0-9a-f]{10}$")


class TheClaim(unittest.TestCase):
    """Four blows arm the card for setup, and it never sleeps still armed."""

    def test_four_blows_arm_the_tag_and_deal_no_fortune(self):
        t = scenario("v02", "claim")
        self.assertGreaterEqual(len(t.find(r"^eeprom\[")), 1, "counter not persisted")
        counter = t.find(r"^i2c write 0x53 \[00 35 31\]: ok$")
        self.assertEqual(1, len(counter), "tag never carried counter 0001")
        self.assertEqual([], t.find(r"^i2c write 0x53 \[00 23 3[1-4]\]: ok$"), "a fortune was dealt")

    def test_the_counter_is_saved_before_the_tag_hears_of_it(self):
        t = scenario("v02", "claim")
        saved = t.last(r"^eeprom\[")
        told = t.first(r"^i2c write 0x53 \[00 35 31\]: ok$")
        self.assertLess(saved.us, told.us)

    def test_an_arm_that_failed_still_retires_the_claim_the_boot_could_not(self):
        # An old claim on the tag, a phone in the way from the coin going in
        # until after the four blows: the boot could not clear the old claim
        # and the new one could not be written. The old one must still go.
        for board in BOARDS:
            with self.subTest(board=board):
                t = simulate(board, fortune=UNCERTAIN, counter=5, tag_digit="2",
                             blows=FOUR_BLOWS, rf_busy=[(1500, 9000)])
                early = [e for e in t.find(r"^i2c write 0x53 .*: ok$") if e.ms < 9000]
                self.assertEqual([], early, "nothing was meant to get through before the phone left")
                self.assertRegex(t.tag_url, r"\?d=0&c=34A8G844&g=0000&")
                self.assertEqual("asleep for good", t.ending)

    def test_setup_mode_ends_disarmed(self):
        for name in ("claim", "claim-then-leave"):
            with self.subTest(scenario=name):
                t = scenario("v02", name)
                self.assertIn("&g=0000&", t.tag_url)
                self.assertEqual("asleep for good", t.ending)

    def test_four_more_blows_leave_setup_early(self):
        stayed = scenario("v02", "claim")
        left = scenario("v02", "claim-then-leave")
        self.assertLess(left.events[-1].us, stayed.events[-1].us - 250_000_000)

    def test_an_arm_that_could_not_be_written_says_so_and_holds_nothing_live(self):
        t = scenario("v02", "claim-cannot-arm")
        # Three hard blinks of every bank at once: nothing else looks like it.
        blink = t.find(r"^leds bank0=330\.000ms bank1=330\.000ms .* bank8=330\.000ms")
        self.assertEqual(1, len(blink), "no failure blink\n" + t.tail(40))
        self.assertEqual("asleep for good", t.ending)

    def test_a_claim_that_will_not_clear_is_retried_for_about_a_minute(self):
        t = scenario("v02", "claim-cannot-disarm")
        self.assertIn("&g=0001&", t.tag_url, "the scenario no longer leaves the claim stuck")
        retries = t.find(r"^sleep power-down: woke on the PIT x(1|2|4|8|16|32), ")
        self.assertGreaterEqual(len(retries), 6 + 5)


class TheCoinGoingIn(unittest.TestCase):
    """A cell sliding into its holder makes and breaks contact, and the card
    starts more than once. The bench saw it on video (2026-12-16): on three
    inserts out of eight the card restarted within its first second."""

    def test_nothing_lasting_is_written_until_the_boot_light_has_finished(self):
        # A start that is cut short must leave nothing half done, so the tag
        # and EEPROM are not written while the first duck is still ramping
        # up. Reads are fine; setting a read address is a two-byte write.
        for board in BOARDS:
            for name in sorted(SCENARIOS):
                with self.subTest(board=board, scenario=name):
                    t = scenario(board, name)
                    lasting = t.find(r"^eeprom\[|^i2c write 0x5[37] \[.. .. ..")
                    self.assertTrue(lasting, "the scenario writes nothing at all")
                    self.assertGreaterEqual(lasting[0].ms, 1500, lasting[0])


class SleepingForGood(unittest.TestCase):
    def test_a_v02_card_goes_to_sleep_with_nothing_left_on(self):
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                t = scenario("v02", name)
                self.assertEqual("asleep for good", t.ending)
                self.assertEqual([], t.leaks)


class TheTimedSleep(unittest.TestCase):
    """The nap behind the live window, the great and little luck holds, and
    every retry. It used to work once per boot and hang on the second call,
    awake at 3.7 mA with the lights off (docs/power-drain.md)."""

    def test_great_and_little_luck_get_through_their_second_sleep(self):
        for fortune in (GREAT, LITTLE):
            with self.subTest(fortune=fortune):
                t = simulate("v02", fortune=fortune)
                naps = [e.text for e in t.find(r"^sleep power-down: woke")]
                self.assertEqual(2, len(naps), t.tail())
                self.assertIn("x12,", naps[0])      # the hold, bank latched on
                self.assertIn("x300,", naps[1])     # the live window
                self.assertEqual("asleep for good", t.ending)
                self.assertIn("?d=0&", t.tag_url, "the fortune was never taken off the tag")

    def test_every_scenario_ends_asleep(self):
        for board in BOARDS:
            for name in sorted(SCENARIOS):
                with self.subTest(board=board, scenario=name):
                    self.assertEqual("asleep for good", scenario(board, name).ending)

    def test_the_pit_is_started_once_and_stopped_only_for_the_final_sleep(self):
        for name in ("great", "phone-parked", "claim-cannot-disarm"):
            with self.subTest(scenario=name):
                t = scenario("v02", name)
                self.assertEqual(1, len(t.find(r"^RTC\.PITCTRLA = 0x71$")))
                stops = t.find(r"^RTC\.PITCTRLA = 0x00$")
                self.assertEqual(1, len(stops))
                at = t.events.index
                self.assertGreater(at(stops[0]), at(t.last(r"^sleep power-down: woke")))
                self.assertLess(at(stops[0]), at(t.first(r"^sleep power-down: for good")))

    def test_nothing_waits_on_the_rtc_status_register(self):
        # With or without the fault, the result is the same card.
        with_fault = simulate("v02", fortune=GREAT)
        without = simulate("v02", fortune=GREAT, erratum=False)
        self.assertEqual(with_fault.golden(), without.golden())

    def test_a_later_sleep_is_not_cut_short_by_a_tick_left_over_from_before(self):
        # The PIT free-runs between calls, so after a second or more awake a
        # tick is already waiting when the next sleep starts. It must not
        # count. No path through the pond firmware stays awake that long
        # between two timed sleeps, so this drives the sleep driver itself:
        # probe/sleep-twice sleeps 2 s, stays awake 1.5 s, sleeps 3 s.
        t = simulate("v02", firmware="probe", fortune=0)
        naps = [float(re.search(r", ([\d.]+) ms asleep$", e.text).group(1))
                for e in t.find(r"^sleep power-down: woke on the PIT x\d+, ")]
        self.assertEqual(2, len(naps), t.tail())
        self.assertEqual(2000, naps[0])
        # Three ticks. The first of them lands half a second in, because the
        # PIT kept counting while the card was awake; the stale one would
        # have made this 1500.
        self.assertEqual(2500, naps[1])
        self.assertEqual("asleep for good", t.ending)

    def test_the_frozen_nfc_firmware_got_the_same_fix(self):
        t = simulate("v02", fortune=GREAT, firmware="nfc")
        self.assertEqual(2, len(t.find(r"^sleep power-down: woke")), t.tail())
        self.assertEqual("asleep for good", t.ending)
        self.assertEqual([], t.leaks)


class BoardV03(unittest.TestCase):
    """V0.3 powers the microphone and the tag from PC1. The same firmware
    binary runs on V0.2, where PC1 goes nowhere."""

    RAIL = r"^pin PC1: "

    def test_power_comes_up_from_a_rail_held_low_first(self):
        # ST errata ES0617 1.1.1: the tag can lock up if its supply is not
        # brought to zero before it rises. A floating pin does not do that.
        t = scenario("v03", "uncertain")
        steps = t.find(self.RAIL)
        self.assertEqual("pin PC1: out low", steps[0].text)
        self.assertEqual("pin PC1: out high", steps[1].text)
        self.assertGreaterEqual(steps[1].us - steps[0].us, 1000)

    def test_the_mic_and_tag_are_left_alone_until_power_has_settled(self):
        # The tag wants 0.6 ms. The mic's start-up time is not in its
        # datasheet; 15 ms is the margin held here until it is measured.
        t = scenario("v03", "uncertain")
        on = t.first(r"^board: rail on")
        adc = t.first(r"^ADC1\.CTRLA = ")
        i2c = t.first(r"^i2c")
        self.assertGreaterEqual(adc.us - on.us, 15_000)
        self.assertGreaterEqual(i2c.us - on.us, 15_000)

    def test_the_tag_always_answers(self):
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                t = scenario("v03", name)
                self.assertEqual([], t.find(r"tag has no power|tag still booting"))
                self.assertEqual([], t.find(r"^error: "))

    def test_every_scenario_ends_with_the_same_tag_as_on_v02(self):
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                old, new = scenario("v02", name), scenario("v03", name)
                self.assertEqual(old.tag_url, new.tag_url)
                self.assertEqual(old.events[-1].text, new.events[-1].text)  # eeprom

    def test_blowing_is_heard(self):
        t = scenario("v03", "claim")
        self.assertEqual(1, len(t.find(r"^i2c write 0x53 \[00 35 31\]: ok$")), "claim never armed")

    def test_power_stays_on_until_the_last_word_to_the_tag_is_finished(self):
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                t = scenario("v03", name)
                offs = t.find(r"^board: rail off")
                self.assertEqual(1, len(offs), "the rail should go off exactly once")
                last_write = t.last(r"^i2c write .*: ok$")
                self.assertGreaterEqual(offs[0].us - last_write.us, 5000)

    def test_it_sleeps_with_the_rail_driven_low_and_nothing_feeding_it(self):
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                t = scenario("v03", name)
                self.assertEqual([], t.leaks)
                self.assertEqual(1, len(t.find(r"^  PC1 out low")))
                self.assertEqual(1, len(t.find(r"^  PB0 in, input off$")))
                self.assertEqual(1, len(t.find(r"^  PB1 in, input off$")))

    def test_the_tap_and_touch_pins_are_parked(self):
        t = scenario("v03", "uncertain")
        self.assertEqual(1, len(t.find(r"^  PC2 in, input off$")))
        self.assertEqual(1, len(t.find(r"^  PC3 in, input off$")))

    def test_both_boards_run_the_same_show(self):
        # One binary: the same pins driven, the same light, the same words to
        # the tag, the same sleeps. Only what the board does with PC1 differs.
        def essence(trace):
            return [e.text for e in trace.events
                    if not re.search(r"^(coin in|board: |  note: )", e.text)]
        for name in sorted(SCENARIOS):
            with self.subTest(scenario=name):
                self.assertEqual(essence(scenario("v02", name)), essence(scenario("v03", name)))


class TapAndTouchMeanNothingYet(unittest.TestCase):
    """V0.3 wires the tag's GPO to PC2 and a touch pad to PC3. The code that
    reads them exists (triggers/tap, triggers/touch) and the show does not
    listen to either."""

    def test_a_phone_arriving_during_the_show_changes_nothing(self):
        for name in ("uncertain", "great", "claim"):
            with self.subTest(scenario=name):
                quiet = scenario("v03", name)
                tapped = simulate("v03", taps=[1000, 4000, 9000, 20000], **SCENARIOS[name])
                self.assertEqual(quiet.golden(), tapped.golden())

    def test_a_finger_on_the_pad_during_the_show_changes_nothing(self):
        quiet = scenario("v03", "uncertain")
        touched = simulate("v03", touch=[(1000, 30000)], **SCENARIOS["uncertain"])
        self.assertEqual(quiet.golden(), touched.golden())


STEP = 255          # the EEPROM byte that remembers which bring-up test is next
RAIL, TAG, TAP, TAP_POWERED, TOUCH = 1, 2, 3, 4, 5
ALL_NINE = set(range(9))


def bringup(test, board="v03", extra=(), **kw):
    # Every test is over inside 70 s. A sketch that never sleeps is cut off
    # at two minutes rather than run for the simulator's two hours.
    return simulate(board, firmware="v03", fortune=0, eeprom=[(STEP, test)],
                    extra=list(extra) + ["--limit-ms", "120000"], **kw)


class BringUpV03(unittest.TestCase):
    """firmware/bringup-v03: five checks of what V0.3 adds, answered on the
    card's own LEDs because nothing else is attached to it on a bench. One
    hex; each time the coin goes in it runs the next test."""

    def announced(self, t):
        """(blinks, when the step was saved) from the start of a run."""
        saved = t.first(r"^eeprom\[255\] = ")
        blink = [e for e in t.find(r"^leds ") if e.us <= saved.us]
        self.assertEqual(1, len(blink), t.tail(40))
        m = re.match(r"^leds bank0=(\d+)\.\d+ms \((\d+) changes", blink[0].text)
        self.assertTrue(m, "only ducky frame 1 should blink: " + blink[0].text)
        self.assertEqual(int(m.group(1)) // 200 * 2, int(m.group(2)))
        return int(m.group(1)) // 200, saved

    def test_it_blinks_the_number_of_the_test_it_is_about_to_run(self):
        for test in (RAIL, TAG, TAP, TAP_POWERED, TOUCH):
            with self.subTest(test=test):
                blinks, _ = self.announced(bringup(test))
                self.assertEqual(test, blinks)

    def test_the_next_coin_gets_the_next_test_and_the_last_wraps_round(self):
        for test, then in ((RAIL, TAG), (TAG, TAP), (TAP, TAP_POWERED),
                           (TAP_POWERED, TOUCH), (TOUCH, RAIL)):
            with self.subTest(test=test):
                _, saved = self.announced(bringup(test))
                self.assertEqual("eeprom[255] = 0x%02x" % then, saved.text)

    def test_a_card_never_stepped_before_starts_at_the_first_test(self):
        for stored in (0xFF, 0x00, 0x06, 0x80):
            with self.subTest(stored=stored):
                blinks, saved = self.announced(bringup(stored))
                self.assertEqual(RAIL, blinks)
                self.assertEqual("eeprom[255] = 0x02", saved.text)

    def test_a_coin_that_bounces_going_in_does_not_skip_a_test(self):
        # A cell sliding into its holder makes and breaks contact. The step
        # is saved only once the card has been up for a full second.
        for test in (RAIL, TOUCH):
            with self.subTest(test=test):
                _, saved = self.announced(bringup(test))
                self.assertGreaterEqual(saved.us, 1_000_000)

    def test_it_never_writes_where_the_pond_firmware_keeps_the_card(self):
        for test in (RAIL, TAG, TAP, TAP_POWERED, TOUCH):
            with self.subTest(test=test):
                t = bringup(test)
                self.assertEqual(1, len(t.find(r"^eeprom\[")))
                # Setting the address to read from is a two-byte write.
                self.assertEqual([], t.find(r"^i2c write 0x5[37] \[.. .. .."))

    def test_a_result_never_lights_two_banks_at_the_same_moment(self):
        # No LED on this board has a resistor, and nine banks switched on
        # together is the hardest thing the coin cell is ever asked for. A
        # result is scanned, one bank at a time, so a full bar loads the
        # cell no more than a single bank does.
        for name, t in (("rail", bringup(RAIL, extra=["--mic-startup-ms", "17", "--led-peak"])),
                        ("tag", bringup(TAG, extra=["--led-peak"])),
                        ("tap", bringup(TAP, taps=[3000 * n for n in range(1, 10)], extra=["--led-peak"])),
                        ("touch", bringup(TOUCH, touch=[(6000, 8000)], extra=["--led-peak"]))):
            with self.subTest(test=name):
                self.assertEqual(["leds: at most 1 bank lit at once"],
                                 [e.text for e in t.find(r"^leds: at most ")], t.tail(8))

    # ── 1: the rail and the microphone ──────────────────────────────────

    def rail_result(self, t):
        """Banks lit once the measuring is over (the mic's ADC is switched
        off as the result goes up)."""
        return t.lit(after_ms=t.last(r"^ADC1\.CTRLA = 0x0[02]$").ms)

    def test_rail_shows_how_long_the_mic_takes_to_wake_as_a_bar(self):
        # One bank for every 2 ms: n banks lit means steady within 2n ms.
        for startup_ms, banks in ((1, 1), (5, 3), (12, 7), (17, 9)):
            with self.subTest(startup_ms=startup_ms):
                t = bringup(RAIL, extra=["--mic-startup-ms", str(startup_ms)])
                self.assertEqual(set(range(banks)), set(self.rail_result(t)), t.tail(12))

    def test_rail_holds_the_rail_low_first_so_the_mic_starts_from_nothing(self):
        t = bringup(RAIL)
        low, high = t.first(r"^pin PC1: out low$"), t.first(r"^pin PC1: out high$")
        self.assertGreaterEqual(high.us - low.us, 100_000)

    def test_rail_blinks_every_bank_when_the_mic_is_slower_than_the_bar(self):
        steady = self.rail_result(bringup(RAIL, extra=["--mic-startup-ms", "17"]))
        for startup_ms in (18, 30, 200):
            with self.subTest(startup_ms=startup_ms):
                t = bringup(RAIL, extra=["--mic-startup-ms", str(startup_ms)])
                blinking = self.rail_result(t)
                self.assertEqual(ALL_NINE, set(blinking))
                # Off half the time, where a bar is lit throughout.
                self.assertLess(blinking[0], 0.6 * steady[0])
                self.assertGreater(blinking[0], 0.4 * steady[0])

    def test_rail_on_a_v02_board_blinks_fire_red_for_a_mic_the_rail_does_not_switch(self):
        t = bringup(RAIL, board="v02")
        self.assertEqual({8}, set(self.rail_result(t)), t.tail(12))
        self.assertEqual([], t.find(r"^pin PC1: out high$"), "no point raising a rail that is not there")

    def test_rail_ends_asleep_with_the_rail_low(self):
        for board in BOARDS:
            with self.subTest(board=board):
                t = bringup(RAIL, board=board)
                self.assertEqual("asleep for good", t.ending)
                self.assertEqual([], t.leaks)
                self.assertEqual(1, len(t.find(r"^  PC1 out low$")))

    # ── 2: the tag, through power cycles ────────────────────────────────

    def test_tag_lights_a_bank_for_each_of_nine_answers(self):
        t = bringup(TAG)
        self.assertEqual(9, len(t.find(r"^i2c read 0x53 .*: ok")), t.tail(40))
        self.assertEqual(ALL_NINE, set(t.lit(after_ms=t.last(r"^i2c ").ms)))

    def test_tag_takes_the_power_away_and_brings_it_back_between_answers(self):
        t = bringup(TAG)
        ons, offs = t.find(r"^board: rail on"), t.find(r"^board: rail off$")
        self.assertEqual(9, len(ons))
        self.assertEqual(9, len(offs))          # eight between answers, one to sleep
        for off, on in zip(offs, ons[1:]):
            self.assertGreaterEqual(on.us - off.us, 50_000, "long enough to really discharge")
        self.assertEqual([], t.find(r"tag has no power|tag still booting|^error: "))

    def test_tag_never_leaves_the_bus_pull_ups_feeding_an_unpowered_tag(self):
        t = bringup(TAG)
        for off in t.find(r"^board: rail off$"):
            before = [e for e in t.events if e.us <= off.us]
            pb0 = [e for e in before if e.text.startswith("pin PB0: ")][-1]
            self.assertEqual("pin PB0: in, input off", pb0.text)

    def test_tag_blinks_fire_red_when_nothing_answers(self):
        t = bringup(TAG, extra=["--tag-absent"])
        self.assertEqual({8}, set(t.lit(after_ms=t.last(r"^i2c ").ms)), t.tail(12))

    def test_tag_ends_asleep(self):
        t = bringup(TAG)
        self.assertEqual("asleep for good", t.ending)
        self.assertEqual([], t.leaks)

    # ── 3 and 4: a phone arriving wakes the card ────────────────────────

    def test_tap_sleeps_in_the_dark_until_a_phone_arrives(self):
        t = bringup(TAP)
        _, saved = self.announced(t)
        self.assertEqual({}, t.lit(after_ms=saved.ms))
        self.assertEqual("asleep, waiting for a phone", t.ending)
        self.assertEqual(1, len(t.find(r"^  PC2 in, pull-up, wakes on falling$")))

    def test_tap_waits_with_the_tag_unpowered(self):
        t = bringup(TAP)
        self.assertEqual(1, len(t.find(r"^  PC1 out low$")))
        self.assertEqual([], t.leaks)
        self.assertEqual([], t.find(r"^RTC\."), "no timer: the phone is the only thing that wakes it")

    def test_tap_lights_one_more_bank_for_every_phone(self):
        t = bringup(TAP, taps=[3000, 6000, 9000])
        arrivals = t.find(r"^board: phone arrived")
        self.assertEqual(3, len(arrivals))
        for n, arrival in enumerate(arrivals, start=1):
            shown = t.lit(after_ms=arrival.ms, before_ms=arrival.ms + 2900)
            self.assertEqual(set(range(n)), set(shown), "after phone %d" % n)
        self.assertEqual("asleep, waiting for a phone", t.ending)

    def test_tap_counts_a_phone_once_however_long_it_stays(self):
        # A phone held on the card pulses the line again as it reads.
        t = bringup(TAP, taps=[3000, 3200, 3900, 6000])
        self.assertEqual({0, 1}, set(t.lit(after_ms=6000)))

    def test_tap_is_deaf_on_a_board_without_the_wire(self):
        t = bringup(TAP, board="v02", taps=[3000])
        _, saved = self.announced(t)
        self.assertEqual({}, t.lit(after_ms=saved.ms))

    def test_tap_powered_is_the_same_test_with_the_tag_left_on(self):
        t = bringup(TAP_POWERED, taps=[3000])
        self.assertEqual({0}, set(t.lit(after_ms=3000)))
        self.assertEqual(1, len(t.find(r"^  PC1 out high$")))
        self.assertEqual("board: rail on, mic and tag powered", t.last(r"^board: rail o").text)
        # Which is the cost this test is there to weigh against test 3.
        self.assertEqual(["leak: mic and tag still powered, about 0.2 mA"], t.leaks)

    def test_tap_powered_leaves_the_bus_pulled_up_as_the_pond_firmware_does(self):
        # A tag with power listens to SCL and SDA, and the board has no
        # pull-ups of its own: left floating, the lines are noise to it.
        t = bringup(TAP_POWERED)
        for pin in ("PB0", "PB1"):
            self.assertEqual(1, len(t.find(r"^  %s in, pull-up$" % pin)), t.tail(30))

    def test_tap_with_the_tag_unpowered_leaves_the_bus_with_no_pull_ups(self):
        t = bringup(TAP)
        for pin in ("PB0", "PB1"):
            self.assertEqual(1, len(t.find(r"^  %s in, input off$" % pin)), t.tail(30))

    def test_tap_stays_dark_on_a_board_with_no_tag_fitted(self):
        # The pulse comes from the tag. No tag, no pulse, whatever the phone does.
        t = bringup(TAP, taps=[3000], extra=["--tag-absent"])
        _, saved = self.announced(t)
        self.assertEqual({}, t.lit(after_ms=saved.ms))
        self.assertEqual("asleep, waiting for a phone", t.ending)

    # ── 5: the touch pad ────────────────────────────────────────────────

    def test_touch_shows_a_finger_as_a_bar_and_nothing_as_one_bank(self):
        t = bringup(TOUCH, touch=[(6000, 8000)])
        self.assertEqual({0}, set(t.lit(after_ms=4500, before_ms=5900)))
        self.assertGreaterEqual(len(t.lit(after_ms=6300, before_ms=7900)), 4)
        self.assertEqual({0}, set(t.lit(after_ms=8400, before_ms=11000)))

    def test_touch_grows_the_bar_from_the_duck_when_the_reading_rises(self):
        t = bringup(TOUCH, touch=[(6000, 8000)], extra=["--touch-finger", "14"])
        lit = set(t.lit(after_ms=6300, before_ms=7900))
        self.assertLessEqual({0, 1, 2, 3}, lit)
        self.assertEqual(set(), lit & {6, 7, 8})

    def test_touch_grows_the_bar_from_the_fire_when_the_reading_falls(self):
        # Nobody has measured the pad. If a finger drains it instead of
        # adding to it, that is a result too, and the bar says which.
        t = bringup(TOUCH, touch=[(6000, 8000)], extra=["--touch-finger", "-14"])
        lit = set(t.lit(after_ms=6300, before_ms=7900))
        self.assertLessEqual({0, 8, 7, 6}, lit)
        self.assertEqual(set(), lit & {1, 2, 3})

    def test_touch_spends_its_first_second_learning_what_nothing_reads(self):
        # The guide says hands off for a second. A finger that arrives
        # inside it must not already be drawn as a bar.
        t = bringup(TOUCH, touch=[(3500, 70000)])
        first = t.first(r"^pin PC3: out high")
        self.assertLess(first.ms, 3400)
        self.assertEqual({0}, set(t.lit(after_ms=first.ms, before_ms=first.ms + 950)))

    def test_touch_blinks_fire_orange_if_a_reading_stops_the_microphone(self):
        # The pad borrows the microphone's ADC. This is the test that would
        # say so on a bench if the ADC did not come back.
        t = bringup(TOUCH, extra=["--adc-stalls-after-touch"])
        first = t.first(r"^pin PC3: out high")
        self.assertEqual({7}, set(t.lit(after_ms=first.ms + 200)), t.tail(12))
        self.assertEqual("asleep for good", t.ending)

    def test_touch_blinks_nothing_while_the_microphone_keeps_running(self):
        t = bringup(TOUCH)
        first = t.first(r"^pin PC3: out high")
        self.assertEqual({0}, set(t.lit(after_ms=first.ms)))

    def test_touch_charges_the_pad_before_every_reading(self):
        t = bringup(TOUCH)
        self.assertEqual([], t.find(r"^error: "), "a reading taken from a pad nobody charged")
        self.assertGreater(len(t.find(r"^pin PC3: out high")), 100)

    def test_touch_hands_the_adc_back_to_the_microphone_every_time(self):
        t = bringup(TOUCH)
        borrowed = t.find(r"^ADC1\.MUXPOS = 0x09$")
        returned = t.find(r"^ADC1\.MUXPOS = 0x06$")
        self.assertGreater(len(borrowed), 100)
        self.assertEqual(len(borrowed) + 1, len(returned))  # +1: mic_init
        self.assertEqual("ADC1.MUXPOS = 0x06", t.last(r"^ADC1\.MUXPOS").text)
        # ... and set it running again, as the microphone had it.
        self.assertEqual(len(returned), len(t.find(r"^ADC1\.CTRLA = 0x03$")))
        at = t.events.index
        self.assertGreater(at(t.last(r"^ADC1\.COMMAND = 0x01$")), at(t.last(r"^ADC1\.CTRLA = 0x03$")))

    def test_touch_stops_after_a_minute_and_parks_the_pad(self):
        t = bringup(TOUCH)
        self.assertEqual("asleep for good", t.ending)
        self.assertEqual([], t.leaks)
        self.assertEqual(1, len(t.find(r"^  PC3 in, input off$")))
        self.assertGreater(t.events[-1].ms, 60_000)
        self.assertLess(t.events[-1].ms, 70_000)


class Layers(unittest.TestCase):
    """production-pond/src is sorted into folders, and a folder may only
    include from folders below it. Nothing here runs the firmware; it reads
    the #include lines."""

    ROOT = os.path.join(HERE, "..", "production-pond", "src")
    # Higher may include lower. `card` and `triggers` sit side by side on
    # the drivers and may not include each other: what a gesture means is
    # decided in main.cpp, not inside either of them.
    RANK = {"board": 0, "drivers": 1, "card": 2, "triggers": 2, "show": 3}
    # Vocabulary every layer may use, and which may use none of them.
    SHARED = {"config.h", "fortune.h"}
    TOP = SHARED | {"main.cpp", "secrets.h", "secrets.h.example"}
    # firmware/lib/card-identity, shared with the pond server.
    LIBRARY = {"card_identity.h", "ndef_record.h"}
    INCLUDE = re.compile(r'^\s*#\s*include\s+"([^"]+)"', re.M)

    def sources(self):
        found = []
        for folder, _, files in os.walk(self.ROOT):
            for name in sorted(files):
                path = os.path.join(folder, name)
                found.append(os.path.relpath(path, self.ROOT).replace(os.sep, "/"))
        return sorted(found)

    def includes(self, rel):
        if os.path.basename(rel) == "secrets.h":
            return []  # the card key: known to be there, never opened
        with open(os.path.join(self.ROOT, rel)) as f:
            return self.INCLUDE.findall(f.read())

    def test_every_file_lives_in_a_layer(self):
        for rel in self.sources():
            with self.subTest(file=rel):
                if "/" not in rel:
                    self.assertIn(rel, self.TOP, "a loose file at the top of src/")
                else:
                    self.assertIn(rel.split("/")[0], self.RANK)
                    self.assertEqual(2, len(rel.split("/")), "layers are one folder deep")

    def test_every_include_names_its_layer(self):
        for rel in self.sources():
            for inc in self.includes(rel):
                with self.subTest(file=rel, include=inc):
                    if inc in self.SHARED or inc in self.LIBRARY or inc == "secrets.h":
                        continue
                    self.assertRegex(inc, r"^(%s)/[a-z_]+\.h$" % "|".join(self.RANK))
                    self.assertTrue(os.path.exists(os.path.join(self.ROOT, inc)), "no such file")

    def test_a_layer_includes_only_from_below(self):
        for rel in self.sources():
            if "/" not in rel:
                continue
            mine = rel.split("/")[0]
            for inc in self.includes(rel):
                if "/" not in inc:
                    continue
                theirs = inc.split("/")[0]
                with self.subTest(file=rel, include=inc):
                    if theirs == mine:
                        continue
                    self.assertLess(self.RANK[theirs], self.RANK[mine],
                                    "%s may not reach into %s" % (mine, theirs))

    def test_the_shared_vocabulary_includes_no_layer(self):
        for rel in sorted(self.SHARED):
            with self.subTest(file=rel):
                self.assertEqual([], self.includes(rel))

    def test_the_card_key_file_is_never_opened(self):
        # On a real checkout secrets.h sits in src/ beside main.cpp. These
        # tests need to know it is there; they have no business reading it.
        opened = []
        real_open = open

        def watching(path, *args, **kwargs):
            opened.append(os.path.basename(str(path)))
            return real_open(path, *args, **kwargs)

        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "card"))
            for rel in ("secrets.h", os.path.join("card", "identity.cpp")):
                with open(os.path.join(root, rel), "w") as f:
                    f.write('#include "board/pins.h"\n')
            scan = Layers("test_every_file_lives_in_a_layer")
            scan.ROOT = root
            with mock.patch("builtins.open", watching):
                found = {rel: scan.includes(rel) for rel in scan.sources()}
        self.assertEqual(["board/pins.h"], found["card/identity.cpp"])
        self.assertEqual([], found["secrets.h"])
        self.assertNotIn("secrets.h", opened)

    def test_only_the_card_layer_sees_the_card_key(self):
        for rel in self.sources():
            if "secrets.h" in self.includes(rel):
                with self.subTest(file=rel):
                    self.assertTrue(rel.startswith("card/"), "the key leaked out of card/")


if __name__ == "__main__":
    unittest.main(verbosity=1 if RECORD else 2)
