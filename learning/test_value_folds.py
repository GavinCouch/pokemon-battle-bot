import unittest
import numpy as np
from evaluator_test_set import group_loss, paired, separate


class ValueFolds(unittest.TestCase):
    def test_considers_derived_game_seeds_across_wrap(self):
        step = 0x9E3779B97F4A7C15
        for i in (-3,-2,-1,0,1,2,3):
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                separate((10+i*step) % (1<<64), 4, {10:4})
        for i in (-4,4):
            separate((10+i*step) % (1<<64), 4, {10:4})

    def test_long_games_have_no_extra_weight(self):
        ids = np.array([0,0,0,1])
        a = group_loss(ids,np.array([0.,0.,0.,1.]),2)
        b = group_loss(ids,np.array([.375,.375,.375,.375]),2)
        self.assertEqual(paired(a,b,25)["delta"],-.125)
        self.assertTrue(paired(a,a,25)["degenerate"])
        with self.assertRaises(ValueError):
            group_loss(ids,np.zeros(4),3)
        with self.assertRaises(ValueError):
            group_loss(ids+.5,np.zeros(4),2)

    def test_rejects_misaligned_vectors_or_invalid_labels(self):
        with self.assertRaises(ValueError):
            paired(np.array([0.,1.]),np.ones(1))
        with self.assertRaises(ValueError):
            paired(np.array([np.nan]),np.ones(1))
        with self.assertRaises(ValueError):
            group_loss(np.array([-1]),np.ones(1),1)
