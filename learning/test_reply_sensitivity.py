import copy
import itertools
import json
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path

from reply_sensitivity import contrasts, table, grids, describe, load


class TestReplySensitivity(unittest.TestCase):
    def setUp(self):
        self.row = dict(seed=100, index=0, observed=["switch 2", "move 4"],
                        proposals=[dict(action="move 2", fallback=False),
                                   dict(action="move 3", fallback=False)])
        self.row["orderPairs"] = [["move 2", "move 3"], ["switch 2", "move 3"],
                                  ["move 2", "move 4"], ["switch 2", "move 4"]]
        self.outcomes = [dict(draw=d, actions=a, winner="p1" if j in (0, 3) else "p2",
                              fallbacks=0, unavailable=0)
                         for d in (1, 0) for j, a in enumerate(self.row["orderPairs"])]
        self.same = [1, 0, 0, 1]
        self.reverse = [0, 1, 1, 0]

    def test_symmetry_and_bounds_for_all_single_draw_results(self):
        for grid in itertools.product((0, 0.5, 1), repeat=4):
            i, a, b = contrasts(grid)
            self.assertLessEqual(abs(i), 2)
            self.assertEqual((a[1] - a[0]) + (b[1] - b[0]), 0)
            self.assertEqual(i, grid[0] + grid[3] - grid[1] - grid[2])
        with self.assertRaises(ValueError):
            contrasts([1, 2, 0, 1])

    def test_no_effect_or_tied_column_does_not_reverse(self):
        for example in ([0.5] * 4, [0, 1, 0, 1]):
            c, e = table([example, example])
            self.assertEqual(c["zero"], 1)
            self.assertEqual(e["product"], 0)
            self.assertEqual(c["p1Reversed"] + c["p2Repeated"], 0)
        c, _ = table([[1, 1, 1, 0]] * 2)
        self.assertEqual(c["p1Reversed"] + c["p2Reversed"], 0)

    def test_strict_crossover_and_cancellation(self):
        c, e = table([self.same, self.same])
        self.assertEqual((c["p1Repeated"], c["p2Repeated"]), (1, 1))
        self.assertEqual(e["product"], 4)
        c, e = table([self.same, self.reverse])
        self.assertEqual(e["product"], -4)
        self.assertEqual(e["singleSquare"], 4)
        self.assertEqual(e["meanSquare"], 0)
        self.assertEqual((c["p1Repeated"], c["p2Repeated"]), (0, 0))
        c, e = table([self.same, [0.5] * 4])
        self.assertEqual((c["p1Reversed"], c["p1Repeated"]), (1, 0))
        self.assertEqual(e["product"], 0)
        self.assertEqual(e["meanSquare"], 1)

    def test_both_replies_must_differ_and_every_cell_must_be_valid(self):
        row, outcomes = self.row, self.outcomes
        self.assertEqual(grids(row, list(reversed(outcomes))), [self.same, self.same])
        for bad in (outcomes[:-1], [outcomes[1]] + outcomes[1:]):
            with self.assertRaises(ValueError):
                grids(row, bad)
        for cause in ("fallbacks", "unavailable"):
            bad = copy.deepcopy(outcomes)
            bad[0][cause] = 1
            self.assertIsNone(grids(row, bad))
        for value in ("move 2", None):
            self.assertIsNone(grids(dict(row, observed=[value, "move 4"]), outcomes))
        altered = dict(row, orderPairs=row["orderPairs"][:-1])
        with self.assertRaises(ValueError):
            grids(altered, outcomes)

    def test_source_weighting_and_input_seal(self):
        rows = [dict(self.row, seed=i, index=int(i > 1)) for i in range(3)]
        logs = [dict(seed=i, outcomes=copy.deepcopy(self.outcomes)) for i in range(3)]
        for o in logs[2]["outcomes"]:
            o["winner"] = "tie"
        report = {"results": {"changedReplyInteraction": dict(comparisons=6, clusters=2, equal=2)}}
        result = describe(dict(rows=rows), dict(rows=logs), report)
        self.assertEqual(result["sources"], 2)
        self.assertEqual(result["conditions"], 3)
        self.assertEqual(result["metrics"]["product"]["mean"], 2)
        self.assertEqual(result["metrics"]["p2Reversed"]["mean"], 0.5)
        self.assertEqual(result["metrics"]["signCovariance"]["mean"], 0.25)
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            (dest / "data").mkdir()

            def record(name, payload):
                raw = json.dumps(dict(key="fixture", **payload)).encode()
                (dest / "data" / (name + ".json")).write_bytes(raw + b"\n")
                return sha256(raw).hexdigest()

            h = record("mapped", dict(rows=rows))
            h = record("played", dict(mapped=h))
            record("audited", dict(played=h, rows=logs))
            fingerprint = sha256((dest / "data/audited.json").read_bytes()).hexdigest()
            (dest / "report.json").write_text(json.dumps(dict(report, key="fixture", verified=fingerprint)))
            self.assertEqual(load(dest), result)
            record("mapped", dict(rows=rows[::-1]))
            with self.assertRaisesRegex(ValueError, "commitment"):
                load(dest)
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                describe(dict(rows=[rows[0]] * 3), dict(rows=logs), report)
