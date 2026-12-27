"""Cross-fit a pool predictor on training games before calibrating its forecasts."""

import argparse
import json
from pathlib import Path

import numpy as np
import torch

from expert_controls import SEEDS, STEPS, examples, learn, require, schedule, sha, write
from expert_model import GLOBAL, ROW
from expert_replays import digest
from expert_support import available, tables
from forecast_folds import grouped


BASES = "531bfb9bd5e28e2c77ed78a6e9c55558bc5a76b6722d6b3855782f93253d356a"


def read(path):
    return json.loads(path.read_bytes())


def signature(t):
    return sha(t.contiguous().numpy().tobytes())


def canonical(meta, x, bases):
    raw = x[:, :-GLOBAL].reshape(-1, 2, 6, ROW)[:, :, :, 0]
    require(
        len(raw) == len(meta) > 0
        and torch.isfinite(raw).all().item()
        and torch.equal(raw, raw.trunc())
        and raw.min().item() > 0
        and raw.max().item() < len(bases),
        "Missing or invalid species token",
    )
    ids = np.asarray(bases)[raw.long().numpy()]
    require(np.all(ids > 0), "Unresolved base species")
    teams = {}
    for game, both in zip(meta[:, 0].tolist(), ids.tolist(), strict=True):
        roster = tuple(sorted(tuple(sorted(team)) for team in both))
        require(all(len(set(r)) == 6 for r in roster), "Duplicate species")
        require(teams.setdefault(game, roster) == roster, "Changing team preview")
    return teams


def cohort(meta, x, dev, vx, bases):
    require(
        torch.all(meta[:, 1] == 0).item() and torch.all(dev[:, 1] == 1).item(),
        "Unexpected partition",
    )
    train = canonical(meta, x, bases)
    valid = canonical(dev, vx, bases)
    require(not train.keys() & valid.keys(), "Repeated game")
    require(
        {s for g in train.values() for s in g}.isdisjoint(s for g in valid.values() for s in g),
        "Validation preview in training",
    )

    def rosters(mask):
        return {r for game in torch.unique(meta[mask, 0]).tolist() for r in train[game]}

    folds = grouped(meta, x, bases)
    for use, held in folds:
        require(rosters(use).isdisjoint(rosters(held)), "Roster crossed an inner fold")
    return folds


def recipe(args, splits):
    sources = [
        "prepare_forecast", "expert_controls", "expert_model", "expert_support", "forecast_folds",
    ]
    return dict(
        inputs=[digest(Path(__file__).with_name(name + ".py")) for name in sources],
        rows=digest(args.rows),
        allowed=digest(args.pool),
        vocab=digest(args.vocab),
        bases=digest(args.bases),
        torch=str(torch.__version__),
        seed=SEEDS[0],
        threads=2,
        folds=[[signature(a), signature(b), int(a.sum()), int(b.sum())] for a, b in splits],
        credit=0,
    )


def prepare(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    require(digest(args.bases) == BASES, "Different base species table")
    pool = available(args.pool)
    meta, x, dev, vx = examples(args.rows, args.vocab)
    splits = cohort(meta, x, dev, vx, read(args.bases))
    plan = recipe(args, splits)
    seed = plan["seed"]
    folder = args.out
    folder.mkdir(mode=0o700, exist_ok=True)
    write(folder / "plan.json", plan)
    complete = []
    for i, (use, held) in enumerate(splits):
        dest = folder / f"fold-{i}"
        m, z = meta[use], x[use]
        batches = schedule(m, "broad", seed)
        require(torch.equal(batches[0], torch.arange(len(m))), "Unexpected selection")
        if not (dest / "sealed.json").exists():
            # Fits run for the full fixed schedule. The held slice is passed
            # only to the diagnostic reporter, never to an optimizer or a
            # stopping rule. Keep partial directories for inspection.
            dest.mkdir(mode=0o700)
            priors = tables(m, z, pool)

            def setup(model, _meta, _x):
                torch.testing.assert_close(model.prior, priors["broad"], rtol=0, atol=0)
                model.prior.copy_(priors["pool"])

            learn(
                args, m, z, meta[held], x[held], dest, "pool", seed,
                batches=batches, initialize=setup,
            )
        seal = read(dest / "sealed.json")
        require(
            seal["weights"] == digest(dest / "expert.safetensors")
            and seal["schedule"] == signature(batches[1])
            and seal["rows"] == len(m)
            and seal["games"] == len(torch.unique(m[:, 0]))
            and seal["seed"] == seed
            and seal["arm"] == "pool"
            and seal["history"][-1]["step"] == STEPS,
            "Missing or inconsistent cross-fit checkpoint",
        )
        complete.append(dict(held=int(held.sum()), model=seal["weights"], fit=digest(dest / "sealed.json")))
    require(plan == recipe(args, splits), "Training inputs changed")
    write(folder / "ready.json", dict(plan=digest(folder / "plan.json"), credit=0, complete=complete))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ("rows", "vocab", "bases", "pool", "out"):
        parser.add_argument(key, type=Path)
    parser.set_defaults(device="cpu")
    prepare(parser.parse_args())
