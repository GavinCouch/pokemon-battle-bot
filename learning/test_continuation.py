"""Guard the separation between game labels and action features."""
from types import SimpleNamespace
import unittest

import numpy as np
import torch

from continuation import Prior, SIZE, WIDTH, check_split, decode, metrics


class Tests(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(42)
        self.data = np.zeros((4, SIZE), dtype="<f4")
        self.data[:, 0] = [0, 0, 1, 1]
        self.data[:, 2:16] = -100
        self.data[:, 2:4] = [0, -1.5]
        self.data[:, 16:16+2*WIDTH] = np.random.default_rng(42).normal(size=(4, 2*WIDTH))

    def test_game_and_outcome_are_never_features(self):
        other = self.data.copy()
        other[:, :2] = [99, 1]
        for a, b in zip(decode(self.data), decode(other)):
            torch.testing.assert_close(a, b)
        x, legal, targets = decode(self.data)
        self.assertTrue((targets[~legal] == 0).all())
        torch.testing.assert_close(targets.sum(1), torch.ones(4))
        torch.testing.assert_close(Prior()(x), x[..., 0])

    def test_changing_slot_order_preserves_the_loss(self):
        net = Prior()
        torch.nn.init.normal_(net.out.weight)
        mod = self.data.copy()
        mod[:, 2:16] = self.data[:, 2:16][:, ::-1]
        mod[:, 16:] = self.data[:, 16:].reshape(4, 14, WIDTH)[:, ::-1].reshape(4, -1)
        for a, b in zip(metrics(net, self.data), metrics(net, mod)):
            torch.testing.assert_close(a, b)
        metrics(net, self.data)[0].mean().backward()
        self.assertTrue(all(torch.isfinite(p.grad).all() for p in net.parameters()))

    def test_reject_broken_examples(self):
        for col, val in [(3, -100), (3, -21), (4, 1), (2, -2),
                         (16+WIDTH*2, 1), (16, np.nan), (3, np.inf)]:
            rows = self.data.copy()
            rows[0, col] = val
            with self.assertRaises(ValueError):
                decode(rows)
        with self.assertRaises(ValueError):
            decode(self.data[:, :-1])

    def test_whole_game_holdout(self):
        data = SimpleNamespace(rows=self.data, meta={"games": 2}, split=2)
        check_split(data)
        data.split = 1
        with self.assertRaisesRegex(ValueError, "boundary"):
            check_split(data)
        data.split = 2
        for value in [1, 2, -1, 0.5, np.nan]:
            data.rows[1, 0] = value
            with self.assertRaises(ValueError):
                check_split(data)


if __name__ == '__main__':
    unittest.main()
