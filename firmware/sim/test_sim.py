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
             blows=(), rf_busy=(), taps=(), erratum=True, extra=(), fresh=False,
             firmware="pond"):
    key = (firmware, board, fortune, virgin, counter, tag_digit, tuple(blows), tuple(rf_busy),
           tuple(taps), erratum, tuple(extra))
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
        # The PIT free-runs between calls now, so a stale tick is waiting
        # when the live window starts. It must not count as the first second.
        t = simulate("v02", fortune=GREAT)
        window = t.find(r"^sleep power-down: woke on the PIT x300, (\d+)\.\d+ ms asleep$")
        self.assertEqual(1, len(window))
        asleep_ms = float(re.search(r"x300, ([\d.]+) ms", window[0].text).group(1))
        self.assertGreater(asleep_ms, 299_000)
        self.assertLessEqual(asleep_ms, 300_000)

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

    def test_only_the_card_layer_sees_the_card_key(self):
        for rel in self.sources():
            if "secrets.h" in self.includes(rel):
                with self.subTest(file=rel):
                    self.assertTrue(rel.startswith("card/"), "the key leaked out of card/")


if __name__ == "__main__":
    unittest.main(verbosity=1 if RECORD else 2)
