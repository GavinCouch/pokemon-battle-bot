"""Retrospective interaction checks on sealed, local opening forks.

Both seats together cancel a signed interaction in a zero-sum game. Keep
p1 as the fixed coordinate and use independent chance draws to distinguish
a persistent effect from variation within a single sampled continuation.
"""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
import os
from pathlib import Path

import numpy as np

SEED = 202612272512
SAMPLES = 10_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sign(x):
    return int(x > 0) - int(x < 0)


def contrasts(orders):
    """bb, hb, bh, hh are p1 win points, with the first letter p1's action."""
    require(len(orders) == 4 and all(x in (0, 0.5, 1) for x in orders), "Invalid payoffs")
    bb, hb, bh, hh = orders
    p1 = (hb - bb, hh - bh)
    p2 = (bb - bh, hb - hh)
    interaction = p1[1] - p1[0]
    require(p2[1] - p2[0] == -interaction, "Lost zero-sum symmetry")
    return interaction, p1, p2


def direction(left, right):
    # A tie in either column is not a strict reversal.
    return sign(left) if left * right < 0 else 0


def table(draws):
    require(len(draws) == 2, "Expected two draws")
    (a, *x), (b, *y) = map(contrasts, draws)
    effects = {
        "signed": (a + b) / 2,
        "absolute": abs(a + b) / 2,
        "singleSquare": (a * a + b * b) / 2,
        "meanSquare": ((a + b) / 2) ** 2,
        "product": a * b,
        "left": sign(a),
        "right": sign(b),
        "joint": sign(a) * sign(b),
    }
    counts = Counter(positive=0, negative=0, zero=0)
    counts[{-1: "negative", 0: "zero", 1: "positive"}[sign(a + b)]] += 1
    for d, v in enumerate((a, b)):
        counts[f"draw{d}" + {-1: "Negative", 0: "Zero", 1: "Positive"}[sign(v)]] += 1
    for seat, (u, v) in enumerate(zip(x, y), 1):
        flip = direction(u[0] + v[0], u[1] + v[1]) != 0
        stable = direction(*u) != 0 and direction(*u) == direction(*v)
        require(not stable or flip, "Inconsistent reversal")
        for label, hit in (("reversed", flip), ("repeated", stable)):
            counts[f"p{seat}{label.title()}"] += int(hit)
            effects[f"p{seat}{label.title()}"] = float(hit)
    return counts, effects


def grids(row, outcomes):
    human = row["observed"]
    proposed = [o["action"] for o in row["proposals"]]
    require(len(human) == len(proposed) == 2, "Incomplete proposals")
    if any(p["fallback"] for p in row["proposals"]):
        return None
    if any(not a or a == b for a, b in zip(human, proposed)):
        return None
    menu = [(proposed[0], proposed[1]), (human[0], proposed[1]),
            (proposed[0], human[1]), (human[0], human[1])]
    require(len(set(menu)) == 4 and len(row["orderPairs"]) == 4 and
            set(map(tuple, row["orderPairs"])) == set(menu), "Incomplete action grid")
    require(len(outcomes) == 8, "Expected eight branches")
    lookup = {}
    bad = False
    for o in outcomes:
        d, actions = o["draw"], tuple(o["actions"])
        require(d in (0, 1) and actions in menu and (d, actions) not in lookup, "Invalid cell")
        require(o["winner"] in ("p1", "p2", "tie"), "Invalid result")
        require(o["unavailable"] >= 0 and o["fallbacks"] >= 0, "Invalid quarantine")
        bad |= bool(o["unavailable"] or o["fallbacks"])
        lookup[d, actions] = {"p1": 1, "tie": 0.5, "p2": 0}[o["winner"]]
    if bad:
        return None
    return [[lookup[d, a] for a in menu] for d in range(2)]


def estimates(clusters):
    require(len(clusters) > 1, "Insufficient source games")
    keys = sorted(next(iter(clusters.values()))[0])
    require(all(set(r) == set(keys) for rows in clusters.values() for r in rows), "Missing metrics")
    game_means = np.array([[sum(o[k] for o in outputs) / len(outputs) for k in keys]
                           for outputs in clusters.values()], dtype=float)

    def decode(means):
        values = dict(zip(keys, means.T))
        values["signCovariance"] = values.pop("joint") - values.pop("left") * values.pop("right")
        return values

    population = decode(game_means.mean(0))
    resampled = defaultdict(list)
    rng = np.random.default_rng(SEED)
    for _ in range(SAMPLES // 100):
        ix = rng.integers(len(clusters), size=(100, len(clusters)))
        for k, v in decode(game_means[ix].mean(1)).items():
            resampled[k].append(v)
    result = {}
    for key, mean in population.items():
        interval = np.quantile(np.concatenate(resampled[key]), [0.025, 0.975])
        require(math.isfinite(mean) and np.isfinite(interval).all(), "Nonfinite estimate")
        result[key] = dict(mean=float(mean), paired95=interval.tolist())
    return result


def describe(mapped, audited, reference):
    require(len({r["seed"] for r in mapped["rows"]}) == len(mapped["rows"]), "Duplicate condition")
    lookup = {r["seed"]: r["outcomes"] for r in audited["rows"]}
    require(len(lookup) == len(audited["rows"]), "Duplicate audited row")
    groups = defaultdict(list)
    counts = Counter()
    for row in mapped["rows"]:
        records = lookup.pop(row["seed"], [])
        require(len(records) == 2 * len(row["orderPairs"]), "Missing recorded branch")
        draws = grids(row, records)
        if draws is not None:
            raw, values = table(draws)
            counts.update(raw)
            groups[row["index"]].append(values)
    require(not lookup, "Unexpected audited rows")
    n = sum(len(x) for x in groups.values())
    earlier = reference["results"]["changedReplyInteraction"]
    require(n * 2 == earlier["comparisons"] and len(groups) == earlier["clusters"] and
            earlier["equal"] == len(groups), "Mismatch with two-seat estimate")
    return dict(credit=0, seed=SEED, replicates=SAMPLES, conditions=n, sources=len(groups),
                counts=dict(counts), metrics=estimates(groups))


def load(path):
    data = {}
    for k in ("mapped", "played", "audited"):
        raw = (path / "data" / (k + ".json")).read_bytes()
        require(raw.endswith(b"\n"), "Unsealed file")
        data[k] = (json.loads(raw), sha256(raw[:-1]).hexdigest(), sha256(raw).hexdigest())
    base = json.loads((path / "report.json").read_bytes())
    for v, _, _ in data.values():
        require(v["key"] == base["key"], "Study mismatch")
    require(data["played"][0]["mapped"] == data["mapped"][1] and
            data["audited"][0]["played"] == data["played"][1] and
            base["verified"] == data["audited"][2], "Broken study commitment")
    return describe(data["mapped"][0], data["audited"][0], base)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    answer = load(args.study)
    with args.output.open("x") as handle:
        handle.write(json.dumps(answer, allow_nan=False, indent=2) + "\n")
    print(answer["conditions"], "conditions from", answer["sources"], "games")
