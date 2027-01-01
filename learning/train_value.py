"""Fit a symmetric evaluator on synthetic games, holding out entire battles."""

import argparse
import json
import math
from pathlib import Path
import time

import numpy as np
from safetensors.torch import save_file
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parents[1]
REVISION = json.loads((ROOT / "package.json").read_text())["showdown"]["revision"]


class Value(nn.Module):
    def __init__(self, width=128, hidden=64, compare_hidden=32):
        super().__init__()
        self.shared = nn.Linear(width, hidden)
        self.compare = nn.Linear(hidden * 2, compare_hidden)
        self.output = nn.Linear(compare_hidden, 1)

    def forward(self, x):
        h = F.relu(self.shared(x))
        pair = torch.cat((h, h.flip(1)), -1)
        y = self.output(F.relu(self.compare(pair))).squeeze(-1)
        # Negates exactly when teams swap. A linear material estimate
        # keeps the starting predictions useful before the first update.
        return 2. * (x[:, 0, 0] - x[:, 1, 0]) + y[:, 0] - y[:, 1]


def quality_header(meta):
    """Check accounting before training. Historical logs remain readable for audits."""
    fields = ("games", "completed", "cuts", "attempted", "discarded", "states", "examples")
    if (meta.get("quality_version") != 1 or meta.get("sealed") is not True
            or any(type(meta.get(k)) is not int or meta[k] < 0 for k in fields)
            or meta["completed"] + meta["cuts"] != meta["attempted"]
            or meta["games"] + meta["discarded"] != meta["completed"]
            or meta["games"] < 2):
        raise ValueError("Expected a sealed corpus of completed games with valid accounting")


def validate_corpus(meta, rows):
    """Scan bounded chunks, including the holdout and labels spanning chunk boundaries."""
    demos = meta["columns"] > 387
    if len(rows) != meta["examples" if demos else "states"]:
        raise ValueError("Row count differs from sealed corpus")
    if not demos and (meta.get("schema"), meta["columns"]) not in {
            ("matchups-v2", 386)}:
        raise ValueError("Wrong matchup encoding")
    if rows[0, 0] != 0 or rows[-1, 0] != meta["games"] - 1:
        raise ValueError("Missing game IDs")
    for start in range(0, len(rows), 4096):
        x = rows[max(0, start - 1):start + 4096]
        if not np.isfinite(x).all():
            raise ValueError("Nonfinite training data")
        step = np.diff(x[:, 0])
        if (not np.isin(step, [0, 1]).all() or not np.isin(x[:, 1], [-1, 0, 1]).all()
                or np.any((step == 0) & (np.diff(x[:, 1]) != 0))):
            raise ValueError("Invalid game IDs or inconsistent outcome")
        if demos and meta.get("schema") != "demos-v1":
            raise ValueError("Wrong demonstration encoding")
        if demos:
            valid = x[:, 4:18]
            action = x[:, 2]
            if (not np.isin(valid, [0, 1]).all() or not np.isin(action, np.arange(14)).all()
                    or not valid[np.arange(len(x)), action.astype(int)].all()
                    or not np.isin(x[:, -1], [-1, 1]).all()
                    or np.any((x[:, 3] < 0) | (x[:, 3] > 1))):
                raise ValueError("Invalid teacher action, mask, seat or probability")


class Data:
    """Read near-contiguous blocks without loading a large corpus into RAM."""
    def __init__(self, filename, columns, fmt='gen9randombattle'):
        with Path(filename).open("rb") as stream:
            header = stream.readline()
        meta = json.loads(header)
        self.meta = meta
        checked = "quality_version" in meta or fmt != "gen9randombattle"
        if checked:
            quality_header(meta)
        if (meta["revision"] != REVISION or meta["format"] != fmt
                or meta["columns"] != columns or meta["dtype"] != "<f4"):
            raise ValueError("Wrong ruleset or incompatible dataset")
        self.rows = np.memmap(filename, dtype="<f4", mode="r", offset=len(header)).reshape(-1, columns)
        if checked:
            validate_corpus(meta, self.rows)
        if self.rows[-1, 0] < meta["games"] - 2:
            raise ValueError("Truncated data")
        self.split = int(np.searchsorted(self.rows[:, 0], math.floor(meta["games"] * .95)))
        if not 0 < self.split < len(self.rows):
            raise ValueError("Not enough games for a holdout")

    def batches(self, size, rng=None):
        if rng is None:
            for i in range(self.split, len(self.rows), size):
                yield self.rows[i:i + size].copy()
        else:
            block = size * 8
            for start in rng.permutation(np.arange(0, self.split, block)):
                x = self.rows[start:min(self.split, start + block)].copy()
                order = rng.permutation(len(x))
                for i in range(0, len(x), size):
                    yield x[order[i:i + size]]


def prepare(rows, device, width):
    x = torch.from_numpy(rows).to(device)
    return x[:, 2:].reshape(len(x), 2, -1)[:, :, :width], (x[:, 1] + 1.) / 2.


@torch.no_grad()
def evaluate(model, data, args):
    total = right = loss = brier = baseline = 0
    for rows in data.batches(args.batch):
        x, y = prepare(rows, args.device, args.width)
        value = model(x)
        torch.testing.assert_close(model(x.flip(1)), -value, rtol=1e-5, atol=2e-6)
        p = torch.sigmoid(2 * value)
        # Hand-coded material as a fixed reference on the same holdout.
        simple = torch.sigmoid(4 * (x[:, 0, 0] - x[:, 1, 0]))
        baseline += (simple - y).square().sum().item()
        total += len(y)
        loss += F.binary_cross_entropy_with_logits(2 * value, y, reduction="sum").item()
        brier += (p - y).square().sum().item()
        right += ((p > .5) == (y > .5)).sum().item()
    return dict(validation=total, log_loss=loss / total, brier=brier / total,
                material_brier=baseline / total, accuracy=right / total)


def main(args):
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    device = args.device
    model = Value(args.width, args.hidden, args.compare_hidden).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.0003)
    data = [Data(path, args.columns, args.format) for path in args.data]
    if args.columns < 2 * args.width + 2:
        raise ValueError("Matchup network needs the extended training log")
    if args.columns == 386 and any(d.meta.get("schema") != "matchups-v2" for d in data):
        raise ValueError("Wrong matchup encoding")
    seeds = [d.meta["seed"] for d in data]
    if len(set(seeds)) != len(seeds):
        raise ValueError("Repeated self-play seed")
    start = time.perf_counter()
    best = float("inf")
    for epoch in range(args.epochs):
        optimizer.param_groups[0]["lr"] = args.lr * (.12 + .88 * math.cos(epoch / args.epochs * math.pi / 2))
        for log in data:
            for rows in log.batches(args.batch, rng):
                x, y = prepare(rows, device, args.width)
                prediction = model(x)
                loss = F.binary_cross_entropy_with_logits(2 * prediction, y)
                optimizer.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.)
                optimizer.step()
        # When multiple corpora are provided, select on the final one,
        # typically games between search players.
        report = evaluate(model, data[-1], args)
        print(json.dumps(dict(epoch=epoch+1, seconds=time.perf_counter()-start, **report)), flush=True)
        if not math.isfinite(report["log_loss"]):
            raise ValueError("Nonfinite validation score")
        if report["log_loss"] < best:
            best = report["log_loss"]
            temp = Path(args.out).with_suffix(".tmp")
            arch = ("value-v3" if (args.width, args.hidden, args.compare_hidden) == (192, 192, 96)
                    else "value-v2" if args.width == 192 else "value-v1")
            save_file({k: t.cpu() for k, t in model.state_dict().items()}, temp, metadata={
                "architecture": arch, "revision": REVISION, "format": args.format,
                "seed": str(args.seed), "epoch": str(epoch+1), "training_seeds": json.dumps(seeds),
                "samples": str(sum(d.split for d in data)),
            })
            temp.replace(args.out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("data", nargs="+")
    parser.add_argument("--format", choices=("gen9ou", "gen9championsou", "gen9randombattle"), default="gen9randombattle")
    parser.add_argument("--out", required=True)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--seed", type=int, default=17424)
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch", type=int, default=4096)
    parser.add_argument("--lr", type=float, default=.003)
    parser.add_argument("--columns", type=int, choices=(258, 386), default=386)
    parser.add_argument("--width", type=int, choices=(128, 192), default=192)
    parser.add_argument("--hidden", type=int, choices=(64, 192), default=64)
    parser.add_argument("--compare-hidden", type=int, choices=(32, 96), default=32)
    main(parser.parse_args())
