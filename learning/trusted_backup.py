"""Learn an optional OU evaluator using confidence in future teacher estimates.

Only the evaluator sees true board features at fit time. At play it must be
called on simulated, player-visible hypotheses. No replay, policy, or league
worker reads the output of this experiment by default.
"""

import argparse
import gzip
import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import load_file

from teacher import read, require, separate, sha
import train_teacher as trainer
from train_value import Value

SEEDS = (271227, 271228, 271229)
MIX = {"coverage": 0.8, "balanced": 0.5, "outcome": 0.0, "consensus": 0.8, "paired": 0.8}


def backup(outcome, batches, mode):
    """An estimate can change the target for earlier positions only."""
    require(
        outcome in (-1, 1) and mode in ("coverage", "consensus", "paired") and len(batches) > 0,
        "Unknown outcome or backup",
    )
    out = np.empty(len(batches), np.float32)
    carry = float(outcome)
    for i in reversed(range(len(batches))):
        out[i] = carry
        votes = batches[i]
        require(
            len(votes) <= 2 and all(np.isfinite(q) and 0 <= q <= 1 for q in votes),
            "Invalid teacher estimate",
        )
        if not votes:
            continue
        weight = len(votes) / 2
        if mode == "consensus":
            weight *= 0.5 if len(votes) == 1 else 1 - abs(votes[0] - votes[1])
        if mode == "paired" and len(votes) == 1:
            weight = 0
        value = 2 * sum(votes) / len(votes) - 1
        carry += 0.22 * weight * (value - carry)
    return out


def relabel(folder, corpus):
    # read() has already authenticated orders, states, search budgets and
    # checksums. Verify the original seal again before reading confidence.
    seal = (folder / "sealed.json").read_bytes()
    require(sha(seal) == corpus.digest, "Training seal changed")
    results = {name: [] for name in ("consensus", "paired", "coverage")}
    sizes = np.bincount(corpus.ids)
    start = 0
    game = 0
    for r in json.loads(seal)["rows"]:
        if r.get("rejected"):
            continue
        raw = (folder / f"{r['id']}.json.gz").read_bytes()
        require(sha(raw) == r["sha256"], "Training record changed")
        rows = json.loads(gzip.decompress(raw))["decisions"][1:]
        require(len(rows) == sizes[game] and corpus.ids[start] == game, "Out of order observations")
        votes = [
            [
                d["probability"] if d["side"] == "p1" else 1 - d["probability"]
                for d in batch
                if d["search"]
            ]
            for batch in rows
        ]
        for name, values in results.items():
            values.append(backup(corpus.outcome[start], votes, name))
        start += len(rows)
        game += 1
    require(start == len(corpus.ids), "Missing trajectory")
    output = {k: np.concatenate(v) for k, v in results.items()}
    np.testing.assert_allclose(output.pop("coverage"), corpus.backed_up, atol=2e-7, rtol=0)
    return output


def write(path, data):
    with path.open("x") as f:
        json.dump(data, f, indent=2, allow_nan=False)


@torch.no_grad()
def score(model, data):
    x, y, _ = trainer.arrays(data, 192, 0.0)
    report, scores = trainer.evaluate(model, x, y, data.ids)
    # Equal game mass in each validation statistic.
    prob = torch.cat([(2 * model(b)).sigmoid() for b in x.split(2048)]).numpy()
    actual = y.numpy()
    mass = 1 / np.bincount(data.ids)[data.ids]
    mass /= mass.sum()
    report["calibration"] = []
    ece = 0.0
    for bucket in range(10):
        use = np.minimum((10 * prob).astype(int), 9) == bucket
        w = mass[use].sum()
        if not w:
            report["calibration"].append(None)
            continue
        p, y0 = [float(np.average(v[use], weights=mass[use])) for v in (prob, actual)]
        ece += w * abs(p - y0)
        report["calibration"].append([int(use.sum()), float(w), p, y0])
    report["ece"] = float(ece)
    return report, scores


def check_supplement(train, valid, more):
    for c in (train, valid):
        require(
            c.rosters.isdisjoint(more.rosters)
            and (c.seed + c.count <= more.seed or more.seed + more.count <= c.seed),
            "Reused validation team or seed",
        )
        require(
            "practice" not in c.settings
            and "practice" in more.settings
            and more.settings["nodes"] == 2 * c.settings["nodes"]
            and all(
                c.settings[k] == more.settings[k]
                for k in ("revision", "format", "worlds", "observer")
            )
            and all(
                c.settings["inputs"][seat]["files"] == more.settings["inputs"][seat]["files"]
                for seat in ("a", "b")
            ),
            "Different teacher or replica",
        )


def study(args):
    train = read(args.train)
    valid = read(args.validation)
    separate(train, valid)
    # A separate local practice cohort can measure transfer. It has no
    # role in fitting, epoch selection or choosing the random seeds.
    more = read(args.supplement) if args.supplement else None
    if more is not None:
        check_supplement(train, valid, more)
    expected = json.loads(args.reference.read_text())
    require(
        expected["training"] == train.digest
        and expected["validation"] == valid.digest
        and expected["base"] == sha(args.base.read_bytes())
        and expected["epochs"] == args.epochs
        and expected["seed"] == SEEDS[0]
        and train.settings["nodes"] == 6144,
        "Inputs differ from the original comparison",
    )
    root = args.out
    root.mkdir(parents=True, exist_ok=False)
    write(
        root / "plan.json",
        dict(
            seeds=SEEDS,
            mixtures=MIX,
            device=args.device,
            epochs=args.epochs,
            training=train.digest,
            validation=valid.digest,
            supplement=more.digest if more is not None else None,
            reference=sha(args.reference.read_bytes()),
            base=expected["base"],
            credit=0,
        ),
    )
    variants = relabel(args.train, train)
    sources = {"standard": valid}
    if more is not None:
        sources["reconstructed"] = more
    briers = {p: {name: [] for name in MIX} for p in sources}
    reports = []
    for seed in SEEDS:
        args.seed = seed
        args.out = root / str(seed)
        args.out.mkdir()
        for name, mix in MIX.items():
            data = train if name not in variants else replace(train, backed_up=variants[name])
            record = trainer.fit(args, data, valid, name, 192, True, mix)
            record["seed"] = seed
            path = args.out / (name + ".safetensors")
            model = Value(192)
            model.load_state_dict(load_file(path))
            for label, evaluation in sources.items():
                record[label], scores = score(model, evaluation)
                briers[label][name].append(scores)
            record["lateGap"] = (
                max(r["game_brier"] for r in record["validation"][record["best"] - 1 :])
                - record["selected"]["game_brier"]
            )
            write(path.with_suffix(".json"), record)
            reports.append(record)
    intervals = {}
    for group, scores in briers.items():
        baseline = np.stack(scores["coverage"])
        intervals[group] = {}
        for name, rows in scores.items():
            stack = np.stack(rows)
            intervals[group][name] = dict(
                brier=float(stack.mean()),
                seeds=(stack - baseline).mean(1).tolist(),
                **trainer.interval(stack.mean(0), baseline.mean(0)),
            )
            print(group, name, intervals[group][name], flush=True)
    write(root / "results.json", dict(credit=0, intervals=intervals, reports=reports))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for k in ("train", "validation", "supplement", "base", "reference", "native", "out"):
        p.add_argument(k, type=Path, **({"nargs": "?"} if k == "supplement" else {}))
    p.add_argument("--device", choices=["cpu", "mps"], default="cpu")
    p.set_defaults(epochs=24)
    torch.set_num_threads(2)
    study(p.parse_args())
