import unittest
import numpy as np

from expert_openings import opening
from expert_forks import analyze, interval
from expert_model import GLOBAL, ROW, WIDTH


class TestPublicOpenings(unittest.TestCase):
    def test_turn_one_parity(self):
        x = np.zeros((2, WIDTH), np.float32)
        mons = x[:, :-GLOBAL].reshape(2, 2, 6, ROW)
        mons[:, :, :, 7] = 1
        mons[:, :, 0, 8] = 1
        mons[0, :, :, 0] = np.arange(12).reshape(2,6) + 1
        mons[1] = mons[0, ::-1]
        x[:, -GLOBAL + 42] = 1
        self.assertEqual(opening(x)["slots"][1][-1], 12)
        x[0, -GLOBAL + 8] = 1
        with self.assertRaises(ValueError):
            opening(x)
        x[1, -GLOBAL + 24] = 1
        self.assertTrue(opening(x)["state"])
        mons[:, :, 0, 1] = 33
        with self.assertRaises(ValueError):
            opening(x)

    def test_repeated_futures_cannot_inflate_n(self):
        out = interval([(5, 1, 0)] * 90 + [(6, 0, 1)])
        self.assertEqual(out["clusters"], 2)
        self.assertEqual(out["change"], 0)
        self.assertEqual(out["means"], [.5, .5])

    def test_crosses_and_replies(self):
        proposals = [{"action": "move 1", "fallback": False}]*2
        pairs = [[l,r] for l in ("move 1", "switch 2") for r in ("move 1", "move 2")]
        row = dict(index=3, seed=1, world=0, observed=pairs[-1], proposals=proposals,
                   fold=1, knockout=True, high=False, orderPairs=pairs)
        games = [
            dict(actions=a, winner=w, draw=d, turns=1, searched=0, forced=0, later=0, orders=4,
                 events=12, fallbacks=0, unavailable=0)
            for a, w in zip(pairs, ("p1","p2","p1","p1"))
            for d in (0,1)
        ]
        def result():
            return analyze({"rows":[row], "stats":{"branches":8}}, {"rows":[dict(seed=1,outcomes=games)]})
        # p1 goes from win to win against the bot. p2 goes from loss to win.
        self.assertEqual(result()["results"]["all"]["change"], .5)
        self.assertEqual(result()["results"]["p2"]["change"], 1.)
        self.assertEqual(result()["results"]["interaction"]["change"], 0.)
        games[1]["unavailable"] = 1
        self.assertNotIn("all", result()["results"])
        self.assertEqual(result()["results"]["adverse"]["change"], -1)
        games.pop()
        with self.assertRaises(ValueError):
            result()


if __name__ == "__main__":
    unittest.main()
