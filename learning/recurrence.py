"""Controlled sampling on a clean high-rated public-decision cohort."""

import argparse
from pathlib import Path

import numpy as np
import torch

from expert_controls import (
    BATCH,
    SEEDS,
    STEPS,
    examples,
    learn,
    score,
    schedule,
    require,
    interval,
    write,
    digest,
    sha,
)
from expert_model import GLOBAL, ROW

ARMS = ("broad", "equal", "roster", "first", "count", "joint")


def groups(meta, x):
    """No action or outcome data determine the repetition key."""
    require(bool((meta[:, 1] == 0).all()), "Training examples only")
    m = x[:, :-GLOBAL].reshape(-1, 12, ROW).numpy()
    g = x[:, -GLOBAL:].numpy()
    n = len(x)
    actor = meta[:, [0, 5]].numpy()
    require(
        n > 0 and n == len(actor) and np.all(np.diff(actor[:, 0]) >= 0), "Unordered game stream"
    )
    turns = meta[:, 4].numpy()
    tags, first, group = np.unique(actor, axis=0, return_index=True, return_inverse=True)
    require(np.all(turns >= turns[first[group]]), "Decision precedes first appearance")
    # One count per game and seat. Use the first observed form so later
    # transformations cannot influence this approximation of team reuse.
    names = np.sort(m[first, :6, 0], axis=1)
    _, position, count = np.unique(names, axis=0, return_inverse=True, return_counts=True)
    reuse = count[position[group]]
    active = m[:, [0, 6]]
    key = np.column_stack(
        (
            actor,
            active[:, :, 0],
            np.ceil(active[:, :, 6] * 4),
            active[:, :, 10],
            active[:, :, 63],
            active[:, :, 35:41].reshape(n, -1),
            active[:, :, 69:83].reshape(n, -1),
            g[:, :9],
            g[:, 10],
            g[:, 16:25],
            g[:, 26],
            g[:, 32:41],
        )
    )
    _, index = np.unique(key.astype("<f4"), axis=0, return_index=True)
    retain = np.zeros(n, bool)
    retain[index] = True
    require(retain[first].all(), "Missing first appearance")
    return group, retain, reuse


def select(meta, info, arm, seed, steps=STEPS, batch=BATCH):
    require(arm in ARMS and bool((meta[:, 1] == 0).all()), "Invalid training source")
    if arm == "broad":
        return schedule(meta, "broad", seed, steps, batch)
    group, keep, reuse = info
    if arm == "count":
        rng = np.random.default_rng(seed + 673)
        order = np.lexsort((rng.random(len(group)), group))
        sizes = np.bincount(group)
        wanted = np.bincount(group[keep], minlength=len(sizes))
        ranks = np.arange(len(group)) - np.repeat(np.cumsum(sizes) - sizes, sizes)
        chosen = order[ranks < wanted[group[order]]]
        require(np.array_equal(np.bincount(group[chosen]), wanted), "Control count drifted")
        chosen = np.sort(chosen)
    elif arm in ("first", "joint"):
        chosen = np.flatnonzero(keep)
    else:
        chosen = np.arange(len(meta))
    subset = torch.from_numpy(chosen)
    source, index, weights = schedule(meta[subset], "broad", seed, steps, batch)
    require(torch.equal(source, torch.arange(len(subset))), "Wrong sampling population")
    full = torch.zeros(len(meta))
    full[subset] = weights
    if arm == "equal":
        counts = torch.bincount(meta[:, 0])[meta[:, 0]]
        full = 48 / counts.float() * (1 + 0.15 * meta[:, 2])
    if arm in ("roster", "joint"):
        full /= torch.from_numpy(np.sqrt(reuse).clip(1, 4).astype("f"))
    require(
        bool((full[subset] > 0).all()) and torch.isfinite(full).all(), "Invalid training weights"
    )
    return subset, subset[index], full


def compare(args, v, vx):
    scores = {k: [score(args, k, s, v, vx) for s in SEEDS] for k in ARMS}
    result = {}
    for x, y in [(arm, "broad") for arm in ARMS[1:]] + [("first", "count"), ("joint", "first")]:
        table = {}
        for k in scores[x][0]:
            a, b = [np.stack([r[k] for r in scores[q]]) for q in (x, y)]
            table[k] = dict(
                control=float(b.mean()),
                value=float(a.mean()),
                games=a.shape[1],
                seeds=(a - b).mean(1).tolist(),
                **interval(a.mean(0), b.mean(0)),
            )
        print(x, y, table["joint"], flush=True)
        result[x + "_" + y] = table
    write(args.out / "report.json", dict(development=True, comparisons=result, league=0))


def run(args):
    torch.set_num_threads(3)
    meta, x, v, vx = examples(args.rows, args.vocab)
    require(not set(meta[:, 0].tolist()) & set(v[:, 0].tolist()), "Game overlap")
    info = groups(meta, x)
    group, keep, reuse = info
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    plan = dict(
        arms=list(ARMS),
        games=len(torch.unique(meta[:, 0])),
        seats=int(group.max() + 1),
        rows=len(meta),
        distinct=int(keep.sum()),
        maxReuse=int(reuse.max()),
        seed=list(SEEDS),
        device=args.device,
        torch=str(torch.__version__),
        training=digest(args.rows),
        vocabulary=digest(args.vocab),
        code={
            name: digest(Path(__file__).with_name(name + ".py"))
            for name in ("recurrence", "expert_controls", "expert_model")
        },
        decisions=sha(keep.tobytes()),
        league=0,
    )
    write(args.out / "plan.json", plan)
    print(plan["games"], plan["rows"], plan["distinct"], plan["maxReuse"], flush=True)
    for seed in SEEDS:
        for arm in ARMS:
            dest = args.out / (arm + "-" + str(seed))
            dest.mkdir(exist_ok=True)
            batches = select(meta, info, arm, seed)
            subset, idx, weights = batches
            write(
                dest / "sample.json",
                dict(
                    population=sha(subset.numpy().tobytes()),
                    order=sha(idx.numpy().tobytes()),
                    weight=sha(weights.numpy().tobytes()),
                ),
            )
            if not (dest / "sealed.json").exists():
                learn(args, meta, x, v, vx, dest, arm, seed, batches=batches)
    compare(args, v, vx)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for name in ["rows", "vocab", "out"]:
        p.add_argument(name, type=Path)
    p.add_argument("--device", choices=["cpu", "mps"], default="cpu")
    run(p.parse_args())
