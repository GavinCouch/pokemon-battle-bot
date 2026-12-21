"""Check a small OU league, continuation boundaries and a deployable export."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import subprocess
import unittest

from safetensors.torch import load_file
import torch

import league
import league_report
from network import Policy
from train import ROOT, save


class LeagueTests(unittest.TestCase):
    def test_rolling_totals(self):
        first = dict(games=24, cuts=2, decisions=500, turns=540, rejected=3, self_play=12,
                     archive=4, archive_points=6, rolling=6, rolling_points=4)
        second = dict(first, games=40, self_play=26, rolling=7, cuts=3, rolling_points=6)
        self.assertEqual(league_report.check_delta(first,second)["completed"],15)
        self.assertEqual(league_report.check_delta({},second)["completed"],37)
        for changed in [dict(rolling_points=7),dict(archive_points=7),dict(turns=1),
                        dict(cuts=2),dict(invented=0),dict(rolling=7.)]:
            with self.assertRaises(ValueError):
                league_report.check_delta(first,dict(second,**changed))

    def test_expected_counts(self):
        with TemporaryDirectory() as tmp:
            f = Path(tmp) / "optimizer.json"
            t = dict(games=10, decisions=52, cuts=1, self_play=4, rolling=3, archive=2,
                     rolling_points=4, archive_points=2)
            def write(**changes):
                f.write_text(json.dumps(dict(schema="ou-league-v1", signature="x",
                                             totals={**t, **changes})))
            write()
            self.assertEqual(league.state(f, "x")["totals"], t)
            with self.assertRaisesRegex(ValueError, "Different"):
                league.state(f, "y")
            for key, value in [("games", 9), ("cuts", -1), ("archive_points", 5),
                               ("rolling_points", 7), ("decisions", 0)]:
                write(**{key:value})
                with self.assertRaises(ValueError):
                    league.state(f)

    @unittest.skipUnless(os.environ.get("OU_LEAGUE_BINARY"), "native release worker")
    def test_training_and_restart(self):
        with TemporaryDirectory() as temp, redirect_stdout(StringIO()):
            root = Path(temp)
            pool = root / "pool.gz"
            subprocess.run(["node", "scripts/ou-train-pool.mjs", str(pool), "train", "24"],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            initial = ROOT / "models/ou/policy.safetensors"
            rivals = [root / "a.safetensors", root / "b.safetensors"]
            torch.manual_seed(878)
            for path in rivals:
                save(Policy(32), path, 100, 1024, 6, "gen9ou")

            def command(*args):
                a = league.parser().parse_args(list(map(str, args)))
                a.func(a)

            def train(name, *more):
                command("train", "--binary", os.environ["OU_LEAGUE_BINARY"],
                        "--pool", pool, "--initial", initial, "--archive", *rivals,
                        "--updates", 5, "--batch", 16, "--seed", 73821401,
                        "--threads", 2, "--save", 2, "--report", 1, "--refresh", 1,
                        "--out", root / name, *more)
                return root / name / "update-5.json"

            end = train("continuous")
            mid = train("paused", "--stop", 2, "--threads", 1).with_name("update-2.json")
            resumed = train("continued", "--resume", mid, "--threads", 3)
            self.assertEqual(end.read_bytes(), resumed.read_bytes())
            one = league_report.report([end])
            chain = league_report.report([mid,resumed])
            self.assertEqual(chain["totals"],one["totals"])
            self.assertEqual(chain["totals"]["games"],80)
            self.assertEqual(chain["remaining"] + chain["totals"]["completed"],100000000)
            self.assertEqual([v["increment"]["games"] for v in chain["segments"]],[32,48])
            for bad in [[resumed],[mid,mid],[end,resumed],[]]:
                with self.assertRaises(ValueError):
                    league_report.report(bad)
            report, state = league.verify(end)
            self.assertEqual(state["totals"]["games"], 80)
            self.assertGreater(state["totals"]["rolling"], 0)
            self.assertGreater(state["totals"]["archive"], 0)
            self.assertGreater(state["totals"]["self_play"], 0)
            self.assertEqual(state["signature"], report["signature"])
            dest = root / "policy.safetensors"
            command("export", end, initial, dest)
            model = Policy(128)
            after = load_file(dest)
            model.load_state_dict(after)
            before = load_file(initial)
            changed = {name for name in before if not torch.equal(before[name], after[name])}
            self.assertEqual(changed, {"actor.weight", "rank.weight", "rank.bias", "context.weight"})
            with self.assertRaisesRegex(ValueError, "Wrong parent"):
                command("export", end, rivals[0], root / "wrong")
            with self.assertRaisesRegex(ValueError, "Different league inputs"):
                train("different", "--resume", mid, "--lr", .001)
            with self.assertRaisesRegex(ValueError, "distinct archived"):
                train("duplicates", "--archive", rivals[0], rivals[0])
            with self.assertRaises(FileExistsError):
                command("export", end, initial, dest)
            with self.assertRaises(FileExistsError):
                train("continuous")
            mid.write_text(mid.read_text() + "\n")
            with self.assertRaisesRegex(ValueError, "differs from training"):
                train("altered", "--resume", mid)


if __name__ == "__main__":
    unittest.main()
