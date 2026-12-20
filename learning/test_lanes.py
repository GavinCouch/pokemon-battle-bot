"""Batched advances preserve game boundaries and surface worker failures."""
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
import numpy as np

from lanes import Lanes, lane_seed, validate


class Dummy:
    def __init__(self, batch, threads, bots, seed, cap, teams):
        self.batch = batch

    def reset(self, seed):
        self.n = 0
        self.base = seed
        return self.base, 0

    def step(self, actions):
        if any(actions < 0):
            raise ValueError("rejected")
        self.n += 1
        return (self.base, self.n, actions, actions[::2], actions[1::2], actions[1::2])


class LaneTests(TestCase):
    def test_lane_seeds_and_limits(self):
        self.assertEqual(lane_seed(4, 0), 4)
        self.assertEqual(lane_seed(4, 1), lane_seed(4, 1))
        self.assertEqual(len({lane_seed(i, j) for i in range(100) for j in [0, 1]}), 200)
        for pool, batch, fraction in [(None, 4, .5), ("pool", 1, .5), ("pool", 6, .75)]:
            with self.assertRaises(ValueError):
                validate(SimpleNamespace(ou_pool=pool, batch=batch, old_fraction=fraction,
                                         rollout="pipeline"))

    @patch("lanes.Rollouts", Dummy)
    def test_transition_alignment(self):
        for mode in ["single", "split", "pipeline"]:
            args = SimpleNamespace(rollout=mode, seed=7, batch=4, threads=1)
            with ThreadPoolExecutor(max_workers=1) as worker:
                env = Lanes(args, [], lambda x: x, worker if mode == "pipeline" else None)
                actions = np.arange(48).reshape(6, 8)
                reward = np.full_like(actions, -1)
                ends = np.full_like(actions[:, ::2], -1)
                won = ends.copy()
                def stream():
                    return env.collect(actions, reward, ends, won)
                with self.assertRaises(RuntimeError):
                    next(stream())
                env.reset(941)
                for row, slots, seed, step in stream():
                    self.assertEqual(seed, lane_seed(941, int(slots.start > 0)))
                    self.assertEqual(step, row)
                np.testing.assert_array_equal(reward, actions)
                np.testing.assert_array_equal(ends, actions[:, ::2])
                np.testing.assert_array_equal(won, actions[:, 1::2])
                self.assertTrue(all(turn == 6 for _, turn in env.current))
                actions[-1, -1] = -1
                with self.assertRaisesRegex(ValueError, "rejected"):
                    list(stream())
