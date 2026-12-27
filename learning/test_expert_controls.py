import torch
import unittest
from expert_controls import schedule, cohort, roster, ARMS


def fixture():
    rows = []
    for game, ab in enumerate([(0, 0), (1, 0), (1, 1), (2, 2), (0, 2), (2, 1)]):
        for seat, rating in enumerate(ab):
            for turn in range(3 + seat):
                rows.append([game, 0, rating, int(game % 2), turn + 1, seat, 0, 25, 0, 1])
    return torch.tensor(rows)


class Quality(unittest.TestCase):
    def test_scores_do_not_select_outcomes_or_orders(self):
        meta = fixture()
        for a in ARMS:
            x = schedule(meta, a, 1357, steps=7, batch=6)
            altered = meta.clone()
            altered[:, 6:] = 55
            y = schedule(altered, a, 1357, steps=7, batch=6)
            for v, w in zip(x, y, strict=True):
                torch.testing.assert_close(v, w)
            idx, sched, weight = x
            self.assertTrue(torch.isin(sched, idx).all())
            self.assertTrue((weight[idx] > 0).all())
            self.assertEqual(tuple(sched.shape), (7, 6))

    def test_full_and_acting_player_differ(self):
        m = fixture()
        strict, a, b = cohort(m, "both", 14)
        complete = cohort(m, "complete", 14)[0]
        actor = cohort(m, "actor", 14)[0]
        self.assertTrue(torch.equal(a, strict))
        self.assertEqual(m[a, 0].unique().tolist(), [2, 3, 5])
        self.assertEqual(m[b, 0].unique().tolist(), [3])
        self.assertEqual(m[complete, 0].unique().tolist(), [1, 3, 5])
        self.assertTrue((m[actor, 2] > 0).all())
        self.assertGreater(actor.sum(), a.sum())
        self.assertEqual(len(m[cohort(m, "random", 14)[0], 0].unique()), len(m[a, 0].unique()))

    def test_no_missing_seat_or_inconsistent_rating(self):
        m = fixture()
        one = m[m[:, 5] == 0]
        self.assertFalse(cohort(one, "broad", 14)[1].any())
        with self.assertRaises(ValueError):
            cohort(one, "both", 14)
        m[0, 2] = 1
        with self.assertRaises(ValueError):
            roster(m)
        m = fixture()
        m[0, 1] = 1
        with self.assertRaises(ValueError):
            cohort(m, "broad", 14)


class Partitions(unittest.TestCase):
    def test_drop_all_test_games_and_preserve_matched_examples(self):
        from expert_controls import development
        import numpy as np

        rows = np.array(
            [[0, 2, 3], [0, 2, 9], [1, 2, 3], [2, 1, 6], [2, 1, 3], [3, 0, 9]], dtype="<f4"
        )
        np.testing.assert_array_equal(development(rows), [[0, 1, 6], [0, 1, 3], [1, 0, 9]])
        self.assertEqual(rows[3, 0], 2)
        rows[0, 1] = 3
        with self.assertRaises(ValueError):
            development(rows)

    def test_no_missing_fold_and_keep_uncertainty_per_game(self):
        from expert_controls import development, average_by_game, interval
        import numpy as np

        rows = np.array([[0, 2], [1, 0]], dtype="<f4")
        with self.assertRaises(ValueError):
            development(rows)
        y = average_by_game(np.array([1.0, 3.0, 2.0]), np.array([0, 0, 1]))
        np.testing.assert_array_equal(y, [2.0, 2.0])
        self.assertEqual(interval(y, y - 1)["paired95"], [1.0, 1.0])


if __name__ == "__main__":
    unittest.main()
