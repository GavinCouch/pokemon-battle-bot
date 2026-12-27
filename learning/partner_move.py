"""Estimate the evidence teammates provide about still unseen moves.

Use the public acting team, never the matching player's private request.
No label or final team is accessed when forecasting. An unobserved move
is possible, including when the training library has no such example.
"""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import numpy as np
import torch
from safetensors.torch import load_file
import condition_move as pair
from expert_controls import examples, require, SEEDS, interval, average_by_game, write
from expert_model import ROW, MOVES, SPECIES, Expert, forecast
from expert_replays import digest

ARMS = {
    "pairs": ("unique", 0.0, False),
    "partners": ("unique", 1.0, False),
    "soft": ("unique", 0.5, False),
    "double": ("unique", 2.0, False),
    "inverse": ("unique", -1.0, False),
    "opposite": ("unique", 1.0, True),
    "complete": ("complete", 1.0, False),
    "repeated": ("repeated", 1.0, False),
}


def species_rows(x):
    require(len(x) > 0 and x.ndim == 2 and x.shape[1] >= 12 * ROW, "Missing public team")
    ids = x[:, : 12 * ROW : ROW]
    require(
        torch.isfinite(ids).all() and ((ids >= 1) & (ids < SPECIES) & (ids == ids.round())).all(),
        "Invalid public species",
    )
    return ids.long().tolist()


def members(meta, x):
    require(len(x) == len(meta) and bool((meta[:, 1] == 0).all()), "Training data only")
    keys = {}
    reveals = defaultdict(set)
    first = {}
    bad = set()
    for row, ids in zip(meta.tolist(), species_rows(x)):
        game, _, _, finish, _, seat, kind, move, *_ = row
        require(
            game >= 0 and seat in (0, 1) and finish in (0, 1) and kind in (0, 1, 2),
            "Invalid record",
        )
        ally = ids[:6]
        # An active form can change, so only use what had appeared at
        # the first actor decision and quarantine non-unique matches.
        roster = tuple(sorted(ally))
        key = (game, seat)
        unique = keys.setdefault(key, (roster, finish))
        require(finish == unique[1], "Outcome changed within a game")
        s = ally[0]
        actor = (game, seat, s)
        if len(set(ally)) != 6 or len(set(unique[0])) != 6:
            bad.add(actor)
        first.setdefault(actor, tuple(sorted(ally[1:])))
        if kind == 2:
            continue
        require(0 < move < MOVES, "Invalid move")
        reveals[actor].add(move)
    records = []
    for (g, seat, s), moves in reveals.items():
        key = g, seat, s
        roster, finish = keys[g, seat]
        allies = first[key]
        if key in bad or len(moves) > 4 or s not in roster or tuple(sorted((s, *allies))) != roster:
            continue
        records.append((roster, finish, s, allies, moves))
    require(len(records) > 0, "No trustworthy members")
    return records, len(reveals) - len(records)


def counts(records, mode):
    require(mode in {"unique", "complete", "repeated"}, "Bad count rule")
    records = [r for r in records if r[1] or mode != "complete"]
    require(bool(records), "No members")
    weight = Counter((roster, s) for roster, _, s, _, _ in records)
    n, ally, seen, joint = Counter(), Counter(), Counter(), Counter()
    for roster, _, s, partners, moves in records:
        w = 1.0 if mode == "repeated" else 1.0 / weight[(roster, s)]
        n[s] += w
        for a in partners:
            ally[s, a] += w
            for m in moves:
                joint[s, a, m] += w
        for m in moves:
            seen[s, m] += w
    return n, ally, seen, joint


def evidence(stats, smoothing=16.0):
    require(math.isfinite(smoothing) and smoothing > 0, "Bad prior")
    n, ally, seen, joint = stats
    rows = defaultdict(dict)
    for (s, m), mass in seen.items():
        require(0 < mass <= n[s] + 1e-8, "Inconsistent move incidence")
        rows[s][m] = mass
    changes = {}
    for (s, a), shared in ally.items():
        require(a != s and 0 < shared <= n[s] + 1e-8, "Invalid accompanying species")
        effects = {}
        for m, mass in rows[s].items():
            k = joint[s, a, m]
            require(0 <= k <= min(shared, mass) + 1e-8, "Inconsistent paired observations")
            ratio = (k * n[s] / mass + smoothing) / (shared + smoothing)
            effects[m] = math.log(min(4.0, max(0.25, ratio)))
        changes[s, a] = effects
    return changes


def effects(table, x, seen, opposite=False):
    require(seen.shape == (len(x), MOVES) and seen.dtype == torch.bool, "Unrecognized move mask")
    adjust = torch.zeros(seen.shape, dtype=torch.float64)
    slots = seen.sum(1).tolist()
    cache = {}
    for i, ids in enumerate(species_rows(x)):
        s = ids[0]
        bench = tuple(sorted(ids[6:12] if opposite else ids[1:6]))
        if len(set(bench)) != len(bench) or slots[i] >= 4 or (not opposite and s in bench):
            continue
        key = s, bench
        if key not in cache:
            row = torch.zeros(MOVES, dtype=torch.float64)
            for a in bench:
                for m, c in table.get((s, a), {}).items():
                    row[m] += c / len(bench)
            cache[key] = row
        adjust[i] = cache[key]
    return adjust.masked_fill_(seen, 0.0)


def score(k, m, d, f, meta, seen):
    result = pair.metrics((k, m, d, f), meta, seen)
    use = (meta[:, 6] != 2) & ~seen.any(1)
    if bool(use.any()):
        labels = meta[use, 7]
        ids = np.unique(meta[use, 0].numpy(), return_inverse=True)[1]
        logits = m[use]
        result["first"] = average_by_game(
            (-logits.log_softmax(1)[torch.arange(len(labels)), labels]).numpy(), ids
        )
        result["beforeTop"] = average_by_game((logits.argmax(1) == labels).double().numpy(), ids)
    return result


def run(args):
    torch.set_num_threads(2)
    train, x, meta, vx = examples(args.rows, args.vocab)
    require(not set(train[:, 0].tolist()) & set(meta[:, 0].tolist()), "Repeated game")
    records, ignored = members(train, x)
    seen, base = pair.evidence(pair.lift(pair.count_pairs(train, x)), vx)
    training = {}
    climates = {}
    for mode in ("unique", "complete", "repeated"):
        raw = counts(records, mode)
        training[mode] = dict(
            mass=sum(raw[0].values()), species=len(raw[0]), combinations=len(raw[1])
        )
        table = evidence(raw)
        climates[mode, False] = effects(table, vx, seen)
        if mode == "unique":
            climates[mode, True] = effects(table, vx, seen, True)
    first = (meta[:, 6] != 2) & ~seen.any(1)
    changed = climates["unique", False].abs().amax(1) > 0
    result = dict(
        credit=0,
        rows=digest(args.rows),
        vocabulary=digest(args.vocab),
        arms=ARMS,
        members=len(records),
        excluded=ignored,
        training=training,
        first=int(first.sum()),
        affectedFirst=int((changed & first).sum()),
        affected=int(changed.sum()),
        seeds=SEEDS,
        parents=[],
    )
    stats = defaultdict(list)
    for seed in SEEDS:
        folder = args.source / f"pool-{seed}"
        path = folder / "expert.safetensors"
        seal = json.loads((folder / "sealed.json").read_text())
        require(
            seal["arm"] == "pool" and seal["seed"] == seed and digest(path) == seal["weights"],
            "Changed training model",
        )
        result["parents"].append(seal["weights"])
        model = Expert(tactical=True, mechanics=True)
        model.vocabulary(args.vocab)
        model.load_state_dict(load_file(path))
        k, m, d, f = [a.double() for a in forecast(model, vx)]
        pair_only = pair.rebalance(m, seen, base, 1.0)
        for name, (mode, amount, flip) in ARMS.items():
            impact = climates[mode, flip] * amount
            p = pair.rebalance(pair_only, seen, impact, 1.0)
            stats[name].append(score(k, p, d, f, meta, seen))
    report = result["comparisons"] = {}
    for name in ARMS:
        values = report[name] = {}
        for metric in stats["pairs"][0]:
            a, b = [np.stack([s[metric] for s in stats[arm]]) for arm in (name, "pairs")]
            if metric in ("revealed", "switch"):
                np.testing.assert_allclose(a, b, rtol=0, atol=1e-10)
            values[metric] = dict(
                mean=float(a.mean()),
                games=a.shape[1],
                bySeed=(a - b).mean(1).tolist(),
                **interval(a.mean(0), b.mean(0)),
            )
        print(name, values["joint"], values["first"], flush=True)
    write(args.out, result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for arg in ("rows", "vocab", "source", "out"):
        parser.add_argument(arg, type=Path)
    run(parser.parse_args())
