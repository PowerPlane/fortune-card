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
import unittest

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
    "phone-in-the-way": dict(fortune=UNCERTAIN, rf_busy=[(6400, 6430)]),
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


def simulate(board, fortune=UNCERTAIN, virgin=False, counter=None, tag_digit=None,
             blows=(), rf_busy=(), taps=(), erratum=True, extra=(), fresh=False):
    key = (board, fortune, virgin, counter, tag_digit, tuple(blows), tuple(rf_busy),
           tuple(taps), erratum, tuple(extra))
    if key in _cache and not fresh:
        return _cache[key]
    binary = os.path.join(BUILD, "pond-f%d" % fortune)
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

    # Today's firmware hangs here: its timed sleep never returns from a second
    # call in one boot, and this path sleeps more than once. The simulator
    # reproduces that with the fault megaTinyCore's errata notes describe.
    @unittest.expectedFailure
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

    # Today's firmware hangs here: its timed sleep never returns from a second
    # call in one boot, and this path sleeps more than once. The simulator
    # reproduces that with the fault megaTinyCore's errata notes describe.
    @unittest.expectedFailure
    def test_an_arm_that_could_not_be_written_says_so_and_holds_nothing_live(self):
        t = scenario("v02", "claim-cannot-arm")
        # Three hard blinks of every bank at once: nothing else looks like it.
        blink = t.find(r"^leds bank0=330\.000ms bank1=330\.000ms .* bank8=330\.000ms")
        self.assertEqual(1, len(blink), "no failure blink\n" + t.tail(40))
        self.assertEqual("asleep for good", t.ending)

    # Today's firmware hangs here: its timed sleep never returns from a second
    # call in one boot, and this path sleeps more than once. The simulator
    # reproduces that with the fault megaTinyCore's errata notes describe.
    @unittest.expectedFailure
    def test_a_claim_that_will_not_clear_is_retried_for_about_a_minute(self):
        t = scenario("v02", "claim-cannot-disarm")
        self.assertIn("&g=0001&", t.tag_url, "the scenario no longer leaves the claim stuck")
        retries = t.find(r"^sleep power-down: woke on the PIT x(1|2|4|8|16|32), ")
        self.assertGreaterEqual(len(retries), 6 + 5)


class SleepingForGood(unittest.TestCase):
    def test_a_v02_card_goes_to_sleep_with_nothing_left_on(self):
        for name in ("uncertain", "fire-blown-out", "claim"):
            with self.subTest(scenario=name):
                t = scenario("v02", name)
                self.assertEqual("asleep for good", t.ending)
                self.assertEqual([], t.leaks)


if __name__ == "__main__":
    unittest.main(verbosity=1 if RECORD else 2)
