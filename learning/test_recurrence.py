import unittest
import numpy as np
import torch
from expert_model import GLOBAL, ROW
from recurrence import groups, select


class Tests(unittest.TestCase):
    def case(self):
        x = torch.zeros(16, 12 * ROW + GLOBAL)
        meta = torch.zeros(16, 10, dtype=torch.long)
        meta[:, 0] = torch.arange(16) // 8
        meta[:, 5] = torch.arange(16) % 2
        meta[:, 4] = (torch.arange(16) // 2) % 4 + 1
        board = x[:, : 12 * ROW].view(16, 12, ROW)
        board[:, :, 0] = torch.arange(12) + 1
        board[:, 0, 6] = 1.0
        board[:, 6, 6] = 0.7
        x[:, -GLOBAL + 41] = meta[:, 4].float() / 80
        board[4:6, 0, 6] = 0.6
        board[10:12, 6, 35] = 1
        x[14:, -GLOBAL + 10] = 1.0
        return meta, x

    def test_occurrences_exclude_clock_labels_and_outcome(self):
        meta, x = self.case()
        group, keep, reuse = groups(meta, x)
        self.assertEqual(keep.sum(), 10)
        self.assertFalse(keep[2])
        self.assertTrue(keep[4])
        self.assertTrue(keep[10])
        self.assertTrue(keep[15])
        self.assertTrue((reuse == 4).all())
        meta[:, 3] = 1
        meta[:, 6:] = 3
        changed = groups(meta, x)
        for a, b in zip(changed, (group, keep, reuse)):
            np.testing.assert_array_equal(a, b)
        meta[4, 1] = 1
        with self.assertRaises(ValueError):
            groups(meta, x)

    def test_count_matched_control_by_seat(self):
        meta, x = self.case()
        info = groups(meta, x)
        expected = np.bincount(info[0][info[1]])
        for arm in ["first", "joint", "count"]:
            rows, index, weights = select(meta, info, arm, 173, 13, 8)
            np.testing.assert_array_equal(np.bincount(info[0][rows]), expected)
            self.assertTrue(torch.isin(index, rows).all())
            self.assertTrue((weights[index] > 0).all())
            self.assertEqual(tuple(index.shape), (13, 8))
        meta[0, 1] = 2
        with self.assertRaises(ValueError):
            select(meta, info, "count", 173, 3, 8)
