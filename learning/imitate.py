"""Distill locally generated search choices into the shared-action policy.

Hold out whole battles, use only the actor's own observation and orient the
final outcome to the actor. Search probability is already actor-relative.
"""

import argparse
import copy
import json
import math
from pathlib import Path
import time

import numpy as np
from safetensors import safe_open
from safetensors.torch import load_file, save_file
import torch
from torch.nn import functional as F

from network import Policy, WIDTH
from train_value import Data, REVISION


def unpack(rows, device):
    if not np.isfinite(rows).all():
        raise ValueError("Non-finite example")
    valid = rows[:, 4:18]
    if not ((valid == 0) | (valid == 1)).all():
        raise ValueError("Invalid legal mask")
    k = rows[:, 2].astype(np.int64)
    if not ((k >= 0) & (k < 14) & (k == rows[:, 2])).all() or not valid[np.arange(len(k)), k].all():
        raise ValueError("Unavailable search action")
    if not ((abs(rows[:, -1]) == 1) & (abs(rows[:, 1]) <= 1)
            & (rows[:, 3] >= 0) & (rows[:, 3] <= 1)).all():
        raise ValueError("Invalid score or seat")
    x = torch.from_numpy(rows).to(device)
    return (x[:, 18:-1], x[:, 4:18].bool(), x[:, 2].long(),
            x[:, 1] * x[:, -1], x[:, 3] * 2 - 1)


@torch.no_grad()
def evaluate(model, data, args):
    total = correct = nll = brier = search = 0
    for rows in data.batches(args.batch):
        obs, mask, action, score, prob = unpack(rows, args.device)
        logits, value, _ = model(obs, mask)
        total += len(rows)
        nll += F.cross_entropy(logits, action, reduction="sum").item()
        correct += (logits.argmax(1) == action).sum().item()
        brier += ((value - score) * 0.5).square().sum().item()
        search += ((prob - score) * 0.5).square().sum().item()
    return dict(validation=total, agreement=correct/total, nll=nll/total, brier=brier/total,
                search_brier=search/total)


def demonstrations(file, fmt="gen9randombattle"):
    data = Data(file, WIDTH + 19, fmt)
    if data.meta.get("kind") == "recorded-search":
        games = data.meta["games"]
        if games % 40 or games != 2 * data.meta["pairsPerSource"] * len(data.meta["sources"]):
            raise ValueError("Expected complete seat-swapped pairs")
        ids = data.rows[:, 0]
        if not ((ids >= 0) & (ids < games) & (ids == np.floor(ids))).all() or (np.diff(ids) < 0).any():
            raise ValueError("Expected ordered game identifiers")
        if ids[data.split - 1] // 2 == ids[data.split] // 2:
            raise ValueError("Split divides a pair")
    elif not data.meta.get("nodes"):
        raise ValueError("Provide a demonstration log from a search player")
    return data


def run(args):
    rng = np.random.default_rng(args.seed)
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    data = demonstrations(args.data, args.format)
    model = Policy(args.width, args.prior).to(args.device)
    reference = None
    if args.init:
        with safe_open(args.init, framework="pt") as weights:
            meta = weights.metadata()
        if (meta["architecture"] != "shared-v2" or meta["revision"] != REVISION
                or meta["format"] != data.meta["format"] or int(meta["width"]) != args.width
                or float(meta["prior"]) != args.prior):
            raise ValueError("Incompatible initial model")
        model.load_state_dict(load_file(args.init))
        # Keep the opponent predictor calibrated to the frozen PPO checkpoint.
        # A one-sided demonstration does not disclose the other player's choice.
        reference = copy.deepcopy(model).eval().requires_grad_(False)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=.0005)
    print(json.dumps(dict(epoch=0, **evaluate(model, data, args))), flush=True)
    start = time.perf_counter()
    best = float("inf")
    for epoch in range(args.epochs):
        optimizer.param_groups[0]["lr"] = args.lr * (.1 + .9 * math.cos(epoch / args.epochs * math.pi / 2))
        for rows in data.batches(args.batch, rng):
            obs, mask, action, score, prob = unpack(rows, args.device)
            logits, value, opponent = model(obs, mask)
            target = .75 * score + .25 * prob
            loss = F.cross_entropy(logits, action) + .5 * F.mse_loss(value, target)
            if reference:
                with torch.no_grad():
                    _, _, original = reference(obs, mask)
                loss = loss + .3 * F.kl_div(F.log_softmax(opponent, -1),
                                             F.softmax(original, -1), reduction="batchmean")
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.)
            optimizer.step()
        stats = evaluate(model, data, args)
        print(json.dumps(dict(epoch=epoch+1, seconds=time.perf_counter()-start, **stats)), flush=True)
        if not math.isfinite(stats["nll"]):
            raise ValueError("Non-finite validation loss")
        if stats["nll"] < best:
            best = stats["nll"]
            path = Path(args.out).with_suffix(".tmp")
            save_file({k: v.contiguous().cpu() for k, v in model.state_dict().items()}, path, metadata={
                "revision": REVISION, "architecture": "shared-v2", "format": data.meta["format"],
                "width": str(args.width), "prior": str(args.prior), "seed": str(args.seed),
                "epoch": str(epoch+1), "samples": str(data.split), "search_seed": str(data.meta["seed"]),
                "search_nodes": str(data.meta.get("nodes", "recorded")), "source": Path(args.init).name if args.init else "scratch"
            })
            path.replace(args.out)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("data")
    p.add_argument("--format", choices=("gen9ou","gen9randombattle"), default="gen9randombattle")
    p.add_argument("--out", required=True)
    p.add_argument("--init")
    p.add_argument("--device", default="cpu")
    p.add_argument("--lr", type=float, default=.00045)
    p.add_argument("--prior", type=float, default=3.5)
    for name, default in dict(seed=57832, width=128, batch=2048, threads=2, epochs=12).items():
        p.add_argument("--" + name, type=int, default=default)
    run(p.parse_args())
