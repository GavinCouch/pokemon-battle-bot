"""Learn OU opponent priors from frozen forecasts, before search.

Each row contains equally weighted hypotheses and the action observed later.
Labels identify a move by name plus its Tera flag, or a switch. A move absent
from every hypothesis contributes only to the category loss. Every example
still enters the proper scores and accuracy metrics.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

WORLDS, ACTIONS = 8, 14
CELLS = WORLDS * ACTIONS
SCHEMA = "ou-reply-1"


def load(folder):
    meta = json.loads((folder / "summary.json").read_text())
    if (meta["format"] != "gen9ou" or meta["worlds"] != WORLDS
            or meta["firstSeed"] != meta["source"] + meta["offset"]
            or meta["pairs"] < 1 or meta["examples"] < 1):
        raise ValueError("Unexpected corpus")
    n = meta["examples"]
    priors = np.zeros((n, WORLDS, ACTIONS), np.float32)
    # Label CELLS is reserved for missing targets. Padding never has mass.
    names = np.full(priors.shape, CELLS, np.uint8)
    classes = np.zeros(priors.shape, np.uint8)
    context = np.zeros((n, WORLDS, 4), np.float32)
    answers = np.empty((n, 2), np.uint8)
    pair = np.empty(n, np.int32)
    count = 0
    digest = hashlib.sha256()
    for i in range(meta["pairs"]):
        seed = meta["firstSeed"] + i
        raw = gzip.decompress((folder / f"{seed}.json.gz").read_bytes())
        digest.update(raw)
        data = json.loads(raw)
        if data["seed"] != seed or len(data["legs"]) != 2:
            raise ValueError(f"Incomplete seed {seed}")
        for leg in data["legs"]:
            for seat, target, kind, worlds in leg:
                if (seat not in (0, 1) or not 1 <= len(worlds) <= WORLDS
                        or not -1 <= target < CELLS or not 0 <= kind <= 2):
                    raise ValueError(f"Bad target at {seed}")
                pair[count] = i
                answers[count] = CELLS if target == -1 else target, kind
                catalog = {}
                for k, (hp, rival, boost, other, acts) in enumerate(worlds):
                    if (not 1 <= len(acts) <= ACTIONS or not 0 <= hp <= 1
                            or not 0 <= rival <= 1 or max(abs(boost), abs(other)) > 1):
                        raise ValueError(f"Unexpected hypothesis at {seed}")
                    context[count, k] = 1 - hp, 1 - rival, boost, other
                    for a, (label, group, p) in enumerate(acts):
                        if (not 0 <= label < CELLS or not 0 <= group <= 2
                                or not 0 < p <= 1.0001 or catalog.setdefault(label, group) != group):
                            raise ValueError(f"Inconsistent forecast at {seed}")
                        names[count, k, a] = label
                        classes[count, k, a] = group
                        priors[count, k, a] = p
                    if abs(sum(action[2] for action in acts) - 1) > .0001:
                        raise ValueError(f"Invalid prior at {seed}")
                if target >= 0 and catalog.get(target) != kind:
                    raise ValueError(f"Inconsistent label at {seed}")
                count += 1
    if count != n or digest.hexdigest() != meta["sha256"]:
        raise ValueError("Corpus contents differ from the manifest")
    return meta, pair, (priors, names, classes, context, answers)


def scores(theta, priors, classes, context):
    # Per-world softmax of log(prior) + bounded correction, with an 8% floor.
    # No mass crosses from one hypothesis to another or onto a masked action.
    d = np.log(np.maximum(priors, 1e-12)) - np.log(np.maximum(priors.max(2, keepdims=True), 1e-12))
    z = theta[0] * d
    features = [1., d, *(context[:, :, i, None] for i in range(4))]
    for group in (1, 2):
        effect = sum(t * x for t, x in zip(theta[group::2], features, strict=True))
        z += (classes == group) * effect
    weight = priors * np.exp(np.clip(z, -4, 4))
    norm = weight.sum(2, keepdims=True)
    base = weight / np.where(norm > 0, norm, 1.)
    worlds = np.count_nonzero(norm, axis=1)[:, :, None]
    mixed = (.08 * priors + .92 * base) / worlds
    return mixed, (base, worlds, z, features)


def objective(theta, batch, l2=.002):
    prior, names, classes, context, answers = batch
    mixed, (base, worlds, z, features) = scores(theta, prior, classes, context)
    loss = 0.
    g = np.zeros_like(mixed)
    for target, table, multiplier in [(0, names, 1.), (1, classes, .25)]:
        hit = (table == answers[:, target, None, None]) & (prior > 0)
        mass = (mixed * hit).sum((1, 2), keepdims=True)
        # If absent, changing mixture weights cannot make this label possible.
        supported = np.where(mass > 0, mass, 1.)
        loss -= multiplier * np.log(supported).mean()
        g -= multiplier * hit / supported
    g *= .92 / (len(prior) * worlds)
    dz = base * (g - (base * g).sum(2, keepdims=True)) * (np.abs(z) < 4.)
    gradient = np.empty_like(theta)
    gradient[0] = (dz * features[1]).sum()
    for k in (1, 2):
        where = dz * (classes == k)
        gradient[k::2] = [(where * x).sum() for x in features]
    return loss + .5 * l2 * (theta @ theta), gradient + l2 * theta


def metrics(theta, batch):
    priors, names, classes, context, answers = batch
    mixed, _ = scores(theta, priors, classes, context)
    n = len(priors)
    rows = np.arange(n)
    fields = {}
    for col, (title, table, size) in enumerate([("move", names, CELLS+1), ("kind", classes, 3)]):
        p = np.zeros((n, size))
        np.add.at(p, (rows[:, None, None], table), mixed)
        if not np.allclose(p.sum(1), 1., atol=1e-5):
            raise ValueError("Invalid calibrated probabilities")
        observed = answers[:, col]
        fields[title + "Brier"] = (p * p).sum(1) + 1 - 2 * p[rows, observed]
        fields[title + "Top1"] = (p.argmax(1) == observed).astype(float)
        if title == "kind":
            for k, label in [(1, "tera"), (2, "switch")]:
                used = observed == k
                fields[label + "Brier"] = (p[:, k] - used) ** 2
                fields[label + "Rate"] = used.astype(float)
                fields[label + "Forecast"] = p[:, k]
    return np.column_stack(list(fields.values())), list(fields)


def mini(data, ids):
    return tuple(block[ids] for block in data)


def report(theta, data, pair, ids, seed):
    if not len(ids):
        raise ValueError("Need a nonempty split")
    def series(params):
        chunks = []
        for j in range(0, len(ids), 512):
            vals, titles = metrics(params, mini(data, ids[j:j+512]))
            chunks.append(vals)
        return np.vstack(chunks), titles
    original, names = series(np.zeros(13))
    adjusted, _ = series(theta)
    groups, inverse, counts = np.unique(pair[ids], return_inverse=True, return_counts=True)
    diffs = np.zeros((len(groups), len(names)))
    np.add.at(diffs, inverse, adjusted - original)
    rng = np.random.default_rng(seed)
    # Reuse a matchup's entire set of turns from both legs on every draw.
    draws = []
    for _ in range(100):
        sample = rng.integers(len(groups), size=(100, len(groups)))
        draws.append(diffs[sample].sum(1) / counts[sample].sum(1)[:, None])
    lo, hi = np.quantile(np.vstack(draws), [.025, .975], axis=0)
    summary = {title: dict(before=a, after=b, change=b-a, change95=[low, high])
               for title, a, b, low, high in zip(names, original.mean(0), adjusted.mean(0), lo, hi, strict=True)}
    return dict(pairs=len(groups), firstPair=int(groups[0]), lastPair=int(groups[-1]),
                examples=len(ids), missing=int(np.sum(data[-1][ids, 0] == CELLS)), measures=summary)


def fit(data, train, validation, epochs, seed):
    rng = np.random.default_rng(seed)
    best, theta = np.zeros(13), np.zeros(13)
    history = []
    first = np.zeros(13)
    second = np.zeros(13)
    step = 0
    for epoch in range(epochs + 1):
        if epoch:
            indices = rng.permutation(train)
            for j in range(0, len(indices), 512):
                idx = indices[j:j+512]
                _, grad = objective(theta, mini(data, idx))
                step += 1
                first = .9 * first + .1 * grad
                second = .999 * second + .001 * grad ** 2
                theta -= .025 * (first / (1 - .9 ** step)) / (np.sqrt(second / (1 - .999 ** step)) + 1e-8)
                theta = theta.clip(-8., 8.)
        loss = 0.
        for j in range(0, len(validation), 512):
            idx = validation[j:j+512]
            loss += objective(theta, mini(data, idx), l2=0)[0] * len(idx) / len(validation)
        if not np.isfinite(loss):
            raise ValueError("Non-finite training run")
        if epoch == 0 or loss < min(history):
            best = theta.copy()
        history.append(loss)
        print(json.dumps(dict(epoch=epoch, validationLoss=loss)), flush=True)
    return best, history

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--train", type=int, default=640)
    ap.add_argument("--validation", type=int, default=128)
    ap.add_argument("--epochs", type=int, default=10)
    ap.add_argument("--seed", type=int, default=65628309)
    ap.add_argument("--evaluate", type=Path, help="Training output folder to evaluate on distinct pairs")
    args = ap.parse_args()
    meta, pair, data = load(args.folder)
    args.out.mkdir(parents=True, exist_ok=False)
    if args.evaluate:
        prior = json.loads((args.evaluate / "report.json").read_text())["corpus"]
        for key in ("format", "revision", "actor", "critic", "settings", "worker"):
            if prior[key] != meta[key]:
                raise ValueError("Incompatible evidence")
        if max(prior["firstSeed"], meta["firstSeed"]) < min(
                s["firstSeed"] + s["pairs"] for s in (prior, meta)):
            raise ValueError("Repeated matchup seed")
        model = json.loads((args.evaluate / "calibration.json").read_text())
        if model["schema"] != SCHEMA or model["revision"] != meta["revision"] or model["format"] != meta["format"]:
            raise ValueError("Incompatible model")
        theta = np.array(model["weights"])
        if theta.shape != (13,) or not np.isfinite(theta).all() or np.max(abs(theta)) > 8:
            raise ValueError("Invalid model")
        held = np.arange(len(pair))
        log = dict(weights=model, seed=args.seed)
    else:
        end = args.train + args.validation
        if min(args.train, args.validation, args.epochs, meta["pairs"] - end) < 1:
            raise ValueError("Need nonempty train, validation and test sets")
        train = np.flatnonzero(pair < args.train)
        dev = np.flatnonzero((pair >= args.train) & (pair < end))
        held = np.flatnonzero(pair >= end)
        if min(len(train), len(dev), len(held)) < 1:
            raise ValueError("Missing examples")
        theta, history = fit(data, train, dev, args.epochs, args.seed)
        log = dict(seed=args.seed, trainPairs=args.train, trainExamples=len(train),
                   validationPairs=args.validation, validationExamples=len(dev),
                   validationLoss=history, selectedEpoch=int(np.argmin(history)))
        model = dict(schema=SCHEMA, format=meta["format"], revision=meta["revision"], weights=theta.tolist())
        (args.out / "calibration.json").write_text(json.dumps(model, indent=2, allow_nan=False) + "\n")
    log.update(corpus=meta, test=report(theta, data, pair, held, args.seed))
    (args.out / "report.json").write_text(json.dumps(log, indent=2, allow_nan=False) + "\n")
    print(json.dumps(log["test"], allow_nan=False))


if __name__ == "__main__":
    main()
