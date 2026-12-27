"""Compare species move priors separately from how often a player uses a move."""

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import load_file

from check_expert import parity
from expert_controls import SEEDS, examples, interval, learn, require, schedule, score, write
from expert_model import Expert, MOVES, PIN, SPECIES, forecast
from expert_replays import digest

ARMS = ("broad", "pool", "incidence", "joint")


def available(path):
    # Freeze the complete local table including native token order. This
    # cannot be replaced by another season or a different Showdown build.
    require(
        digest(path) == "62cec9c9dc99b54fea06cc51a17532ecb66c0fc62186fb6ec6a67d0146c65ebc",
        "Different move pool",
    )
    data = json.loads(path.read_text())
    require(data["revision"] == PIN, "Different move pool revision")
    pool = data["support"]
    require(not pool[0] and len(pool) < SPECIES, "Unrecognized species")
    result = torch.zeros(SPECIES, MOVES, dtype=torch.bool)
    for i, ids in enumerate(pool):
        require(
            ids == sorted(set(ids)) and all(type(v) is int and 0 < v < MOVES for v in ids),
            "Invalid move pool",
        )
        if ids:
            result[i, ids] = True
    return result


def observations(meta, x):
    require(bool((meta[:, 1] == 0).all()), "Only the training split may supply a move prior")
    use = meta[:, 6] != 2
    game, seat, move = meta[use, 0], meta[use, 5], meta[use, 7]
    species = x[use, 0].long()
    require(
        len(move) > 0
        and bool(
            (
                (move > 0)
                & (move < MOVES)
                & (species > 0)
                & (species < SPECIES)
                & (seat >= 0)
                & (seat < 2)
                & (game >= 0)
            ).all()
        ),
        "Invalid training observation",
    )
    return game, seat, species, move


def frequencies(meta, x):
    game, seat, species, move = observations(meta, x)

    def count(t):
        return torch.bincount(t, minlength=SPECIES * MOVES).reshape(SPECIES, MOVES).float()

    t = species * MOVES + move
    repeated = count(t)
    unit = torch.unique((2 * game + seat) * (SPECIES * MOVES) + t)
    distinct = count(unit % (SPECIES * MOVES))
    require(
        bool((distinct <= repeated).all()) and torch.equal(distinct > 0, repeated > 0),
        "Incidence lost a move",
    )
    return repeated, distinct


@torch.no_grad()
def tables(meta, x, allowed):
    counts, distinct = frequencies(meta, x)
    backoff = counts.sum(0) + 0.05
    global_prob = backoff / backoff.sum()
    # Preserve observed counts, even for historical legality changes. Only
    # discount the global backoff for moves outside the ordinary learnset.
    allowed = allowed | ~allowed.any(1, keepdim=True)
    weighted = backoff[None, :] * torch.where(allowed, 1.0, 0.02)
    by_species = weighted / weighted.sum(1, keepdim=True)
    output = {}
    for name in ARMS:
        base = counts if name in ("pool", "broad") else distinct
        smooth = by_species if name in ("pool", "joint") else global_prob
        mass = base + 16 * smooth
        output[name] = (mass / mass.sum(1, keepdim=True)).log()
        require(bool(torch.isfinite(output[name]).all()), "A move received zero mass")
    return output


def summary(meta, x, pool):
    use = meta[:, 6] != 2
    species = x[use, 0].long()
    move = meta[use, 7]
    known = (x[use, 1:5].long() == move[:, None]).any(1)
    covered = pool[species].any(1)
    ok = pool[species, move]
    return dict(
        attempts=len(species),
        first=int((~known).sum()),
        represented=int(covered.sum()),
        outside=int((covered & ~ok).sum()),
        outsideNew=int((covered & ~ok & ~known).sum()),
    )


def reports(args, v, vx):
    scores = {}
    for name in ARMS:
        scores[name] = []
        for seed in SEEDS:
            scores[name].append(score(args, name, seed, v, vx))
    result = {}
    for name, reference in (
        ("joint", "broad"),
        ("pool", "broad"),
        ("incidence", "broad"),
        ("joint", "pool"),
        ("joint", "incidence"),
    ):
        rows = {}
        for k in scores[name][0]:
            a, b = [np.stack([r[k] for r in scores[q]]) for q in (name, reference)]
            rows[k] = dict(
                mean=float(a.mean()),
                control=float(b.mean()),
                seeds=(a - b).mean(1).tolist(),
                games=a.shape[1],
                **interval(a.mean(0), b.mean(0)),
            )
        result[name + "_" + reference] = rows
        print(name, reference, rows["joint"], flush=True)
    write(args.out / "report.json", dict(comparisons=result, league=0))


def run(args):
    torch.set_num_threads(3)
    meta, x, v, vx = examples(args.rows, args.vocab)
    require(not set(meta[:, 0].tolist()) & set(v[:, 0].tolist()), "Game overlap")
    pool = available(args.pool)
    priors = tables(meta, x, pool)
    counts, unique = frequencies(meta, x)
    args.out.mkdir(exist_ok=True, parents=True, mode=0o700)
    plan = dict(
        arms=ARMS,
        seeds=SEEDS,
        training=summary(meta, x, pool),
        validation=summary(v, vx, pool),
        counted=int(counts.sum()),
        incidence=int(unique.sum()),
        device=args.device,
        torch=str(torch.__version__),
        inputs={name: digest(getattr(args, name)) for name in ["rows", "vocab", "native", "pool"]},
        code={
            name: digest(Path(__file__).with_name(name + ".py"))
            for name in ["expert_support", "expert_controls", "expert_model", "check_expert"]
        },
    )
    # Store JSON sequences in their canonical form on initial run and resume.
    write(args.out / "plan.json", json.loads(json.dumps(plan)))
    print(plan["training"], plan["validation"], plan["incidence"], flush=True)
    for seed in SEEDS:
        batches = schedule(meta, "broad", seed)
        require(torch.equal(batches[0], torch.arange(len(meta))), "Training subset changed")
        for name in ARMS:
            folder = args.out / (name + "-" + str(seed))
            folder.mkdir(exist_ok=True)

            def initialize(model, labels, features):
                torch.testing.assert_close(model.prior, priors["broad"], rtol=0, atol=0)
                model.prior.copy_(priors[name])

            if not (folder / "sealed.json").exists():
                learn(
                    args, meta, x, v, vx, folder, name, seed, batches=batches, initialize=initialize
                )
            weights = folder / "expert.safetensors"
            seal = json.loads((folder / "sealed.json").read_text())
            require(seal["weights"] == digest(weights), "Wrong checkpoint")
            model = Expert(tactical=True, mechanics=True)
            model.load_state_dict(load_file(weights))
            torch.testing.assert_close(model.prior, priors[name], rtol=0, atol=0)
            check = parity(args.native, weights, vx, forecast(model, vx))
            write(folder / "parity.json", check)
    reports(args, v, vx)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for key in ["rows", "vocab", "pool", "native", "out"]:
        p.add_argument(key, type=Path)
    p.add_argument("--device", choices=["cpu", "mps"], default="cpu")
    run(p.parse_args())
