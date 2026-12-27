import unittest
import numpy as np
import torch
from forecast_folds import grouped
from prepare_forecast import canonical, cohort
from expert_model import WIDTH, ROW, GLOBAL
from response_calibration import (history, fit_static, static, prior, distributions, tasks,
                                  estimates, fit, observed, TILT, MODES, TASKS)


class Response(unittest.TestCase):
    def setUp(self):
        self.y = np.array([1, 1, 1, 0, 0, 1, 0, 0])
        self.turn = np.array([1, 1, 2, 2, 3, 3, 1, 2])
        self.people = np.array([8, 9, 8, 9, 8, 9, 10, 10])
        self.q = np.full(8, .4)
        self.weights = [0.1, 0.1, 0.6, 0.1, 0.1]

    def simulate(self, y, peer=False, take=None):
        if take is None:
            take = np.ones(len(y), dtype=bool)
        return history(self.q, y, take, self.people, self.turn, self.weights, peer)

    def test_no_lookahead_even_with_placebo(self):
        for peer in [False, True]:
            raw = self.simulate(self.y, peer)
            for j, _ in enumerate(self.turn):
                later = (self.turn >= self.turn[j]) | (self.people // 2 != self.people[j] // 2)
                changed = self.y.copy()
                changed[later] = 1 - changed[later]
                take = ~later
                self.assertEqual(raw[j], self.simulate(changed, peer)[j])
                self.assertEqual(raw[j], self.simulate(changed, peer, take)[j])
            np.testing.assert_array_equal(raw[self.turn == 1], .4)
        changed = self.y.copy()
        changed[1::2] = 1 - changed[1::2]
        np.testing.assert_array_equal(self.simulate(changed)[[0, 2, 4]], self.simulate(self.y)[[0, 2, 4]])

    def test_bayes_update_and_rebound(self):
        raw = self.simulate(self.y)
        likelihood = (self.q[0] + self.q[0] * (1-self.q[0]) * TILT) * self.weights
        expected = .4 + .24 * (likelihood @ TILT) / likelihood.sum()
        self.assertAlmostEqual(raw[2], expected)
        self.assertGreater(raw[4], raw[2])
        self.assertLess(raw[5], raw[3])
        self.assertLess(raw[7], .4)
        self.assertEqual(self.simulate(self.y, True)[7], .4)
        self.assertTrue(np.all((raw > .2) & (raw < .7)))
        self.turn[3] = self.turn[1]
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            self.simulate(self.y)

    def test_balanced_mixture_and_static_fit(self):
        weights = prior(self.q, self.y, self.people)
        self.assertAlmostEqual(sum(weights), 1)
        self.assertAlmostEqual(weights @ TILT, 0)
        c = np.zeros((8, 3))
        params = fit_static(self.q, c, self.y, self.people // 2)
        p = static(params, self.q, c)
        self.assertTrue(np.all(np.isfinite(p)))
        self.assertTrue(np.all(p < .4))  # 2/3 and 0 for equally weighted games
        with self.assertRaises(ValueError):
            fit_static(self.q, c, self.y + 2, self.people)

    def test_every_subset_is_disjoint_in_either_seat(self):
        m = torch.zeros((12, 10), dtype=torch.long)
        m[:, 0] = torch.arange(len(m))
        x = torch.zeros((12, WIDTH))
        x[:, :-GLOBAL:ROW] = torch.arange(1,145).reshape(-1, 12).float()
        x[8, 6*ROW:-GLOBAL:ROW] = x[2, :6*ROW:ROW].flip(0)
        parts = grouped(m, x, list(range(150)))
        for a, b in parts:
            self.assertFalse((a & b).any())
            self.assertFalse((a[2] and b[8]) or (a[8] and b[2]))
        m[7, 1] = 1
        with self.assertRaisesRegex(ValueError, 'Training'):
            grouped(m, x, list(range(150)))

    def test_every_public_prefix_must_show_the_same_lineups_even_across_forms(self):
        m = torch.zeros((2, 10), dtype=torch.long)
        x = torch.zeros((2, WIDTH))
        x[0, :-GLOBAL:ROW] = torch.arange(1, 13).float()
        x[1, :-GLOBAL:ROW] = torch.arange(12, 0, -1).float()
        ids = list(range(16))
        ids[13] = 12
        x[1, 0] = 13
        self.assertEqual(len(canonical(m, x, ids)), 1)
        for invalid in (-1., 0., 2.5, float('nan'), 11., 14., 16.):
            x[1, 0] = invalid
            with self.assertRaises(ValueError):
                canonical(m, x, ids)

    def test_inner_and_external_games_and_previews_disjoint(self):
        m = torch.zeros((13, 10), dtype=torch.long)
        m[:, 0] = torch.arange(13)
        m[-1, 1] = 1
        x = torch.zeros((13, WIDTH))
        x[:, :-GLOBAL:ROW] = torch.arange(1, 157).reshape(-1, 12).float()

        def split():
            return cohort(m[:-1], x[:-1], m[-1:], x[-1:], list(range(157)))

        self.assertEqual(len(split()), 5)
        m[-1, 0] = 0
        with self.assertRaisesRegex(ValueError, 'Repeated game'):
            split()
        m[-1, 0] = 12
        x[-1, 6*ROW:-GLOBAL:ROW] = x[6, :6*ROW:ROW].flip(0)
        with self.assertRaisesRegex(ValueError, 'Validation preview'):
            split()
        m[-1, 1] = 2
        with self.assertRaisesRegex(ValueError, 'partition'):
            split()

    def test_class_masks_and_preserving_each_move_group(self):
        torch.manual_seed(22)
        x = torch.zeros((6, WIDTH))
        x[:, 1:5] = torch.tensor([[0,0,0,0], [3,0,0,0], [2,4,0,0], [1,2,3,0],
                                  [1,2,3,4], [4,2,1,0]])
        x[2, -GLOBAL + 14] = 1
        x[1, -GLOBAL + 10] = 1
        logits = (torch.randn(6, 3), torch.randn(6, 10), torch.randn(6, 5), None)
        logits[0][1, 1] = logits[0][2, 2] = -100.
        data = tasks(x, *logits[:2])
        probs = {k: t.probability.copy() for k, t in data.items()}
        raw = distributions(x, logits, probs)
        for p, score in zip(raw, logits[:3], strict=True):
            torch.testing.assert_close(p, score.double().softmax(1), atol=1e-13, rtol=1e-13)
        for k in TASKS:
            probs[k][data[k].eligible] = .75
        kind, move, switch = distributions(x, logits, probs)
        self.assertAlmostEqual(kind[0, 2].item(), .75)
        self.assertAlmostEqual(kind[0, 1].item(), .25*.75)
        self.assertAlmostEqual(move[2, 2].item()+move[2, 4].item(), .75)
        self.assertAlmostEqual((move[2, 2]/move[2, 4]).item(), (raw[1][2, 2]/raw[1][2, 4]).item())
        self.assertAlmostEqual((move[2, 5]/move[2, 6]).item(), (raw[1][2, 5]/raw[1][2, 6]).item())
        torch.testing.assert_close(move[[0, 4]], raw[1][[0, 4]])
        torch.testing.assert_close(switch, raw[2])
        probs["switch"][2] = .5
        with self.assertRaisesRegex(ValueError, 'bench'):
            distributions(x, logits, probs)
        probs["switch"][2] = data["switch"].probability[2]
        probs["tera"][1] = .01
        with self.assertRaisesRegex(ValueError, 'Tera'):
            distributions(x, logits, probs)

    def test_changes_do_not_see_current_action(self):
        x = torch.zeros((8, WIDTH))
        x[:, 1] = 2
        x[:, -GLOBAL + 41] = torch.tensor(self.turn) / 80
        meta = torch.zeros((8, 10), dtype=torch.long)
        meta[:, 6] = torch.tensor([0, 2, 1, 0, 1, 2, 0, 2])
        meta[:, 7] = torch.tensor([2, 0, 4, 2, 3, 0, 5, 0])
        data = tasks(x, torch.zeros(8, 3), torch.zeros(8, 9))
        for key, task in data.items():
            y, take = observed(key, meta, x)
            fitted = fit(task, y, take, self.people)
            values = estimates(fitted, task, y, take, self.people, self.turn)
            for i in range(len(y)):
                edited = meta.clone()
                later = self.turn >= self.turn[i]
                edited[later, 6:8] = torch.tensor([1, 2])
                yy, flag = observed(key, edited, x)
                alt = estimates(fitted, task, yy, flag, self.people, self.turn)
                for mode in MODES:
                    self.assertEqual(values[mode][i], alt[mode][i])


if __name__ == "__main__":
    unittest.main()
