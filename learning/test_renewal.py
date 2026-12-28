"""Small generated inputs only. Never inspect real matchups or teacher records."""

import base64
from copy import deepcopy
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import torch

from assess_renewal import contrasts
from quality_data import SEEDS
from quality_fit import Recipe, clone_cpu, fit, weighted_run
from renewal_data import (
    NEW,
    offline_referees,
    disjoint,
    factors,
    forecasts,
    paired_indices,
    validate_binding,
)
from teacher import provenance, sha
from test_quality import group, rows
from train_value import Value


class ReferenceArchive(unittest.TestCase):
    def test_rebuild_both_complete_signatures_and_require_identical_play(self):
        with TemporaryDirectory() as d:
            folders = [Path(d) / label for label in ("before", "now")]
            names = (
                "benchmark",
                "battle",
                "competitor",
                "formats",
                "players",
                "tactics/lead",
                "tactics/rank",
            )

            def signature(folder):
                return sha(b"".join((folder / (name + ".js")).read_bytes() for name in names))

            for f in folders:
                (f / "tactics").mkdir(parents=True)
                for name in names:
                    (f / (name + ".js")).write_text(f.name if name == "benchmark" else name)
            a, b = map(signature, folders)
            self.assertEqual(offline_referees(a, a), {"same": a})
            with self.assertRaises(ValueError):
                offline_referees(a, b)
            with self.assertRaises(ValueError):
                offline_referees(a, b, list(reversed(folders)))
            proof = offline_referees(a, b, folders)
            self.assertEqual(set(proof["shared"]), set(names[1:]))
            self.assertNotEqual(proof["cli"][0], proof["cli"][1])
            for name in names[1:]:
                file = folders[1] / (name + ".js")
                file.write_text("changed")
                with self.assertRaises(ValueError):
                    offline_referees(a, b, folders)
                with self.assertRaises(ValueError):
                    offline_referees(a, signature(folders[1]), folders)
                file.write_text(name)


def settings(renew=False):
    files = [dict(index=i, sha256=str(i) * 64) for i in (0, 3, 5)]
    if renew:
        files[2]["sha256"] = "d" * 64
    team = dict(files=files, commandSHA256=("a" if renew else "b") * 64)
    run = dict(
        source="teacher-v1",
        format="gen9ou",
        revision="1" * 40,
        worlds=8,
        nodes=6144,
        seed=88,
        games=2,
        fixtureIds=[993, 995],
        observer="1" * 64,
        review="2" * 64,
        script="3" * 64,
        identities="4" * 64,
        binding="5" * 64,
        control="b" * 64,
        inputs=dict(
            referee="6" * 64, a=dict(name="search", **team), b=dict(name="search-reference", **team)
        ),
    )
    if renew:
        run["evaluator"] = dict(sha256="d" * 64, training="e" * 64, fit="f" * 64, parent="5" * 64)
    return run


class Fixtures(unittest.TestCase):
    def test_only_intersection_can_train(self):
        a, b = rows(10, 40, (11,)), rows(10, 40, (12,))
        x, y = paired_indices(a, b)
        self.assertEqual(x, [0, *range(2, 39)])
        self.assertEqual(y, x)
        x, y = paired_indices(rows(10, 40, (12,)), rows(10, 40, (18,)))
        self.assertNotEqual(x, y)
        self.assertEqual(len(x), 38)
        for bad in (b[:-1], rows(10, 40, (12, 13)), rows(11, 40)):
            with self.assertRaises(ValueError):
                paired_indices(a, bad)
        b[1]["rosters"].reverse()
        with self.assertRaisesRegex(ValueError, "matchup"):
            paired_indices(a, b)

    def test_no_cross_split_overlap_even_in_excluded_games(self):
        a, b = rows(0, 5), rows(5, 4, (8,))
        disjoint(a, b)
        b[-1]["rosters"][0] = a[0]["rosters"][1]
        with self.assertRaisesRegex(ValueError, "Overlap"):
            disjoint(a, b)
        b[-1]["rosters"][0] = b[-1]["rosters"][1]
        with self.assertRaisesRegex(ValueError, "Repeated"):
            disjoint(a, b)
        with self.assertRaises(ValueError):
            disjoint(a, a)
        with self.assertRaises(ValueError):
            disjoint(a + a)

    def test_actor_referee_and_lineage(self):
        a, b = settings(), settings(True)
        provenance(a)
        provenance(b)
        expected = deepcopy(b["evaluator"])
        validate_binding(a, b, expected)
        for change in [
            lambda r: r["inputs"]["a"]["files"][1].update(sha256="e" * 64),
            lambda r: r["inputs"].update(referee="7" * 64),
            lambda r: r.update(binding="f" * 64),
            lambda r: r.update(control="c" * 64),
            lambda r: r.update(nodes=6145),
            lambda r: r["evaluator"].update(training="0" * 64),
        ]:
            altered = deepcopy(b)
            change(altered)
            with self.assertRaises(ValueError):
                validate_binding(a, altered, expected)
        for change in [
            lambda r: r.pop("fixtureIds"),
            lambda r: r.pop("control"),
            lambda r: r.pop("binding"),
            lambda r: r.pop("evaluator"),
            lambda r: r["evaluator"].update(sha256="c" * 64),
            lambda r: r["inputs"]["a"].update(commandSHA256="a" * 64 + "a"),
            lambda r: r["evaluator"].update(parent="bad"),
        ]:
            altered = deepcopy(b)
            change(altered)
            with self.assertRaises(ValueError):
                provenance(altered)

    def test_only_raw_contemporaneous_forecasts(self):
        data = group(3, 1)
        self.assertEqual(len(data.ids), 4)
        raw = np.zeros((4, 388), dtype="<f4")
        raw[:, 1] = [1, -0.5, 0, 0.5]
        raw[:, 2] = [1, 2, 0, 2]
        raw[:, 4:] = data.board.reshape(4, -1)
        with TemporaryDirectory() as tmp:
            d = Path(tmp)
            file = d / "3.json.gz"

            def record():
                payload = raw.tobytes()
                content = dict(
                    id=3,
                    rosters=data.games[0]["rosters"],
                    data=base64.b64encode(payload).decode(),
                    digest=sha(payload),
                )
                blob = gzip.compress(json.dumps(content).encode())
                file.write_bytes(blob)
                data.games[0]["game"] = sha(blob)
                (d / "sealed.json").write_text(json.dumps(dict(rows=[dict(id=3, sha256=sha(blob))])))
                return forecasts(data, [d])

            for sign in (1, -1):
                data.outcome[:] = sign
                data.backed_up[:] = sign
                raw[:, 0] = sign
                search, votes = record()
                np.testing.assert_array_equal(search, [1, 0.25, 0.5, 0.75])
                np.testing.assert_array_equal(votes, [1, 2, 0, 2])
            file.write_bytes(file.read_bytes() + b"void")
            with self.assertRaisesRegex(ValueError, "source changed"):
                forecasts(data, [d])
            raw[0, 2] = 3
            with self.assertRaisesRegex(ValueError, "alignment"):
                record()
            raw[0, 2] = 1
            raw[0, 5] += 1
            with self.assertRaisesRegex(ValueError, "alignment"):
                record()


class Emphasis(unittest.TestCase):
    def test_total_preserved_without_moving_no_vote_states(self):
        ids = np.repeat(np.arange(4), [21, 6, 5, 1])
        votes = np.tile([0, 1, 2], 11)
        votes[21:27] = 0
        p = np.linspace(0, 1, len(ids), dtype="f4")
        a = factors(ids, votes, p, np.zeros_like(p), 7)
        b = factors(ids, votes, p, np.zeros_like(p), 8)
        np.testing.assert_array_equal(a["emphasis"], b["emphasis"])
        self.assertTrue(np.any(a["permuted"] != b["permuted"]))
        for k, v in a.items():
            np.testing.assert_array_equal(v[votes == 0], 1)
            self.assertAlmostEqual(float(v[-1]), 1)
            self.assertGreaterEqual(v.min(), 0.2)
            self.assertLessEqual(v.max(), 5)
            self.assertNotEqual(weighted_run("a", ids, v), "a")
            for j in range(4):
                use = ids == j
                np.testing.assert_array_equal(np.sort(v[use]), np.sort(a["emphasis"][use]))
                self.assertAlmostEqual(float(v[use].sum()), int(use.sum()), places=5)
        self.assertGreater(a["emphasis"][20], a["emphasis"][1])
        self.assertEqual(weighted_run("a", ids, None), "a")
        votes[:] = 0
        np.testing.assert_array_equal(factors(ids, votes, p, p, 2)["permuted"], 1)

    def test_weights_must_be_bounded_grouped_and_finite(self):
        ids = np.array([0, 0, 1, 1])
        p = np.zeros(4, "f4")
        for arg in ([0, 1, 0, 1], [1, 1, 1, 1], [0, 0, 2, 2]):
            with self.assertRaises(ValueError):
                factors(np.array(arg), ids, p, p, 1)
        for value in (1.1, np.nan, -0.01):
            with self.assertRaises(ValueError):
                factors(ids, ids, p, p + value, 1)
        with self.assertRaises(ValueError):
            factors(ids, ids + 2, p, p, 1)
        for v in ([1, 1, 1, 1.01], [1, 1, np.nan, 1], [2, 0, 1, 1], [1, 1]):
            with self.assertRaises(ValueError):
                weighted_run("a", ids, np.array(v, "f4"))

    def test_resume_binds_weighting_and_preserves_moments(self):
        torch.set_num_threads(1)
        torch.manual_seed(7814)
        start = clone_cpu(Value(192))
        data, select = group(37, 17), group(60, 7)
        recipe = Recipe(epochs=4, steps=6, batch=12)
        p = np.linspace(0, 1, len(data.ids), dtype="f4")
        w = factors(data.ids, np.ones_like(data.ids), p, 1 - p, 99)
        self.assertFalse(np.array_equal(*w.values()))

        def run(folder, which="emphasis", through=None):
            model = Value(192)
            model.load_state_dict(start)
            h, best, _ = fit(
                folder, "f" * 64, data, select, 9, recipe, "cpu", model, through, factors=w.get(which)
            )
            return h, best, clone_cpu(model)

        with TemporaryDirectory() as name:
            a, b = Path(name) / "a", Path(name) / "b"
            h, best, last = run(a)
            self.assertEqual(run(b, through=2)[0], h[:2])
            for label in ("permuted", None):
                with self.assertRaisesRegex(ValueError, "checkpoint"):
                    run(b, label)
            history, selection, end = run(b)
            self.assertEqual(history, h)
            for x, y in ((best, selection), (last, end)):
                self.assertTrue(all(torch.equal(x[k], y[k]) for k in x))
            left, right = [
                torch.load(d / "epoch-004" / "data.pt", weights_only=True)["optimizer"]["state"]
                for d in (a, b)
            ]
            for i, row in left.items():
                self.assertEqual(row["step"].item(), 24)
                for key in ("exp_avg", "exp_avg_sq"):
                    self.assertTrue(torch.equal(row[key], right[i][key]))
            control = run(Path(name) / "c", None)
            self.assertEqual([r["sample"] for r in h], [r["sample"] for r in control[0]])
            self.assertTrue(any(not torch.equal(v, control[2][k]) for k, v in last.items()))


class Diagnostics(unittest.TestCase):
    def test_compare_at_game_level_require_all_seeds_and_calibration(self):
        players = {
            (seed, name): dict(brier=np.array([0.2, 0.4]), loss=np.ones(2), accuracy=np.zeros(2))
            for name in (*NEW, "anchor")
            for seed in SEEDS
        }
        errors = {name: 0.02 for name in (*NEW, "anchor")}
        for s in SEEDS:
            players[s, "broad"]["brier"] -= 0.02

        def compare():
            return contrasts(players, errors, 123)

        result = compare()
        self.assertEqual(result["games"], 2)
        self.assertTrue(result["passes"]["broad-anchor"])
        self.assertFalse(result["passes"]["renewed-baseline"])
        np.testing.assert_allclose(result["changes"]["broad-anchor.brier"]["paired95"], [-0.02, -0.02])
        errors["broad"] += 0.0011
        self.assertFalse(compare()["passes"]["broad-anchor"])
        errors["broad"] = 0.02
        players[SEEDS[0], "broad"]["loss"] += 0.001
        self.assertFalse(compare()["passes"]["broad-anchor"])
        players[SEEDS[0], "broad"]["loss"] -= 0.001
        players[SEEDS[0], "broad"]["brier"] += 0.021
        self.assertFalse(compare()["passes"]["broad-anchor"])


if __name__ == "__main__":
    unittest.main()
