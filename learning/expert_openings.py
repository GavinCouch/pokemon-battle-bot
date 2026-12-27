"""Seal development turn-one public observations separately from observed actions."""

import argparse
from collections import Counter
import json
import os
from pathlib import Path

import numpy as np
import torch

from expert_controls import examples, require, sha
from expert_model import PIN, ROW, GLOBAL, WIDTH
from expert_replays import digest


def opening(x):
    require(x.shape == (2, WIDTH) and np.isfinite(x).all(), "Invalid opening")
    mons = x[:, :-GLOBAL].reshape((2, 2, 6, ROW))
    context = x[:, -GLOBAL:]
    same = np.array_equal
    require(
        same(mons[0], mons[1, ::-1])
        and same(context[0, :16], context[1, 16:32])
        and same(context[0, 16:32], context[1, :16])
        and same(context[0, 32:43], context[1, 32:43])
        and same(context[0, 43:], -context[1, 43:]),
        "Mismatched seats",
    )
    require(
        (context[:, 42] == 1).all()
        and (mons[:, :, :, 1:6] == 0).all()
        and (mons[:, :, :, 7] == 1).all()
        and (mons[:, :, 0, 8] == 1).all()
        and (mons[:, :, 1:, 8] == 0).all(),
        "Not a clean opening",
    )
    return dict(
        slots=mons[0, :, :, 0].astype(int).tolist(),
        state=sha(x.astype("<f4", copy=False).tobytes()),
    )


def extract(meta, x):
    counts = Counter()
    staged = []
    subset = meta[:, 4] == 1
    entries = meta[subset].numpy()
    states = x[subset].numpy()
    for i in torch.unique(meta[:, 0]).tolist():
        mask = entries[:, 0] == i
        pair = entries[mask]
        counts["source"] += 1
        if len(pair) != 2:
            require(len(pair) < 2, "Too many actors on turn one")
            counts["missing" + str(2 - len(pair))] += 1
            continue
        require(pair[:, 5].tolist() == [0, 1], "Repeated seat")
        require(pair[0, 3] == pair[1, 3] and pair[0, 1] == pair[1, 1], "Inconsistent metadata")
        visible = opening(states[mask])
        labels = dict(
            fold=int(pair[0, 1]),
            knockout=bool(pair[0, 3]),
            high=bool(pair[:, 2].min() >= 1),
            orders=[dict(kind=int(k), move=int(m), target=int(t)) for k, m, t in pair[:, 6:9]],
        )
        staged.append((visible, labels))
        counts["accepted"] += 1
    return staged, counts


def seal(out, name, obj):
    with (out / name).open("x") as f:
        f.write(json.dumps(obj, allow_nan=False, separators=(",", ":")) + "\n")
    return digest(out / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("development", "vocabulary", "out"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    torch.set_num_threads(1)
    meta, x, vm, vx = examples(args.development, args.vocabulary)
    a, ca = extract(meta, x)
    b, cb = extract(vm, vx)
    require(ca["source"] == 1415 and cb["source"] == 144, "Unexpected cohort")
    records = a + b
    # No ordering by outcome, player identity, label, game length or rating.
    indices = np.random.default_rng(2026122716).permutation(len(records))
    args.out.mkdir(mode=0o700)
    fingerprints = {
        name: seal(args.out, name, [records[i][k] for i in indices])
        for k, name in enumerate(["views.json", "labels.json"])
    }
    report = dict(schema="expert-openings-v1", revision=PIN, folds=[ca, cb], hashes=fingerprints)
    seal(args.out, "receipt.json", report)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
