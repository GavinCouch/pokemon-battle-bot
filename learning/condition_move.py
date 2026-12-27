"""Change how probability is shared among moves that haven't been seen yet.

The source is a disjoint training fold of rated public games. A zero count
is not evidence that two moves are incompatible. No move is filtered out.
"""

import argparse
import json
import math
from collections import Counter, defaultdict
from itertools import permutations
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import load_file

from expert_controls import SEEDS, average_by_game, examples, interval, require, write
from expert_model import Expert, MOVES, forecast, losses
from expert_replays import digest
from expert_support import observations

ARMS = {"pool": 0.0, "partial": 0.5, "full": 1.0, "inverted": -0.5}


def count_pairs(meta, x):
    game, seat, species, move = observations(meta, x)
    groups = defaultdict(set)
    for g, p, s, m in zip(*(v.tolist() for v in (game, seat, species, move))):
        groups[(g, p, s)].add(m)
    rosters, marginal, pairs = Counter(), Counter(), Counter()
    for (_, _, s), moves in groups.items():
        if len(moves) > 4:
            continue
        rosters[s] += 1
        marginal.update((s, m) for m in moves)
        pairs.update((s, a, b) for a, b in permutations(moves, 2))
    require(sum(rosters.values()) > 0, "No supported members")
    return rosters, marginal, pairs, len(groups) - sum(rosters.values())


def lift(counts, smoothing=24):
    """Log change in probability of seeing m when a has been shown."""
    rosters, marginal, pairs, _ = counts
    require(math.isfinite(smoothing) and smoothing > 0, "Invalid prior strength")
    factors = defaultdict(dict)
    for (s, a), n in marginal.items():
        require(0 < n <= rosters[s], "Invalid evidence count")
        for (sp, m), seen in marginal.items():
            if sp != s or a == m:
                continue
            together = pairs[(s, a, m)]
            require(
                0 <= together <= min(n, seen) and together == pairs[(s, m, a)], "Invalid pair count"
            )
            ratio = (together * rosters[s] / seen + smoothing) / (n + smoothing)
            factors[(s, a)][m] = math.log(min(4.0, max(0.25, ratio)))
    return dict(factors)


def evidence(factors, vx):
    """Only input columns 0 through 4 are read, never the outcome or target."""
    factors_by_move = {}
    for key, changes in factors.items():
        row = torch.zeros(MOVES, dtype=torch.float64)
        for m, log_ratio in changes.items():
            row[m] = log_ratio
        factors_by_move[key] = row
    seen = torch.zeros((len(vx), MOVES), dtype=torch.bool)
    effects = torch.zeros_like(seen, dtype=torch.float64)
    for i, (s, *known) in enumerate(vx[:, :5].long().tolist()):
        slots = sorted({m for m in known if m})
        require(all(0 < m < MOVES for m in slots), "Unknown move token")
        if slots:
            seen[i, slots] = True
        if 0 < len(slots) < 4:
            for m in slots:
                if (s, m) in factors_by_move:
                    effects[i] += factors_by_move[(s, m)]
            effects[i] /= len(slots)
    effects.masked_fill_(seen, 0.0)
    return seen, effects


def rebalance(raw, seen, effects, scale):
    require(
        raw.shape == seen.shape == effects.shape and -1 <= scale <= 1, "Bad likelihood adjustment"
    )
    if scale == 0.0:
        return raw
    raw = raw.to(torch.float64)
    require(torch.isfinite(raw).all() and torch.isfinite(effects).all(), "Nonfinite evidence")
    adjust = (effects != 0.0).any(1)
    a = raw[adjust].masked_fill(seen[adjust], float("-inf"))
    b = a + scale * effects[adjust]
    shift = torch.logsumexp(a, 1) - torch.logsumexp(b, 1)
    result = raw.clone()
    result[adjust] += (scale * effects[adjust] + shift[:, None]).masked_fill(seen[adjust], 0.0)
    torch.testing.assert_close(result.logsumexp(1), raw.logsumexp(1), rtol=0.0, atol=1e-10)
    require(torch.equal(result[seen], raw[seen]), "Revealed move changed")
    return result


def metrics(logits, v, seen):
    k, m, d, _ = logits
    a, b, c, _ = losses(logits, v)
    joint = a + b + c
    use = v[:, 6] != 2
    offset = torch.arange(len(v))
    first = use & ~seen[offset, v[:, 7]]
    informed = first & seen.any(1)
    q, p, r = k.softmax(1), m.softmax(1), d.softmax(1)
    size = p.square().sum(1) * q[:, :2].square().sum(1) + r.square().sum(1) * q[:, 2].square()
    brier = 1 + size - 2 * torch.exp(-joint)

    def avg(values, keep=None):
        if keep is None:
            keep = torch.ones_like(first)
        ids = np.unique(v[keep, 0].numpy(), return_inverse=True)[1]
        return average_by_game(values[keep].double().numpy(), ids)

    return dict(
        joint=avg(joint),
        brier=avg(brier),
        new=avg(b, first),
        partial=avg(b, informed),
        firstTop=avg((m.argmax(1) == v[:, 7]).float(), informed),
        early=avg(joint, v[:, 4] <= 5),
        late=avg(joint, v[:, 4] >= 25),
        revealed=avg(b, use & ~first),
        switch=avg(c, ~use),
    )


def run(args):
    torch.set_num_threads(2)
    train, x, v, vx = examples(args.rows, args.vocab)
    require(not set(train[:, 0].tolist()) & set(v[:, 0].tolist()), "Validation game overlap")
    counts = count_pairs(train, x)
    table = lift(counts)
    seen, effects = evidence(table, vx)
    changed = effects.abs().amax(1) > 0
    use = v[:, 6] != 2
    new = use & ~seen[torch.arange(len(v)), v[:, 7]]
    report = dict(
        credit=0,
        rows=digest(args.rows),
        vocabulary=digest(args.vocab),
        members=sum(counts[0].values()),
        ignored=counts[-1],
        coobserved=sum(counts[2].values()) // 2,
        targets=len(v),
        eligible=int(changed.sum()),
        unseen=int(new.sum()),
        informed=int((new & seen.any(1)).sum()),
        affected=int((new & changed).sum()),
        seeds=SEEDS,
        checkpoints=[],
        arms=ARMS,
    )
    stats = defaultdict(list)
    for seed in SEEDS:
        path = args.source / f"pool-{seed}"
        model = Expert(tactical=True, mechanics=True)
        checkpoint = path / "expert.safetensors"
        item = json.loads((path / "sealed.json").read_text())
        require(
            item["weights"] == digest(checkpoint)
            and item["arm"] == "pool"
            and item["seed"] == seed,
            "Mismatch in frozen forecast",
        )
        report["checkpoints"].append(item["weights"])
        model.vocabulary(args.vocab)
        model.load_state_dict(load_file(checkpoint))
        k, m, d, f = [t.double() for t in forecast(model, vx)]
        for name, scale in ARMS.items():
            move = rebalance(m, seen, effects, scale)
            stats[name].append(metrics((k, move, d, f), v, seen))
    report["comparisons"] = {}
    for name in ARMS:
        values = {}
        for key in stats["pool"][0]:
            a, b = [np.stack([row[key] for row in stats[arm]]) for arm in (name, "pool")]
            if key in ("revealed", "switch"):
                np.testing.assert_allclose(a, b, rtol=0.0, atol=1e-10)
            values[key] = dict(
                mean=float(a.mean()),
                games=a.shape[1],
                bySeed=(a - b).mean(1).tolist(),
                **interval(a.mean(0), b.mean(0)),
            )
        print(name, values["joint"], values["partial"], flush=True)
        report["comparisons"][name] = values
    write(args.out, report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for k in ("rows", "vocab", "source", "out"):
        parser.add_argument(k, type=Path)
    run(parser.parse_args())
