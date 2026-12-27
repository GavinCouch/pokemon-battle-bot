"""Invented trajectories only. These tests never access a real game or saved fit."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

import numpy as np
import torch
from safetensors.torch import load_file

from quality_confirmation import compare
from quality_data import ARMS, independent, join, paired_rows, subset
from quality_fit import Recipe, batches, clone_cpu, export, fit, metrics, stable
from teacher import sha
from train_value import Value


def rows(start, size, rejected=()):
    return [
        dict(
            id=i,
            rosters=[f"T{i}-0", f"T{i}-1"],
            sha256=sha(str(i).encode()),
            decisions=3,
            states=i % 4 + 1,
            rejected="cut" if i in rejected else None,
        )
        for i in range(start, start + size)
    ]


def toy(start, count, reject=()):
    rec = rows(start, count, reject)
    valid = [r for r in rec if not r["rejected"]]
    ids = np.repeat(np.arange(len(valid)), [r["states"] for r in valid])
    rng = np.random.default_rng(start + 500)
    src = SimpleNamespace(
        ids=ids,
        board=rng.normal(size=(len(ids), 2, 192)).astype("f4"),
        outcome=np.array([1.0 if valid[i]["id"] % 2 else -1.0 for i in ids], dtype="f4"),
        backed_up=np.zeros(len(ids), "f4"),
        digest=sha(str(start).encode()),
        settings={"nodes": 6144},
    )
    return src, rec


def group(start, count):
    return subset(*toy(start, count), list(range(count)))


class Sampling(unittest.TestCase):
    def test_different_unusable_attempts(self):
        basic = rows(0, 100, (1, 88))
        other = rows(0, 50, (7,))
        a, b, c = paired_rows(basic, other)
        self.assertEqual((48, 48, 49), tuple(map(len, (a, b, c))))
        small = subset(*toy(0, 100, (1, 88)), a)
        fine = subset(*toy(0, 50, (7,)), b)
        extra = subset(*toy(0, 100, (1, 88)), c)
        self.assertEqual(small.games, fine.games)
        self.assertEqual([g["id"] for g in small.games], [i for i in range(50) if i not in (1, 7)])
        self.assertEqual(extra.games[0]["id"], 50)
        both = join(fine, extra)
        self.assertEqual(len(both.games), 97)
        self.assertEqual(both.visits, 97 * 3 * 6144)
        self.assertEqual(len(both.board), len(both.ids))
        self.assertEqual(set(both.ids), set(range(97)))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            join(small, fine)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            other = group(50, 3)
            other.games[0]["rosters"][1] = small.games[0]["rosters"][0]
            join(small, other)

    def test_bad_matching_rejected(self):
        a, b = rows(0, 100), rows(0, 50)
        b[-1]["rosters"].reverse()
        with self.assertRaisesRegex(ValueError, "roster"):
            paired_rows(a, b)
        with self.assertRaisesRegex(ValueError, "roster"):
            paired_rows(a, rows(1, 50))
        with self.assertRaisesRegex(ValueError, "Too few"):
            paired_rows(a, rows(0, 50, (0, 1, 2)))
        with self.assertRaises(ValueError):
            paired_rows(a, rows(0, 49))
        for bad in ([], [1, 0], [1, 1], [-1], [3]):
            with self.assertRaisesRegex(ValueError, "selection"):
                subset(*toy(0, 3), bad)

    def test_no_reuse_in_temporal_control(self):
        def data(seed, team, match="active"):
            cfg = dict(
                format="gen9ou",
                source="toy",
                worlds=8,
                revision="rev",
                observer="obs",
                inputs=dict(referee="r", a=dict(files=[match]), b=dict(files=[match])),
            )
            return SimpleNamespace(seed=seed, count=5, rosters={team}, settings=cfg)

        base = data(0, "one")
        independent(base, data(5, "two"))
        for bad in (data(4, "two"), data(6, "one"), data(5, "two", "other")):
            with self.assertRaises(ValueError):
                independent(base, bad)

    def test_fixed_work_for_different_numbers_of_observations(self):
        recipe = Recipe(epochs=3, steps=10, batch=8)
        for n in (9, 52, 80, 106):
            a = batches(n, 31, 2, recipe)
            self.assertEqual(a.shape, (10, 8))
            np.testing.assert_array_equal(a, batches(n, 31, 2, recipe))
            self.assertFalse(np.array_equal(a, batches(n, 31, 1, recipe)))
            self.assertTrue(np.all((a >= 0) & (a < n)))
            for start in range(0, a.size, n):
                chunk = a.ravel()[start : start + n]
                self.assertEqual(len(chunk), len(set(chunk.tolist())))

    def test_calibration_equalizes_short_and_long_games(self):
        data = group(10, 8)
        model = Value(192)
        report, vectors = metrics(model, data)
        self.assertEqual(report["games"], 8)
        self.assertAlmostEqual(report["game_brier"], vectors["brier"].mean(), places=7)
        self.assertAlmostEqual(sum(z["weight"] for z in report["calibration"] if z), 1.0)
        self.assertTrue(0 <= report["ece"] <= 1)

    def test_paired_comparison_uses_common_games_and_all_seeds(self):
        by_game = np.arange(9) / 10
        vectors = {
            arm: [{"brier": by_game + offset} for offset in (0.02, 0.01, 0.03)]
            for arm in (*ARMS, "prior")
        }
        vectors["deliberate"] = [{"brier": by_game} for _ in range(3)]
        vectors["base"] = [{"brier": by_game}]
        report = compare(vectors)
        primary = report["deliberate-breadth"]["brier"]
        np.testing.assert_allclose(primary["paired95"], [-0.02, -0.02], atol=1e-12)
        np.testing.assert_allclose(primary["bySeed"], [-0.02, -0.01, -0.03], atol=1e-12)
        del vectors["deliberate"][-1]
        with self.assertRaisesRegex(ValueError, "Missing estimate"):
            compare(vectors)

    def test_reject_interleaved_target_games(self):
        data, records = toy(0, 4)
        data.ids[[0, 2]] = data.ids[[2, 0]]
        with self.assertRaisesRegex(ValueError, "Interleaved"):
            subset(data, records, [0, 1])


class Continuation(unittest.TestCase):
    def test_resume_with_optimizer_matches_continuous_model(self):
        torch.set_num_threads(1)
        torch.manual_seed(812)
        template = clone_cpu(Value(192))
        recipe = Recipe(epochs=4, steps=8, batch=11)
        train, dev = group(22, 19), group(70, 5)
        key = "3" * 64

        def run(where, through=None, identity=key):
            model = Value(192)
            model.load_state_dict(template)
            output = fit(where, identity, train, dev, 5, recipe, "cpu", model, through)
            return (*output, clone_cpu(model))

        with TemporaryDirectory() as tmp:
            full = Path(tmp) / "full"
            restart = Path(tmp) / "restart"
            history, best, _, last = run(full)
            mid, _, head, _ = run(restart, 2)
            self.assertEqual(mid, history[:2])
            self.assertEqual(head, sha((restart / "epoch-002" / "data.pt").read_bytes()))
            # An interrupted write must be ignored until committed.
            (restart / ".saving-abandoned").mkdir()
            resumed, chosen, _, final = run(restart)
            self.assertEqual(history, resumed)
            for a, b in ((chosen, best), (last, final)):
                self.assertTrue(all(torch.equal(a[k], b[k]) for k in a))
            file = export(restart, key, chosen, train, "f" * 64)
            self.assertTrue(all(torch.equal(v, best[k]) for k, v in load_file(file).items()))
            self.assertEqual(run(restart)[0], history)
            with self.assertRaisesRegex(ValueError, "checkpoint"):
                run(restart, identity="changed")
            bad = restart / "epoch-002" / "data.pt"
            bad.write_bytes(bad.read_bytes() + b"corrupt")
            with self.assertRaisesRegex(ValueError, "checksum"):
                run(restart)

    def test_refuse_wrong_optimizer_step_even_with_updated_manifest(self):
        with TemporaryDirectory() as temp:
            output = Path(temp)
            args = (
                output,
                "known",
                group(1, 5),
                group(7, 4),
                2,
                Recipe(epochs=2, steps=2, batch=10),
                "cpu",
            )
            fit(*args, Value(192), 1)
            state = output / "epoch-001" / "data.pt"
            saved = torch.load(state, weights_only=True)
            saved["optimizer"]["state"][0]["step"] += 1
            torch.save(saved, state)
            manifest = state.with_name("manifest.json")
            meta = json.loads(manifest.read_bytes())
            meta["data"] = sha(state.read_bytes())
            manifest.write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, "optimizer state"):
                fit(*args, Value(192))

    def test_refuse_changed_best_sampler_or_optimizer_settings(self):
        def alter(payload, field):
            if field == "best":
                payload["best"] = {k: w + 1 for k, w in payload["best"].items()}
            if field == "sample":
                payload["history"][-1]["sample"] = "wrong"
            if field == "rate":
                payload["optimizer"]["param_groups"][0]["lr"] *= 1.1

        for key, expected in [
            ("best", "best weights"),
            ("sample", "sampler"),
            ("rate", "Optimizer recipe"),
        ]:
            with self.subTest(key=key), TemporaryDirectory() as name:
                root = Path(name)
                args = (
                    root,
                    "check",
                    group(2, 5),
                    group(10, 4),
                    33,
                    Recipe(epochs=2, steps=3, batch=8),
                    "cpu",
                )
                fit(*args, Value(192), 1)
                path = root / "epoch-001" / "data.pt"
                saved = torch.load(path, weights_only=True)
                alter(saved, key)
                torch.save(saved, path)
                manifest = path.with_name("manifest.json")
                meta = json.loads(manifest.read_bytes())
                meta["data"] = sha(path.read_bytes())
                manifest.write_text(json.dumps(meta))
                with self.assertRaisesRegex(ValueError, expected):
                    fit(*args, Value(192))

    def test_immutable_selection(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / "choice.json"
            stable(path, {"seed": 2})
            stable(path, {"seed": 2})
            with self.assertRaisesRegex(ValueError, "differs"):
                stable(path, {"seed": 3})


if __name__ == "__main__":
    unittest.main()
