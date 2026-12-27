import unittest

import torch

from expert_model import MOVES, SPECIES, species_prior
from expert_support import frequencies, tables


class Priors(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(2)
        self.x = torch.zeros(7, 10)
        self.x[:, 0] = torch.tensor([1, 1, 1, 1, 1, 1, 2])
        self.meta = torch.zeros(7, 10, dtype=torch.long)
        self.meta[:, 0] = torch.tensor([0, 0, 0, 0, 1, 1, 1])
        self.meta[:, 5] = torch.tensor([0, 0, 1, 1, 0, 0, 0])
        self.meta[:, 7] = torch.tensor([3, 3, 3, 4, 3, 0, 3])
        self.meta[5, 6] = 2

    def test_repeats_are_per_game_seat_member_and_move(self):
        repeats, unique = frequencies(self.meta, self.x)
        self.assertEqual((int(repeats[1, 3]), int(unique[1, 3])), (4, 3))
        self.assertEqual(int(unique[1, 4]), 1)
        self.assertEqual(int(unique[2, 3]), 1)
        self.assertEqual(int(unique.sum()), 5)
        self.assertEqual(int(unique[:, 0].sum()), 0)

    def test_smoothing_preserves_proposals_and_baseline(self):
        allowed = torch.zeros(SPECIES, MOVES, dtype=torch.bool)
        allowed[1, 3] = True
        got = tables(self.meta, self.x, allowed)
        use = self.meta[:, 6] != 2
        baseline = species_prior(self.x[use, 0].long(), self.meta[use, 7], MOVES, 16)
        torch.testing.assert_close(got["broad"], baseline, rtol=0, atol=0)
        for p in got.values():
            self.assertTrue(bool((p.exp() > 0).all()))
            torch.testing.assert_close(p.exp().sum(1), torch.ones(SPECIES))
        # Species two has no represented learnset and is never penalized.
        torch.testing.assert_close(got["pool"][2], baseline[2], rtol=0, atol=0)
        self.assertGreater(float(got["pool"][1, 3]), float(baseline[1, 3]))
        self.assertLess(float(got["incidence"][1, 3]), float(baseline[1, 3]))

    def test_forbid_validation_and_test(self):
        for split in [1, 2]:
            self.meta[0, 1] = split
            with self.assertRaisesRegex(ValueError, "training"):
                frequencies(self.meta, self.x)


class FrozenForecast(unittest.TestCase):
    def test_only_prior_may_change(self):
        from expert_frozen import verify_replacement

        original = dict(prior=torch.zeros(2), head=torch.ones(1))
        prior = torch.ones(2)
        updated = dict(original, prior=prior)
        verify_replacement(original, updated, prior)
        for bad in (
            original,
            dict(updated, head=torch.zeros(1)),
            dict(updated, other=prior),
            dict(updated, head=torch.ones(1, dtype=torch.float64)),
        ):
            with self.assertRaises(ValueError):
                verify_replacement(original, bad, prior)
