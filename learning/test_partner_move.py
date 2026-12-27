import unittest
import torch
import partner_move as pm
from expert_model import ROW, WIDTH, MOVES


def sample():
    meta = torch.tensor(
        [
            [0, 0, 0, 1, 1, 0, 0, 3],
            [0, 0, 0, 1, 2, 0, 0, 3],
            [1, 0, 0, 0, 1, 1, 0, 4],
            [2, 0, 0, 1, 1, 1, 1, 5],
        ]
    )
    x = torch.zeros(len(meta), WIDTH)
    x[:, : ROW * 12 : ROW] = torch.arange(1, 13)
    x[-1, ROW] = 16
    return meta, x


class Partners(unittest.TestCase):
    def test_first_prefix_and_once_per_member(self):
        y, x = sample()
        rows, ignored = pm.members(y, x)
        self.assertEqual(ignored, 0)
        self.assertEqual(len(rows), 3)
        n, _, m, _ = pm.counts(rows, "unique")
        self.assertEqual(n[1], 2.0)
        self.assertEqual(m[1, 3], 0.5)
        n, _, m, _ = pm.counts(rows, "complete")
        self.assertEqual(n[1], 2.0)
        self.assertEqual(m[1, 3], 1.0)
        self.assertEqual(m[1, 4], 0.0)
        self.assertEqual(pm.counts(rows, "repeated")[0][1], 3.0)
        y[-1, 1] = 1
        with self.assertRaises(ValueError):
            pm.members(y, x)

    def test_reveal_quarantine(self):
        y, x = sample()
        x[-1, ROW] = 1
        self.assertEqual(pm.members(y, x)[1], 1)
        y, x = sample()
        # The first observation of actor 2 comes after a public form
        # change. Its teammate roster no longer matches the initial key.
        x[1, 0] = 2
        x[1, ROW] = 18
        self.assertEqual(pm.members(y, x)[1], 1)

    def test_actor_view_only(self):
        y, x = sample()
        table = pm.evidence(pm.counts(pm.members(y, x)[0], "unique"))
        seen = torch.zeros(len(y), MOVES, dtype=torch.bool)
        seen[1, 3] = True
        seen[2, 6:10] = True
        lift = pm.effects(table, x, seen)
        self.assertGreater(lift[0, 3], 0.0)
        self.assertLess(lift[0, 5], 0.0)
        self.assertEqual(lift[1, 3], 0.0)
        self.assertEqual(lift[2].abs().sum(), 0.0)
        self.assertGreater(lift[3, 5], 0.0)
        self.assertEqual(lift[0, 78], 0.0)
        self.assertEqual(pm.effects(table, x, seen, True).abs().sum(), 0.0)
        x[:, 6 * ROW :] = 99
        x[:, 1:ROW] = 88
        x[:, [ROW, 2 * ROW]] = x[:, [2 * ROW, ROW]]
        self.assertTrue(torch.equal(pm.effects(table, x, seen), lift))
        raw = torch.randn(lift.shape, dtype=torch.float64)
        out = pm.pair.rebalance(raw, seen, lift, 1.0)
        self.assertTrue(torch.equal(out[seen], raw[seen]))
        torch.testing.assert_close(out.logsumexp(1), raw.logsumexp(1), atol=1e-12, rtol=0)

    def test_unseen_support(self):
        _, x = sample()
        seen = torch.zeros(len(x), MOVES, dtype=torch.bool)
        self.assertEqual(pm.effects({}, x, seen).abs().sum(), 0.0)
        x[0, 0] = float("nan")
        with self.assertRaises(ValueError):
            pm.effects({}, x, seen)


if __name__ == "__main__":
    unittest.main()
