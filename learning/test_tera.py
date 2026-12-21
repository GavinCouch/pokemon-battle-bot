"""Paired outcomes stay together and never enter the inference features."""
import argparse
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch

import train_tera as timing
import report_tera


class TeraTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "test.bin"
        self.data = np.zeros((121, timing.DIM + 6), dtype="<f4")
        self.data[:, 0] = np.arange(len(self.data))
        self.data[:, 1] = 8
        self.data[:, 2] = self.data[:, 0] % 2
        self.data[:, 3] = 2 * (self.data[:, 0] % 4)
        self.data[:, 4] = self.data[:, 2]
        self.data[:, 5] = 1 - self.data[:, 4]
        self.data[:, 6 + 386] = 1
        self.header = {"format": "gen9ou", "schema": "paired-tera-v1", "positions": 200,
                       "seed": 13, "columns": timing.DIM + 6, "dtype": "<f4",
                       "revision": timing.REVISION}
        self.write()

    def write(self):
        with self.path.open("wb") as output:
            output.write((json.dumps(self.header) + "\n").encode())
            self.data.tofile(output)

    def test_observation_is_invariant_to_game_identifiers_and_results(self):
        _, x, labels = timing.read_pairs(self.path)
        self.data[:, 0] += 1
        self.data[:, 1] = 11
        self.data[:, 2] = 1 - self.data[:, 2]
        self.data[:, 3] = (self.data[:, 3] + 2) % 8
        self.data[:, 4:6] = self.data[:, [5, 4]]
        self.write()
        _, y, reversed_labels = timing.read_pairs(self.path)
        self.assertTrue(torch.equal(x, y))
        self.assertTrue(torch.equal(labels, -reversed_labels))
        self.assertEqual(labels[:2].tolist(), [1., -1.])

    def test_inconsistent_or_leaky_records_are_rejected(self):
        for column, value in [(0, 0), (1, 200), (2, 2), (3, 3), (4, .1), (5, -1),
                              (6, np.nan), (134, 7), (6 + 258, 1), (6 + 386, 0),
                              (6 + 350, 128), (6 + 479, 1)]:
            with self.subTest(column=column):
                old = self.data[1, column]
                self.data[1, column] = value
                self.write()
                with self.assertRaises(ValueError):
                    timing.read_pairs(self.path)
                self.data[1, column] = old
        self.write()
        self.path.write_bytes(self.path.read_bytes()[:-1])
        with self.assertRaises(ValueError):
            timing.read_pairs(self.path)
        for key, bad in [("format", "gen9randombattle"), ("revision", "stale"),
                         ("positions", 100), ("columns", 510), ("seed", -1)]:
            old = self.header[key]
            self.header[key] = bad
            self.write()
            with self.assertRaises(ValueError):
                timing.read_pairs(self.path)
            self.header[key] = old

    def test_partition_and_export_are_reproducible(self):
        split = timing.split(len(self.data), 4)
        self.assertEqual(sorted(torch.cat(split).tolist()), list(range(len(self.data))))
        args = argparse.Namespace(data=self.path, out=self.path.with_suffix(".json"),
                                  seed=4, threads=1, epochs=2, expected_pairs=122)
        with self.assertRaisesRegex(ValueError, "Pair count"):
            timing.train(args)
        args.expected_pairs = 121
        with contextlib.redirect_stdout(io.StringIO()):
            timing.train(args)
            original = args.out.read_bytes()
            with self.assertRaises(FileExistsError):
                timing.train(args)
            args.out = args.out.with_name("copy.json")
            timing.train(args)
        self.assertEqual(original, args.out.read_bytes())
        report = json.loads(original)
        self.assertEqual(len(report["hidden"]), timing.DIM * timing.HIDDEN)
        self.assertEqual(report["train_pairs"] + report["validation"]["n"] +
                         report["test"]["n"], 121)
        self.assertEqual(len(report["checks"]["output"]), 8)
        summary = report_tera.report(self.path, args.out)["split"]
        self.assertEqual(summary["all"]["pairs"], report["test"]["n"])
        self.assertAlmostEqual(summary["all"]["gain"], report["test"]["held_to_spent_gain"])
        self.assertIsNone(summary["turns1to5"])
        tampered = dict(report, data_sha256="0"*64)
        args.out.write_text(json.dumps(tampered))
        with self.assertRaisesRegex(ValueError, "Training data"):
            report_tera.report(self.path, args.out)

    def test_paired_effect_credits_only_eligible_interventions(self):
        rng = np.random.default_rng(4)
        score = np.array([.039, .04, .31, -.2, .16])
        table = report_tera.describe(np.array([0., 0., 1., 1., 0.]),
                                     np.array([1., 1., .5, 0., 1.]), score, rng)
        self.assertEqual((table["spend"], table["helped"], table["hurt"]), (3, 2, 1))
        self.assertAlmostEqual(table["gain"], .3)
        self.assertLess(table["gain95"][0], .3)
        self.assertGreater(table["gain95"][1], .3)
        self.assertEqual(report_tera.interval(np.zeros(5), rng), [0., 0.])


if __name__ == "__main__":
    unittest.main()
