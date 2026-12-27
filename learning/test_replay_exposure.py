"""Portable exposure controls with optional integration tests on local pinned inputs."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import torch

from expert_controls import SEEDS, schedule
from expert_model import forecast
from replay_exposure import (
    Inputs,
    checkpoint,
    classes,
    create,
    estimate,
    exposure,
    intervals,
    native,
    partition,
    parts,
    recover,
    step,
    store,
    stream,
    varied,
)


def team(i):
    return tuple(range(i * 6 + 1, i * 6 + 7))


class CohortTests(unittest.TestCase):
    def test_order_and_duplicate(self):
        items = {
            0: (team(1), team(2)),
            1: (team(1), team(2)),
            2: (team(2), team(1)),
            3: (team(20), team(30)),
        }
        swapped = {n: (tuple(reversed(b)), tuple(reversed(a))) for n, (a, b) in reversed(items.items())}
        for seed in range(7):
            a = varied(items, 2, seed)
            self.assertIn(3, a)
            self.assertEqual(a, varied(swapped, 2, seed))
            self.assertEqual(varied(items, 4, seed), [0, 1, 2, 3])
        with self.assertRaises(ValueError):
            varied(items, 7, 1)
        with self.assertRaises(ValueError):
            varied({0: (team(1), (1, 2, 3, 4, 5, 5))}, 1, 1)

    def test_mirror_penalty(self):
        items = {1: (team(4), team(4)), 2: (team(1), team(2))}
        for seed in range(15):
            self.assertEqual(varied(items, 1, seed), [2])

    def test_connected_components(self):
        items = {
            10: (team(4), team(1)),
            20: (team(3), team(6)),
            60: (team(1), team(6)),
            100: (team(7), team(8)),
        }
        keys = classes(items)
        self.assertTrue(keys[0] == keys[1] == keys[2] != keys[3])
        diff = np.array([1.0, 1.0, 1.0, -1.0])
        self.assertEqual(intervals(diff, keys), dict(groups=2, largest=3, interval=[-1.0, 1.0]))
        self.assertEqual(intervals(np.zeros(4), keys)["interval"], [0.0, 0.0])

    def test_scaling(self):
        self.assertEqual(exposure(78769, 78769), 1600)
        self.assertEqual(exposure(14966, 78769), 304)
        with self.assertRaises(ValueError):
            exposure(200, 199)

    def test_probabilities(self):
        m = torch.zeros(3, 10, dtype=torch.long)
        m[:, 0] = torch.arange(3)
        m[:, 6] = torch.tensor([0, 1, 2])
        m[:, 7] = torch.tensor([1, 1, 0])
        m[2, 8] = 1
        adjust = estimate(tuple(torch.zeros(3, k) for k in [3, 2, 2, 1]), m)
        np.testing.assert_allclose(adjust["logLoss"][1], np.log(6))
        np.testing.assert_allclose(adjust["jointBrier"][1], 1 - 1 / 6)
        np.testing.assert_allclose(adjust["switchBias"][1], [1 / 3, 1 / 3, -2 / 3])
        self.assertEqual(len(adjust["moveAccuracy"][0]), 2)

    def test_sealed_result(self):
        with TemporaryDirectory() as d:
            target = Path(d) / "score"
            store(target, {"z": 4, "a": 2})
            store(target, {"a": 2, "z": 4})
            with self.assertRaises(ValueError):
                store(target, {"z": 9})
            with self.assertRaises(ValueError):
                store(target, {"z": float("nan")})

    def test_invalid_inputs(self):
        with TemporaryDirectory() as d:
            file = Path(d) / "other"
            file.write_bytes(b"incorrect data")
            cfg = Inputs(file, file, file, file)
            with self.assertRaises(ValueError):
                cfg.identity()
            for which in (0, 1, 2):
                with self.assertRaises(ValueError):
                    partition(which, cfg)

    def test_unequal_length(self):
        meta = torch.zeros(10, 10, dtype=torch.long)
        meta[1:, 0] = 1
        meta[1:, 6] = 2
        meta[1:, 8] = 1
        meta[0, 7] = 1
        estimates = estimate(tuple(torch.zeros(10, k) for k in [3, 2, 2, 1]), meta)
        ids, bias = estimates["switchBias"]
        np.testing.assert_array_equal(ids, [0, 1])
        np.testing.assert_allclose(bias, [1 / 3, -2 / 3])
        self.assertAlmostEqual(float(bias.mean()), -1 / 6)


@unittest.skipUnless(os.environ.get("OU_EXPOSURE_TEST_INPUTS"), "optional local integration suite")
class FitChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(3)
        torch.use_deterministic_algorithms(True)
        cls.config = Inputs(
            *(Path(os.environ["OU_EXPOSURE_" + key]) for key in ("ROWS", "VOCABULARY", "BASES", "NATIVE"))
        )
        cls.config.identity()
        cls.meta, cls.x, cls.teams = partition(0, cls.config)

    def test_same_broad_and_small_batches(self):
        for arm in ("both", "random", "broad"):
            a, b, w, r = stream(self.meta, self.teams, arm, SEEDS[0])
            u, v, weight = schedule(self.meta, arm, SEEDS[0])
            self.assertTrue(torch.equal(a, u) and torch.equal(b, v) and torch.equal(w, weight))
            self.assertEqual(r["games"], 1415 if arm == "broad" else 255)

    def test_varied_has_no_label_preference(self):
        a, b, w, r = stream(self.meta, self.teams, "varied", SEEDS[0])
        groups = self.meta.clone()
        groups[:, 3] = 1 - groups[:, 3]
        groups[:, 6:10] = 0
        c, d, z, t = stream(groups, self.teams, "varied", SEEDS[0])
        self.assertTrue(torch.equal(a, c) and torch.equal(b, d) and torch.equal(w, z) and r == t)
        groups[0, 1] = 1
        with self.assertRaises(ValueError):
            stream(groups, self.teams, "varied", SEEDS[0])

    def test_restart_and_native(self):
        a, b, w, info = stream(self.meta, self.teams, "both", SEEDS[1])

        def model():
            return create(self.config.vocabulary, self.meta, self.x, a, SEEDS[1], info["steps"])

        inputs = self.meta, self.x, w
        learner = model()
        step(learner, inputs, b[0])
        with TemporaryDirectory() as scratch:
            p = Path(scratch) / "checkpoint"
            data = checkpoint(p, learner)
            x = self.x[a[:100]]
            check = native(forecast(learner[0], x), x, p / "expert.safetensors", self.config.native)
            self.assertTrue(check["maximum"] < 1e-4 and not check["topChange"])
            step(learner, inputs, b[1])
            expected = parts(learner)[-1]
            twin = model()
            recover(p, data, twin)
            step(twin, inputs, b[1])
            self.assertEqual(expected, parts(twin)[-1])
            with (p / "meta.json").open("ab") as f:
                f.write(b" ")
            with self.assertRaises(ValueError):
                recover(p, data, twin)


if __name__ == "__main__":
    unittest.main()
