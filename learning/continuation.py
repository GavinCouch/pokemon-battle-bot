"""Distill a player-view actor into a cheap per-action search prior."""

import argparse
import json
import math
from pathlib import Path
import subprocess

import numpy as np
from safetensors.torch import load_file, save_file
import torch
from torch import nn
from torch.nn import functional as F

from train_value import Data, REVISION

WIDTH = 48
SIZE = 2 + 14 * (1 + WIDTH)
SCHEMA = "continuation-v1"


class Prior(nn.Module):
    def __init__(self):
        super().__init__()
        self.hidden = nn.Linear(WIDTH, 16)
        self.out = nn.Linear(16, 1)
        nn.init.zeros_(self.out.weight)
        nn.init.zeros_(self.out.bias)

    def forward(self, x):
        return x[..., 0] + self.out(F.relu(self.hidden(x))).squeeze(-1)


def decode(rows):
    if rows.ndim != 2 or rows.shape[1] != SIZE or not len(rows) or rows.dtype != np.dtype("<f4"):
        raise ValueError("Invalid row layout")
    if not np.isfinite(rows).all():
        raise ValueError("Non-finite example")
    # Game IDs and results are included only for splitting and auditing.
    # The action scorer receives neither. Invalid actions have a -100 label.
    labels = rows[:, 2:16]
    if not ((labels == -100) | ((labels >= -20) & (labels <= 0))).all():
        raise ValueError("Invalid policy labels")
    legal = labels > -100
    if (legal.sum(axis=1) < 2).any() or (labels.max(axis=1) != 0).any():
        raise ValueError("Invalid legal mask or normalization")
    x = torch.from_numpy(rows[:, 16:]).reshape(-1, 14, WIDTH)
    if x[~torch.from_numpy(legal)].count_nonzero().item():
        raise ValueError("Unexpected features for unavailable actions")
    mask = torch.from_numpy(legal)
    target = torch.from_numpy(labels).masked_fill(~mask, -torch.inf).softmax(-1)
    return x, mask, target


def metrics(model, rows):
    x, valid, target = decode(rows)
    logits = model(x).masked_fill(~valid, -1e4)
    loss = -(target * logits.log_softmax(-1)).sum(-1)
    residual = (logits.softmax(-1) - target).square().sum(-1)
    agree = logits.argmax(-1) == target.argmax(-1)
    return loss, residual, agree


@torch.no_grad()
def evaluate(model, data, args, epoch):
    result = np.zeros(3, dtype=np.float64)
    n = 0
    for rows in data.batches(args.batch):
        result += [float(t.double().sum()) for t in metrics(model, rows)]
        n += len(rows)
    loss, squared, agree = (result / n).tolist()
    print(json.dumps(dict(epoch=epoch, training=data.split, validation=n,
                          cross_entropy=loss, squared=squared, agreement=agree)))
    return loss


@torch.no_grad()
def verify(args, data):
    model = Prior()
    model.load_state_dict(load_file(args.out))
    batch = next(data.batches(min(args.batch, 256)))
    x, mask, _ = decode(batch)
    # The same function is applied independently in all legal slots.
    torch.testing.assert_close(model(x.flip(1)), model(x).flip(1))
    rows = x[mask]
    cmd = [args.verify, args.out]
    if args.format == 'gen9ou':
        cmd.append('--ou')
    result = subprocess.run(cmd, input=''.join(json.dumps(r) + '\n' for r in rows.tolist()),
                            capture_output=True, check=True, text=True)
    actual = torch.tensor([float(y) for y in result.stdout.splitlines()])
    wanted = model(rows)
    torch.testing.assert_close(actual, wanted, atol=1e-5, rtol=1e-5)
    print(json.dumps(dict(actions=len(wanted), max_error=(wanted - actual).abs().max().item())))


def check_split(data):
    ids = data.rows[:, 0].copy()
    if (not np.isfinite(ids).all() or (ids != np.floor(ids)).any() or ids[0] < 0
            or ids[-1] >= data.meta["games"] or (ids[1:] < ids[:-1]).any()
            or ids[data.split - 1] >= ids[data.split]):
        raise ValueError("Invalid game boundary in training data")


def run(args):
    if (not 1 <= args.threads <= 64 or min(args.epochs, args.batch) < 1
            or not 0 < args.lr <= 1 or not 0 <= args.seed < 2**63):
        raise ValueError("Invalid worker or training settings")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    data = Data(args.source, SIZE, args.format)
    if data.meta.get('schema') != SCHEMA:
        raise ValueError("Invalid continuation data")
    check_split(data)
    if Path(args.source).resolve() in (Path(args.out).resolve(), Path(args.out + ".part").resolve()):
        raise ValueError("Separate the training data and model files")
    print(json.dumps(dict(data=data.meta, config=vars(args))))
    model = Prior()
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.0005)
    evaluate(model, data, args, 0)
    lowest = math.inf
    for epoch in range(args.epochs):
        opt.param_groups[0]['lr'] = args.lr * (0.1 + 0.9 * math.cos(epoch * math.pi / (2 * args.epochs)))
        for rows in data.batches(args.batch, rng):
            loss = metrics(model, rows)[0].mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1., error_if_nonfinite=True)
            opt.step()
        score = evaluate(model, data, args, epoch + 1)
        if score < lowest:
            lowest = score
            meta = dict(format=args.format, architecture=SCHEMA, revision=REVISION,
                        games=str(data.meta["games"]), seed=str(args.seed), epoch=str(epoch + 1),
                        samples=str(data.split), data_seed=str(data.meta["seed"]))
            path = Path(args.out + '.part')
            save_file(model.state_dict(), path, metadata=meta)
            path.replace(args.out)
    if args.verify:
        verify(args, data)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('source')
    p.add_argument('--out', required=True)
    p.add_argument('--verify')
    p.add_argument('--format', choices=('gen9ou', 'gen9randombattle'), default='gen9ou')
    p.add_argument('--epochs', type=int, default=16)
    p.add_argument('--seed', type=int, default=57712)
    p.add_argument('--threads', type=int, default=1)
    p.add_argument('--lr', type=float, default=.004)
    p.add_argument('--batch', type=int, default=2048)
    run(p.parse_args())
