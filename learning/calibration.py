"""Check whether a win estimate transfers to unseen matchups.

Even-numbered seeds fit one common multiplier on the log odds. Odd seeds
measure the change in Brier score. Both seats stay together at all times.
This is a post-game diagnostic. It never changes the logged decisions.
"""

import argparse
import gzip
import json
from pathlib import Path

import numpy as np


def transform(log_odds, slope):
    return 1 / (1 + np.exp(-slope * log_odds))


def fit(log_odds, outcomes):
    if not len(log_odds) or np.all(log_odds == 0):
        return 1.0
    # The derivative of logistic log loss is monotonic in the slope.
    lo, hi = .1, 4.
    for _ in range(32):
        mid = (lo + hi) / 2
        residual = transform(log_odds, mid) - outcomes
        if np.sum(log_odds * residual) < 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def traces(folder, summary):
    rows = []
    pairs = (folder / 'pairs.jsonl').read_text().splitlines()
    if len(pairs) != summary['pairs'] or summary['verifiedReplays'] != 2 * len(pairs):
        raise ValueError('Expected a complete benchmark')
    for index, line in enumerate(pairs):
        pair = json.loads(line)
        seed = pair['seed']
        if seed != summary['seed'] + index or len(pair['games']) != 2:
            raise ValueError('Missing or out-of-order matchup')
        for game, seat in zip(pair['games'], [1, 2]):
            with gzip.open(folder / f'{seed}-{seat}.trace.json.gz') as f:
                for row in json.load(f):
                    p = row['decision'].get('probability')
                    if row['side'] != f'p{seat}' or p is None:
                        continue
                    if not 0 <= p <= 1:
                        raise ValueError('Invalid probability')
                    rows.append([seed, p, game['score']])
    return np.array(rows, dtype=np.float64).reshape(-1, 3)


def measure(folder):
    summary = json.loads((folder / 'summary.json').read_text())
    seeds, p, outcomes = traces(folder, summary).T
    train = seeds % 2 == 0
    if not train.any() or train.all():
        raise ValueError('Each split needs at least one scored position')
    clipped = p.clip(1e-6, 1-1e-6)
    logits = np.log(clipped / (1 - clipped))
    slope = fit(logits[train], outcomes[train])
    raw = (p[~train] - outcomes[~train]) ** 2
    adjusted = (transform(logits[~train], slope) - outcomes[~train]) ** 2
    held_out, group = np.unique(seeds[~train], return_inverse=True)
    diff = np.bincount(group, weights=adjusted - raw)
    counts = np.bincount(group)
    rng = np.random.default_rng(256135)
    draws = []
    for _ in range(100):
        sample = rng.integers(0, len(held_out), (100, len(held_out)))
        draws.extend(diff[sample].sum(axis=1) / counts[sample].sum(axis=1))
    return dict(format=summary['format'], revision=summary['revision'], seed=summary['seed'],
                player=summary['playerA']['name'], opponent=summary['playerB']['name'],
                fitPairs=len(np.unique(seeds[train])), testPairs=len(held_out),
                fitPositions=int(train.sum()), testPositions=int((~train).sum()),
                slope=slope, rawBrier=float(np.mean(raw)), adjustedBrier=float(np.mean(adjusted)),
                difference=float(np.mean(adjusted - raw)),
                difference95=np.quantile(draws, [.025, .975]).tolist())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    print(json.dumps(measure(parser.parse_args().folder), indent=2, allow_nan=False))
