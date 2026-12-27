"""Synthetic privacy, deduplication, split and forecasting checks."""

import hashlib
import json
import math
import unittest

from visible_cohorts import CLASSES, HEADER, STRATA, report


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def decision(key, day, **overrides):
    row = dict(game=digest("game" + key), events=digest("events" + key),
               players=[digest("p1" + key), digest("p2" + key)],
               teams=[digest("a" + key), digest("b" + key)],
               day=day, ratings=[1800, 2100], tournament=False, seat=1, turn=3,
               choice="move", quality="verified")
    row.update(overrides)
    return row


TRAIN = decision("one", "2025-01-31")
CAL = decision("two", "2025-02-01", choice="tera")
TEST = decision("three", "2025-03-01", choice="switch")
APPROVAL = dict(HEADER, source=digest("synthetic provenance record"))


def export(rows, header=APPROVAL):
    return b"".join(json.dumps(x).encode() + b"\n" for x in [header, *rows])


def run(raw, calibration="2025-02-01", test="2025-03-01", **kwargs):
    # All bytes are generated in this test. Real approval is external.
    return report(raw, hashlib.sha256(raw).hexdigest(), calibration, test, **kwargs)


class Tests(unittest.TestCase):
    def test_review_pin_required_and_checked_before_parsing(self):
        raw = export([TRAIN, CAL, TEST])
        for altered in (raw + b" ", b"not JSON"):
            with self.assertRaisesRegex(ValueError, "approved export"):
                report(altered, hashlib.sha256(raw).hexdigest(), "2025-02-01", "2025-03-01")
        for key in APPROVAL:
            header = {k: v for k, v in APPROVAL.items() if k != key}
            with self.assertRaises(ValueError):
                run(export([TRAIN, CAL, TEST], header))
        for update in (dict(permission="public"), dict(visibility="both-requests"),
                       dict(source="raw username"), dict(format="gen9ubers")):
            with self.assertRaises(ValueError):
                run(export([TRAIN, CAL, TEST], APPROVAL | update))

    def test_private_fields_and_malformed_tokens_fail_closed(self):
        for update in (dict(seed=3), dict(request={}), dict(winner=1),
                       dict(players=["name", "other"]), dict(teams=[digest("one")]),
                       dict(quality="assumed"), dict(choice="move 4"),
                       dict(ratings=[True, 1600]), dict(ratings=[1500, float("nan")]),
                       dict(tournament="no"), dict(seat=True), dict(turn=0),
                       dict(day="2025-02-29"), dict(day="20250131")):
            with self.subTest(update=update), self.assertRaises(ValueError):
                run(export([TRAIN | update, CAL, TEST]))
        raw = export([TRAIN, CAL, TEST]).replace(b'"seat": 1', b'"seat": 2, "seat": 1')
        with self.assertRaisesRegex(ValueError, "Duplicate JSON key"):
            run(raw)

    def test_aliases_repeats_and_conflicts_are_order_independent(self):
        alias = dict(TRAIN, game=digest("alias"))
        other_seat = dict(TRAIN, seat=2, choice="switch")
        rows = [TRAIN, CAL, TEST, TRAIN, alias, other_seat]
        result = run(export(rows))
        self.assertEqual(result["excluded"], {"duplicateRows": 2})
        self.assertEqual(sum(result["decisions"]["train"].values()), 2)
        # An ambiguous second copy disqualifies the entire decision.
        for override in (dict(quality="ambiguous"), dict(choice="tera")):
            conflicted = rows + [alias | override]
            result = run(export(conflicted))
            self.assertEqual(result, run(export(reversed(conflicted))))
            self.assertEqual(result["excluded"]["unusableDecision"], 1)
            self.assertEqual(sum(result["decisions"]["train"].values()), 1)
            self.assertEqual(result["decisions"]["train"]["2000+"], 1)

    def test_conflicting_metadata_or_game_token_quarantines_both_versions(self):
        extra = decision("bad", "2025-01-11")
        for override in (dict(day="2025-02-24"), dict(events=digest("mismatch")),
                         dict(ratings=[1400, 1600])):
            result = run(export([TRAIN, CAL, TEST, extra, extra | override]))
            self.assertGreater(result["excluded"]["conflictingGame"], 0)
            self.assertEqual(result["games"], dict(train=1, calibration=1, test=1))

    def test_disjoint_by_both_seats_and_whole_utc_days(self):
        overlap_player = decision("four", CAL["day"],
                                  players=[digest("new"), TRAIN["players"][0]])
        overlap_team = decision("five", TEST["day"],
                                teams=[CAL["teams"][1], digest("fresh")])
        same_split = decision("six", TRAIN["day"], teams=TRAIN["teams"])
        rows = [overlap_team, TEST, CAL, same_split, TRAIN, overlap_player,
                dict(overlap_player, seat=2)]
        result = run(export(rows))
        self.assertEqual(result, run(export(reversed(rows))))
        self.assertEqual(result["excluded"], {"overlap": 3})
        self.assertEqual(result["games"], dict(train=2, calibration=1, test=1))
        with self.assertRaisesRegex(ValueError, "three disjoint"):
            run(export([TRAIN, overlap_player, TEST]))
        with self.assertRaises(ValueError):
            run(export(rows), test=CAL["day"])

    def test_ambiguous_forced_unrated_and_unreliable_are_quarantined(self):
        extras = [dict(TRAIN, turn=i, quality=quality)
                  for i, quality in enumerate(("ambiguous", "forced", "unreliable"), 4)]
        extras += [dict(TRAIN, turn=7, choice=None),
                   decision("unknown", TRAIN["day"], ratings=[None, 1700]),
                   decision("same", TRAIN["day"], players=[digest("x")] * 2)]
        result = run(export([TRAIN, CAL, TEST] + extras))
        self.assertEqual(result["excluded"], {"unusableDecision": 5, "unreliableIdentity": 1})
        self.assertEqual(result["pooled"], dict(move=.5, tera=.25, switch=.25))

    def test_rating_boundaries_and_unrated_tournaments(self):
        ratings = (1199, 1200, 1499, 1500, 1799, 1800, 1999, 2000, 2100)
        rows = [decision(str(r), TRAIN["day"], ratings=[r, None]) for r in ratings]
        rows.append(decision("event", TRAIN["day"], tournament=True, ratings=[None, None]))
        result = run(export(rows + [CAL, TEST]))
        self.assertEqual(result["decisions"]["train"], dict(zip(STRATA, (1, 2, 2, 2, 2, 1))))

    def test_shrinkage_calibration_and_test_are_diagnostic_only(self):
        result = run(export([TRAIN, CAL, TEST]), strength=3)
        changed = run(export([TRAIN, dict(CAL, choice="move"), dict(TEST, choice="move")]),
                      strength=3)
        self.assertEqual(result["pooled"], changed["pooled"])
        self.assertEqual(result["forecasts"], changed["forecasts"])
        self.assertNotEqual(result["scores"], changed["scores"])
        self.assertAlmostEqual(result["scores"]["test"]["pooled"]["logLoss"], math.log(4))
        self.assertAlmostEqual(result["scores"]["test"]["pooled"]["brier"], .875)
        for group, probs in result["forecasts"].items():
            self.assertEqual(set(probs), set(CLASSES))
            self.assertAlmostEqual(sum(probs.values()), 1.)
            self.assertGreater(min(probs.values()), 0)
            if group == "1800–1999":
                self.assertEqual(probs["move"], .625)
            else:
                self.assertEqual(probs, result["pooled"])
        for token in [TRAIN["game"], TRAIN["events"], *TRAIN["teams"], *TRAIN["players"]]:
            self.assertNotIn(token, json.dumps(result))
        with self.assertRaises(ValueError):
            run(export([TRAIN, CAL, TEST]), strength=0)


if __name__ == "__main__":
    unittest.main()
