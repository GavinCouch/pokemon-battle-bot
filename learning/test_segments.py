"""Compare a paused local OU rollout with the same schedule in one process."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from safetensors.torch import load_file
import torch

from network import Policy
from segments import segment_seed, validate
from training_total import audit
from train import ROOT, parser, run, save


class SegmentTests(unittest.TestCase):
    def test_limits(self):
        p = parser()
        for flags in ["--game-goal 1", "--resume bogus", "--segment -1", "--segment 51",
                      "--segment 50 --stop-after 55", "--segment 50 --stop-after 1050"]:
            with self.assertRaises(ValueError):
                validate(p.parse_args(["--out", "unused", *flags.split()]))
        self.assertEqual(segment_seed(20, 0), 20)
        self.assertEqual(len({segment_seed(20, x) for x in range(100)}), 100)

    def test_resume_population(self):
        self.check_resume("cpu")

    @unittest.skipUnless(os.environ.get("TEST_APPLE_GPU") == "1", "optional Apple GPU test")
    def test_mps_resume(self):
        self.check_resume("mps")

    def test_split_and_pipeline(self):
        self.check_resume("cpu", True)

    @unittest.skipUnless(os.environ.get("TEST_APPLE_GPU") == "1", "optional Apple GPU test")
    def test_pipeline_mps(self):
        self.check_resume("mps", True)

    def check_resume(self, device, pipeline=False):
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            base = Path(tmp)
            pool = base / "pool.gz"
            subprocess.run(["node", "scripts/ou-train-pool.mjs", str(pool), "train", "16"],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            torch.manual_seed(42)
            a, b = base / "a.safetensors", base / "b.safetensors"
            for rival in [a, b]:
                save(Policy(32), rival, 100, 5000, 42, "gen9ou")

            def train(folder, *args):
                out = base / folder
                flags = ["--rollout", "pipeline" if pipeline else "single", "--reproducible", "--out", out, "--ou-pool", pool, "--population", a, b,
                         "--batch", 12, "--threads", 1, "--horizon", 32, "--epochs", 1,
                         "--device", device, "--torch-threads", 1, "--minibatch", 144,
                         "--evaluate", 0, "--save", 1, "--report", 1, "--width", 32,
                         "--aux", .02, "--freeze", 3, "--lr", .0001, "--decay",
                         "--segment", 2, "--updates", 4, "--old-fraction", .5, *args]
                run(parser().parse_args(list(map(str, flags))))
                return out / "resume.safetensors"

            full = train("continuous")
            mid = train("paused", "--stop-after", 2)
            resumed = train("continued", "--resume", mid)
            whole = load_file(full)
            continued = load_file(resumed)
            if pipeline:
                serial = load_file(train("serial", "--rollout", "split"))
                self.assertEqual(whole.keys(), serial.keys())
                for key in whole:
                    torch.testing.assert_close(whole[key], serial[key], rtol=0, atol=0, msg=key)
            self.assertEqual(whole.keys(), continued.keys())
            for key in whole:
                torch.testing.assert_close(whole[key], continued[key], rtol=0, atol=0, msg=key)

            def records(name):
                return [json.loads(row) for row in (base / name / "training.jsonl").read_text().splitlines()]

            history = records("continuous")
            split = records("paused") + records("continued")
            self.assertEqual(len(history), 4)
            self.assertGreater(history[1]["completed"], 0)
            for i, (x, y) in enumerate(zip(history, split, strict=True), 1):
                self.assertEqual(x["samples"], 18 * 32 * i)
                self.assertEqual(x["completed"], x["games"] - x["cuts"])
                for field in ["segment_seed", "update", "samples", "games", "cuts", "unfinished",
                              "frozen_win", "pg", "vf", "aux", "kl", "grad", "entropy"]:
                    self.assertEqual(x[field], y[field], field)
            if pipeline:
                for x, y in zip(history, records("serial"), strict=True):
                    for field in ["games", "cuts", "completed", "samples", "unfinished",
                                  "frozen_win", "pg", "vf", "opp", "grad", "aux"]:
                        self.assertEqual(x[field], y[field], field)
            self.assertEqual(len(records("continued")), 2)
            total = audit([mid.parent,resumed.parent])
            self.assertEqual(total["completed"], history[-1]["completed"])
            self.assertEqual(total["samples"], history[-1]["samples"])
            self.assertEqual(audit([full.parent])["games"], total["games"])
            with self.assertRaisesRegex(ValueError, "out-of-order"):
                audit([resumed.parent])
            with self.assertRaisesRegex(ValueError, "repeated"):
                audit([mid.parent,mid.parent])
            # An interrupted update may be logged ahead of the last saved boundary.
            with (mid.parent / "training.jsonl").open("a") as f:
                f.write('{"update":3,"games":9999}\n')
            self.assertEqual(audit([mid.parent, resumed.parent]), total)
            train("goal", "--game-goal", 1)
            self.assertEqual(len(records("goal")), 2)
            with self.assertRaisesRegex(ValueError, "already reached"):
                train("done", "--resume", mid, "--game-goal", 1)
            with self.assertRaisesRegex(ValueError, "Changed training inputs"):
                train("different", "--resume", mid, "--lr", .001)
            save(Policy(32), b, 200, 10000, 42, "gen9ou")
            with self.assertRaisesRegex(ValueError, "Changed training inputs"):
                train("rival", "--resume", mid)
            self.assertFalse((base / "rival").exists())


if __name__ == "__main__":
    unittest.main()
