"""Compare value checkpoints on a new, disjoint set of whole simulator games."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from safetensors import safe_open
from safetensors.torch import load_file

from train_value import Data, REVISION, Value


def separate(seed, games, training):
    # Same mapping as engine/src/bin/selfplay.rs. Check every game seed, not
    # just the first one. The stride is odd and thus invertible modulo 2**64.
    modulus = 1 << 64
    step = 0x9E3779B97F4A7C15
    for base, size in training.items():
        offset = (seed - base) * pow(step, -1, modulus) % modulus
        if not (0 < size < modulus and 0 < games < modulus and size <= offset <= modulus - games):
            raise ValueError("Overlapping training and test game seeds")


def group_loss(ids, values, games):
    if len(ids) != len(values) or not np.isfinite(values).all():
        raise ValueError("Invalid per-position losses")
    if not np.array_equal(ids, ids.astype(np.int64)) or (ids < 0).any() or (ids >= games).any():
        raise ValueError("Invalid game number")
    groups = ids.astype(np.int64)
    sizes = np.bincount(groups, minlength=games)
    if not sizes.all():
        raise ValueError("Every game must have observations")
    return np.bincount(groups, weights=values, minlength=games) / sizes


def paired(before, after, n=10000):
    if len(before) == 0 or before.shape != after.shape or before.ndim != 1 or n < 1:
        raise ValueError("Expected matching game losses")
    change = after - before
    if not np.isfinite(change).all():
        raise ValueError("Invalid loss change")
    rng = np.random.default_rng(50878)
    samples = np.concatenate([
        rng.choice(change, (min(64, n-i), len(change))).mean(axis=1)
        for i in range(0, n, 64)
    ])
    return dict(delta=float(change.mean()), delta95=np.quantile(samples, [.025, .975]).tolist(),
                replicates=n, degenerate=bool(samples.max() == samples.min()))


def read_checkpoint(path, training, fmt):
    with safe_open(path, framework="pt") as data:
        meta = data.metadata()
    if meta["format"] != fmt or meta["revision"] != REVISION:
        raise ValueError("Wrong checkpoint format or revision")
    if set(json.loads(meta["training_seeds"])) != set(training):
        raise ValueError("Unexpected training seeds")
    weights = load_file(path)
    width = weights["shared.weight"].shape[1]
    if width not in (128, 192):
        raise ValueError("Unexpected feature schema")
    net = Value(width).eval()
    net.load_state_dict(weights)
    return net, width, dict(epoch=int(meta["epoch"]), parameters=sum(p.numel() for p in net.parameters()),
                            sha256=hashlib.sha256(path.read_bytes()).hexdigest())


@torch.inference_mode()
def compare(args):
    torch.set_num_threads(1)
    data = Data(args.test, 386, "gen9ou")
    if data.meta["schema"] != "matchups-v2" or not data.meta["value_guide"] or data.meta["nodes"] <= 0:
        raise ValueError("Expected a search validation corpus")
    rows = data.rows
    games = data.meta["games"]
    ids = rows[:, 0]
    if (np.diff(ids) < 0).any() or not np.isin(rows[:, 1], [-1, 0, 1]).all():
        raise ValueError("Invalid game order or score")
    if np.any((np.diff(ids)==0) & (np.diff(rows[:, 1])!=0)):
        raise ValueError("Contradictory outcomes within a game")
    labels = (rows[:, 1].astype(np.float64) + 1.) / 2.
    models = {
        "transferred": (args.random, {17133236: 10000000, 29110372: 10000000}, "gen9randombattle"),
        "ou_policy_games": (args.base, {84600000: 200000}, "gen9ou"),
        "ou_mixed": (args.candidate, {84600000: 200000, 87500000: 32768}, "gen9ou"),
    }
    result = dict(test=data.meta, positions=len(rows), checkpoints={}, comparisons={})
    losses = {}
    for label, (file, training, fmt) in models.items():
        # 10 million is the maximum file size accepted by the generator.
        separate(data.meta["seed"], games, training)
        model, width, desc = read_checkpoint(file, training, fmt)
        logits = []
        for i in range(0, len(rows), 4096):
            x = torch.from_numpy(rows[i:i+4096, 2:].copy()).view(-1,2,192)[:, :, :width]
            v = model(x)
            torch.testing.assert_close(model(x.flip(1)), -v, rtol=1e-5, atol=1e-6)
            logits.append(2*v.double().numpy())
        logit = np.concatenate(logits)
        p = np.exp(-np.logaddexp(0., -logit))
        brier = group_loss(ids, (p-labels)**2, games)
        nll = group_loss(ids, np.logaddexp(0., logit)-logit*labels, games)
        losses[label] = brier
        result["checkpoints"][label] = dict(**desc, brier=float(brier.mean()), logLoss=float(nll.mean()))
    for label in ("transferred", "ou_policy_games"):
        result["comparisons"][label] = paired(losses[label], losses["ou_mixed"])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("test", "random", "base", "candidate"):
        parser.add_argument(name, type=Path)
    print(json.dumps(compare(parser.parse_args()), indent=2, allow_nan=False))
