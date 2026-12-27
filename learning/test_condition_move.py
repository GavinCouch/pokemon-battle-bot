import unittest
import torch
from condition_move import count_pairs, evidence, lift, rebalance
from expert_model import MOVES


def sample():
    choices = [(0, 0, 1), (0, 0, 2), (0, 0, 2), (0, 1, 3), (1, 0, 1), (1, 0, 2), (1, 1, 3)]
    meta = torch.zeros(len(choices), 10, dtype=torch.int64)
    meta[:, [0, 5, 7]] = torch.tensor(choices)
    raw = torch.zeros(len(meta), 8)
    raw[:, 0] = 42
    return meta, raw


class Conditioning(unittest.TestCase):
    def test_unit_is_player_game_member(self):
        meta, x = sample()
        n, m, c, ignored = count_pairs(meta, x)
        self.assertEqual((n[42], m[42, 2], c[42, 1, 2], c[42, 1, 3], ignored), (4, 2, 2, 0, 0))
        table = lift((n, m, c, ignored))
        self.assertGreater(table[42, 1][2], 0.0)
        self.assertLess(table[42, 1][3], 0.0)
        meta[0, 1] = 1
        with self.assertRaises(ValueError):
            count_pairs(meta, x)

    def test_not_affected_by_other_fields(self):
        table = lift(count_pairs(*sample()))
        _, x = sample()
        x[:4, 1:5] = torch.tensor([[1, 0, 0, 0], [1, 2, 0, 0], [1, 2, 3, 4], [2, 1, 0, 0]])
        a, b = evidence(table, x)
        x[:, 5:] = 300
        c, d = evidence(table, x)
        self.assertTrue(torch.equal(a, c) and torch.equal(b, d))
        self.assertTrue(torch.equal(b[1], b[3]))
        self.assertTrue(torch.equal(b[2], b[4]) and (b[2] == 0).all())

    def test_redistribute_unseen_only(self):
        table = lift(count_pairs(*sample()))
        x = torch.tensor([[42, 1, 0, 0, 0], [42, 4, 0, 0, 0], [31, 1, 0, 0, 0], [42, 1, 2, 3, 4]])
        a, b = evidence(table, x)
        raw = torch.zeros(len(x), MOVES, dtype=torch.float64)
        raw[0, 1] = 6
        raw[0, 4] = -20
        original = raw.clone()
        self.assertTrue(torch.equal(raw, rebalance(raw, a, b, 0)))
        q = rebalance(raw, a, b, 0.5)
        self.assertTrue(torch.equal(original, raw) and torch.equal(raw[1:], q[1:]))
        torch.testing.assert_close(raw.softmax(1)[a], q.softmax(1)[a])
        self.assertTrue(q[0, 2] > q[0, 3] and q.isfinite().all())


if __name__ == "__main__":
    unittest.main()
