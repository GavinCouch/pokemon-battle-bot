"""Estimate the benefit of changing just one lead in a paired OU opening.

A quartet holds both teams and the random streams fixed. It plays the
cross-product of two leads per player. During fitting, compare two starts
against the *same* opposing lead. At selection time average predictions
over the six possible opposing leads using only species and public rates.
"""
import argparse
import copy
import gzip
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

REVISION = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text())["showdown"]["revision"]


def rows(path, nteams):
    with open(path, "rb") as stream:
        meta = json.loads(stream.readline())
        lines = np.loadtxt(stream, dtype=np.int32, delimiter=",", ndmin=2)
    expected = ["team1", "team2", "lead1", "lead2", "score", "cut", "turns"]
    if (meta["revision"] != REVISION or meta["format"] != "gen9ou" or meta["split"] != "train"
            or meta["columns"] != expected or lines.shape != (meta["games"], 7) or len(lines) % 4):
        raise ValueError("Expected complete OU opening quartets on the training split")
    g = lines.reshape(-1, 4, 7)
    if (np.any(g[:, :, :2] < 0) or np.any(g[:, :, :2] >= nteams)
            or np.any(g[:, :, :2] != g[:, :1, :2]) or np.any((g[:, :, 2:4] < 0) | (g[:, :, 2:4] > 5))
            or np.any(g[:, 0, 2] == g[:, 1, 2]) or np.any(g[:, 0, 3] == g[:, 2, 3])
            or np.any(g[:, :2, 2] != g[:, 2:, 2]) or np.any(g[:, ::2, 3] != g[:, 1::2, 3])
            or np.any(np.abs(g[:, :, 4]) > 1) or np.any((g[:, :, 5] < 0) | (g[:, :, 5] > 1))):
        raise ValueError("Mismatched teams, leads or results within a quartet")
    return meta, g[~np.any(g[:, :, 5], axis=1)]


def features(table):
    names = sorted(set(table["ids"]) | set(table["species"]))
    raw = np.array(table["table"], np.float32)
    if raw.shape != (len(table["ids"]), len(table["species"]), 64) or not np.isfinite(raw).all():
        raise ValueError("Expected finite preview features")
    eye = np.eye(len(names), dtype=np.float32)
    home = eye[[names.index(name) for name in table["ids"]]][:, None, :]
    away = eye[[names.index(name) for name in table["species"]]][None, :, :]
    expand = lambda x: np.broadcast_to(x, (*raw.shape[:2], len(names)))
    return names, torch.from_numpy(np.concatenate([raw, expand(home), expand(away)], axis=2))


def pairs(rosters, games):
    # The same scorer controls both sides. Reverse outcomes for player 2.
    side = []
    for seat in range(2):
        order = [0, 1, 2, 3] if not seat else [0, 2, 1, 3]
        g = games[:, order]
        ours = rosters[g[:, 0, seat, None], g[:, :2, seat + 2], 0]
        them = rosters[g[:, 0, 1 - seat], :, 1]
        start = rosters[g[:, 0, 1 - seat, None], g[:, ::2, 3 - seat], 1]
        outcome = (1 - seat * 2) * g[:, :, 4].astype(np.float32) * .5
        side.append((ours, them, start, outcome[:, ::2] - outcome[:, 1::2]))
    return [torch.from_numpy(np.concatenate(data, axis=0)) for data in zip(*side)]


def model(width, hidden):
    return nn.Sequential(nn.Linear(width, hidden), nn.ReLU(), nn.Linear(hidden, 16),
                         nn.ReLU(), nn.Linear(16, 1, bias=False))


def contrasts(prediction, ids):
    a, _, b, target = ids
    y = prediction[a[:, :, None], b[:, None, :]]
    return y[:, 0] - y[:, 1], target


@torch.no_grad()
def measure(net, x, ids):
    q = net(x).squeeze(-1)
    diff, y = contrasts(q, ids)
    a, roster, _, _ = ids
    active = y != 0
    # This score must ignore which of the six opponents led the test games.
    full = q[a[:, :, None], roster[:, None, :]]
    rates = .06 + x[0, roster, 35]
    weighted = (full * rates[:, None, :]).sum(2)
    equal = full.mean(2)
    def improvement(z):
        # Uniform over the two candidate leads is the reference.
        delta = (z[:, 0] - z[:, 1]).sign() * y.mean(1) * .5
        # Cluster the two seats by quartet for the uncertainty report.
        delta = delta.reshape(2, -1).mean(0)
        return dict(gain=float(delta.mean()), se=float(delta.std() / len(delta)**.5))
    return dict(mse=float((diff - y).square().mean()), null_mse=float(y.square().mean()),
                decisive=int(active.sum()), accuracy=float((diff[active].sign() == y[active]).float().mean())
                if active.any() else 0., weighted=improvement(weighted), equal=improvement(equal))


def run(args):
    if min(args.threads, args.epochs, args.batch, args.hidden) < 1 or args.hidden > 256:
        raise ValueError("Choose positive training settings and at most 256 hidden units")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    with gzip.open(args.table, "rt") as stream:
        table = json.load(stream)
    if (table["revision"], table["format"], table["split"]) != (REVISION, "gen9ou", "train"):
        raise ValueError("Wrong training table")
    rosters = np.asarray(table["rosters"], dtype=np.int64)
    meta, trials = rows(args.trials, len(rosters))
    # The same team pairing can recur in a long run. Keep its first
    # appearance even when the seats are reversed in a later quartet.
    _, unique = np.unique(np.sort(trials[:, 0, :2], axis=1), axis=0, return_index=True)
    repeats = len(trials) - len(unique)
    trials = trials[np.sort(unique)]
    if len(trials) < 30:
        raise ValueError("Too few complete quartets")
    names, x = features(table)
    # Withhold whole quartets, including both sides, before making pairs.
    a, b = int(.8 * len(trials)), int(.9 * len(trials))
    train, dev, test = [pairs(rosters, part) for part in np.split(trials, [a, b])]
    net = model(x.shape[2], args.hidden)
    optimizer = torch.optim.AdamW(net.parameters(), lr=.003, weight_decay=.02)
    best = None
    for epoch in range(1, args.epochs + 1):
        batches = rng.permutation(train[0].shape[0])
        for i in range(0, len(batches), args.batch):
            ix = torch.from_numpy(batches[i:i + args.batch])
            own, _, opp, outcome = [field[ix] for field in train]
            pred = net(x[own[:, :, None], opp[:, None, :]]).squeeze(-1)
            loss = (pred[:, 0] - pred[:, 1] - outcome).square().mean() + .002 * pred.square().mean()
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
        report = measure(net, x, dev)
        if not best or report["mse"] < best[0]:
            best = (report["mse"], epoch, copy.deepcopy(net), report)
        print(json.dumps(dict(epoch=epoch, validation=report)), flush=True)
    _, epoch, winner, validation = best
    test_stats = measure(winner, x, test)
    layers = [dict(weight=layer.weight.detach().tolist(),
                   bias=layer.bias.detach().tolist() if layer.bias is not None else [0.])
              for layer in winner if isinstance(layer, nn.Linear)]
    # Store fixed examples for a cross-language check before use.
    probes = [[0, 0], [len(x) - 1, 0], [len(x) // 2, x.shape[1] - 1]]
    checks = [dict(own=table["ids"][i], other=table["species"][j], x=x[i, j, :64].tolist(),
                   expected=float(winner(x[i, j]).detach().item())) for i, j in probes]
    report = dict(architecture="ou-openings-v1", format="gen9ou", revision=REVISION, epoch=epoch,
                  seed=args.seed, source=meta["seed"], games=meta["games"], quartets=len(trials),
                  duplicateGroups=repeats, trainGroups=a, validationGroups=b-a, testGroups=len(trials)-b, validation=validation,
                  test=test_stats)
    print(json.dumps(report), flush=True)
    with open(args.out, "x") as stream:
        json.dump(dict(**report, names=names, layers=layers, checks=checks), stream, allow_nan=False,
                  separators=(",", ":"))
        stream.write("\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("table")
    ap.add_argument("trials")
    ap.add_argument("out")
    for name, value in dict(seed=73215, hidden=48, batch=2048, epochs=24, threads=1).items():
        ap.add_argument("--" + name, type=int, default=value)
    run(ap.parse_args())
