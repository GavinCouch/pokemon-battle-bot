"""Purged inner folds for replay calibration. Only pre-turn species may group teams."""
from collections import Counter, defaultdict

import numpy as np
import torch

from expert_controls import require
from expert_model import ROW, GLOBAL


def grouped(meta, x, bases):
    """Transitive grouping can connect almost the entire pool. Instead
    assign each match by its more common lineup and remove every neighbor
    across each split, including the less common opposing preview.
    """
    require(bool(torch.all(meta[:, 1] == 0)) and len(meta) == len(x), "Training records only")
    games, first, inverse = np.unique(meta[:, 0].numpy(), return_index=True, return_inverse=True)
    require(len(games) >= 5, "Need at least five games")
    # Only the first eligible position is consulted. Either seat may be first.
    board = x[first, :-GLOBAL].view(-1, 2, 6, ROW)[:, :, :, 0].long().numpy()
    board = np.asarray(bases)[board]
    pairs = [tuple(sorted(tuple(sorted(r)) for r in rows)) for rows in board.tolist()]
    require(all(min(r) > 0 for pair in pairs for r in pair), "Incomplete preview")
    counts = Counter(r for pair in pairs for r in pair)
    buckets = defaultdict(list)
    for i, pair in enumerate(pairs):
        primary = min(pair, key=lambda r: (-counts[r], r))
        buckets[primary].append(i)
    size = np.zeros(5, dtype=int)
    fold = np.full(len(games), -1, dtype=int)
    for key in sorted(buckets, key=lambda r: (-len(buckets[r]), r)):
        i = int(size.argmin())
        fold[buckets[key]] = i
        size[i] += len(buckets[key])
    require(min(size) > 0 and (fold >= 0).all(), "Insufficient lineup diversity")
    splits = []
    for i in range(5):
        held = fold == i
        blocked = {r for j in np.flatnonzero(held) for r in pairs[j]}
        use = np.array([blocked.isdisjoint(pair) for pair in pairs])
        require(use.any() and not (held & use).any(), "Cross-fit roster overlap or empty fold")
        splits.append((torch.from_numpy(use[inverse]), torch.from_numpy(held[inverse])))
    require((torch.stack([v for _, v in splits]).sum(0) == 1).all(), "Missing or extra forecast")
    return splits
