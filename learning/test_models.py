"""Fixed-seed tests for training, view boundaries and model export."""

import gzip
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import torch

from calibration import fit, transform
from network import Policy, expand, GLOBAL, ROW
from train import ROOT, ou_pool, Rollouts, unpack, aux_labels, aux_loss, advantages, terminal_scores, legal_divergence, evaluation
from train_value import Value, REVISION
from imitate import demonstrations, unpack as unpack_teacher


class Tests(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(917)

    def test_ou_teams_reject_another_split_and_hide_preview_from_the_actor(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "teams.json.gz"
            subprocess.run(["node", "scripts/ou-train-pool.mjs", str(path), "train", "8"],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            teams = ou_pool(path, "train")
            self.assertEqual(len(teams), 8)
            with self.assertRaisesRegex(ValueError, "split"):
                ou_pool(path, "dev")
            data = json.loads(gzip.decompress(path.read_bytes()))
            data["format"] = "gen9randombattle"
            path.write_bytes(gzip.compress(json.dumps(data).encode()))
            with self.assertRaisesRegex(ValueError, "Incompatible"):
                ou_pool(path, "train")
        with self.assertRaisesRegex(ValueError, "Invalid OU team pool"):
            Rollouts(2, 1, "self", 99, 30, [])
        small = Rollouts(8, 1, "self", 99, 30, teams)
        parallel = Rollouts(8, 3, "self", 99, 30, teams)
        x, y = small.reset(99), parallel.reset(99)
        for _ in range(36):
            for a, b in zip(x, y):
                np.testing.assert_array_equal(a, b)
            obs, legal, _, _, needs, _ = unpack(x)
            self.assertEqual(legal.shape, (16, 14))
            self.assertTrue(legal[needs].any(axis=1).all())
            self.assertTrue(np.isfinite(obs).all())
            actions = legal.argmax(axis=1).astype(np.int64)
            x, y = small.step(actions), parallel.step(actions)

    def test_champions_ou_rollouts_are_deterministic_and_finite(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "champ.json.gz"
            subprocess.run(["node", "scripts/ou-train-pool.mjs", str(path), "train", "8", "gen9championsou"],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            teams = ou_pool(path, "train")
            self.assertEqual(len(teams), 8)
        small = Rollouts(8, 1, "self", 101, 30, teams, "gen9championsou")
        parallel = Rollouts(8, 3, "self", 101, 30, teams, "gen9championsou")
        x, y = small.reset(101), parallel.reset(101)
        for _ in range(36):
            for a, b in zip(x, y):
                np.testing.assert_array_equal(a, b)
            obs, legal, _, _, needs, _ = unpack(x)
            self.assertEqual(legal.shape, (16, 14))
            self.assertTrue(legal[needs].any(axis=1).all())
            self.assertTrue(np.isfinite(obs).all())
            actions = legal.argmax(axis=1).astype(np.int64)
            x, y = small.step(actions), parallel.step(actions)

    def test_recorded_demos_keep_both_seats_together_and_reverse_the_target(self):
        rows = np.zeros((40, GLOBAL + 14 * ROW + 19), dtype='<f4')
        rows[:, 0] = np.arange(40)
        rows[:, 1] = 1
        rows[:, 3] = .75
        rows[:, 4:6] = 1
        rows[::2, -1] = 1
        rows[1::2, -1] = -1
        meta = dict(format="gen9randombattle", revision=REVISION, dtype="<f4",
                    kind="recorded-search", games=40, pairsPerSource=20,
                    sources=[{}], columns=rows.shape[1])
        with TemporaryDirectory() as folder:
            path = Path(folder) / "demo.bin"
            path.write_bytes((json.dumps(meta) + "\n").encode() + rows.tobytes())
            data = demonstrations(path)
            self.assertEqual(data.split, 38)
            obs, mask, action, outcome, teaching = unpack_teacher(next(data.batches(2)), "cpu")
            self.assertEqual(outcome.tolist(), [1., -1.])
            self.assertEqual(teaching.tolist(), [.5, .5])
            self.assertEqual(mask.sum().item(), 4)
            self.assertEqual(action.tolist(), [0, 0])
            self.assertEqual(obs.shape[1], GLOBAL + 14 * ROW)
            rows[1, 0], rows[2, 0] = 2, 1
            bad = Path(folder) / "bad.bin"
            bad.write_bytes((json.dumps(meta) + "\n").encode() + rows.tobytes())
            with self.assertRaisesRegex(ValueError, "ordered"):
                demonstrations(bad)
            del data
        rows[0, 4] = 0
        with self.assertRaisesRegex(ValueError, "Unavailable"):
            unpack_teacher(rows, "cpu")
        rows[0, 4] = 2
        with self.assertRaisesRegex(ValueError, "mask"):
            unpack_teacher(rows, "cpu")

    def test_win_calibration_is_symmetric_and_recovers_a_known_slope(self):
        x = np.array([-2., -1., -.4, 0., .4, 1., 2.])
        scores = transform(x, 1.4)
        np.testing.assert_allclose(scores + scores[::-1], 1.)
        self.assertAlmostEqual(fit(x, scores), 1.4, places=7)
        self.assertEqual(fit(x * 0, scores), 1.)

    def test_development_batch_records_each_game_and_serializes(self):
        result = evaluation(Policy(32), "cpu", "simple", 80312400, 1, 7, 4)
        parsed = json.loads(json.dumps(result, allow_nan=False))
        self.assertEqual(sum(parsed[k] for k in ("wins", "losses", "ties", "cuts")), 7)
        self.assertEqual(parsed["score"], round((7 + parsed["wins"] - parsed["losses"]) / 14, 5))

    def test_winner_codes_include_native_draw_and_turn_cut(self):
        np.testing.assert_equal(terminal_scores(np.array([0, 1, 2, -1])), [1., 0., 0.5, 0.5])
        with self.assertRaises(ValueError):
            terminal_scores(np.array([3]))

    def test_exploration_penalty_ignores_disabled_actions_and_forced_rows(self):
        valid = torch.tensor([[True, False, True], [False, True, False]])
        logits = torch.tensor([[3., 500., -40.], [-2., 0., 30.]], requires_grad=True)
        loss = legal_divergence(logits.masked_fill(~valid, -1e4).log_softmax(1), valid)
        self.assertTrue(torch.isfinite(loss))
        loss.backward()
        torch.testing.assert_close(logits.grad, torch.tensor([[.25, 0., -.25], [0., 0., 0.]]))
        flat = torch.zeros_like(logits).masked_fill(~valid, -1e4).log_softmax(1)
        self.assertAlmostEqual(legal_divergence(flat, valid).item(), 0.)

    def test_widen_preserves_each_prediction(self):
        small, large = Policy(32), Policy(48)
        torch.nn.init.normal_(small.outcomes.weight, std=.25)
        expand(large, small.state_dict())
        obs, mask, *_ = unpack(Rollouts(8, 1, "self", 547, 50).reset(547))
        inputs = (torch.from_numpy(obs), torch.from_numpy(mask))
        for a, b in zip(small(*inputs), large(*inputs)):
            torch.testing.assert_close(a, b, rtol=1e-5, atol=1e-6)
        with self.assertRaises(ValueError):
            expand(small, large.state_dict())

    def test_training_labels_are_swapped_and_excluded_from_play(self):
        obs, mask, *_ = unpack(Rollouts(12, 1, "self", 133, 50).reset(133))
        expected = obs[np.arange(len(obs)) ^ 1, 154:173]
        target = aux_labels(obs)
        np.testing.assert_equal(target[:, :19], expected)
        np.testing.assert_equal(target[:, :19].sum(axis=1), 1.)
        # Changing the other player's private hand and an action's training
        # label must leave the first seat's policy and predictions identical.
        policy = Policy(32)
        altered = obs.copy()
        altered[1::2] = 0
        altered[::2, GLOBAL + 95::ROW] = 27
        self.assertFalse(np.array_equal(target, aux_labels(altered)))
        before = policy(torch.tensor(obs), torch.tensor(mask))
        after = policy(torch.tensor(altered), torch.tensor(mask))
        for a, b in zip(before, after):
            torch.testing.assert_close(a[::2], b[::2], atol=0, rtol=0)
        loss = aux_loss(torch.zeros_like(torch.tensor(target)), torch.tensor(target))
        self.assertTrue(torch.isfinite(loss))

    def test_advantages_stop_at_game_boundaries(self):
        term = np.array([[0], [1], [0]], dtype=np.float32)
        reward = np.array([[0], [1], [-1]], dtype=np.float32)
        a, y = advantages(torch.zeros(4, 1), reward, term, 1., 1.)
        np.testing.assert_equal(a[:, 0], [1., 1., -1.])
        np.testing.assert_equal(y, a)

    def test_swap_must_reverse_win_estimate(self):
        for width in (128, 192):
            x = torch.randn(64, 2, width)
            model = Value(width)
            torch.testing.assert_close(model(x), -model(x.flip(1)))


if __name__ == "__main__":
    unittest.main()
