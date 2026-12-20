"""Estimate the marginal outcome of spending Tera on a fixed move in local OU games."""
import argparse
import copy
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parents[1]
REVISION = json.loads((ROOT / "package.json").read_text())["showdown"]["revision"]
DIM = 512
HIDDEN = 32


def read_pairs(path):
    with path.open("rb") as stream:
        header = json.loads(stream.readline())
        offset = stream.tell()
    shape = (header.get("revision"), header.get("format"), header.get("schema"),
             header.get("columns"), header.get("dtype"))
    if shape != (REVISION, "gen9ou", "paired-tera-v1", DIM + 6, "<f4"):
        raise ValueError("Expected an OU paired Tera file matching the current simulator")
    size = path.stat().st_size - offset
    if (type(header.get("positions")) is not int or not 1 <= header["positions"] <= 10_000_000
            or type(header.get("seed")) is not int or not 0 <= header["seed"] < 2**64
            or size % (4 * (DIM + 6)) or not 100 <= size // (4 * (DIM + 6)) <= header["positions"]):
        raise ValueError("Invalid collection size or metadata")
    data = np.memmap(path, mode="r", offset=offset, dtype="<f4").reshape(-1, DIM + 6)
    if (not np.isfinite(data).all() or np.any((data[:, 1] < 1) | (data[:, 1] >= 200)) or
            np.any(data[:, :4] != np.floor(data[:, :4])) or
            np.any(data[1:, 0] <= data[:-1, 0]) or
            data[0, 0] < 0 or data[-1, 0] >= header["positions"] or
            not np.isin(data[:, 2], (0, 1)).all() or not np.isin(data[:, 3], (0, 2, 4, 6)).all() or
            not np.isin(data[:, 4:6], (0., .5, 1.)).all()):
        raise ValueError("Invalid matched outcomes or game IDs")
    x = data[:, 6:]
    if (np.any(x[:, 128:136]) or np.any(x[:, [256+94, 256+95, 384+94, 384+95]]) or
            np.any(x[:, 258] != 0) or np.any(x[:, 386] != 1)):
        raise ValueError("Malformed observation or unexpected training labels")
    # Group both outcomes into a single difference. P2 outcomes have
    # already been converted to that player's perspective in the collector.
    return header, torch.from_numpy(x.copy()), torch.from_numpy(data[:,5]-data[:,4])


def split(n, seed):
    order = np.random.default_rng(seed).permutation(n)
    a, b = n*8//10, n*9//10
    return tuple(torch.from_numpy(group) for group in (order[:a], order[a:b], order[b:]))


def net():
    return nn.Sequential(nn.Linear(DIM,HIDDEN), nn.SiLU(), nn.Linear(HIDDEN,1), nn.Tanh())


@torch.no_grad()
def evaluate(model, x, target, index, mean):
    pred = model(x[index])[:,0]
    actual = target[index]
    changed = actual != 0
    picked = pred >= .04
    # In this synthetic comparison both outcomes are observed. Every
    # estimate has the actual paired improvement over retaining Tera now.
    effect = torch.where(picked,actual,0.)
    return dict(n=len(index), mse=float((pred-actual).square().mean()),
                constant_mse=float((mean-actual).square().mean()),
                different=int(changed.sum()), spend=int(picked.sum()),
                actual_mean=float(actual.mean()), predicted_mean=float(pred.mean()),
                held_to_spent_gain=float(effect.mean()),
                standard_error=float(effect.std()/len(effect)**.5),
                accuracy=float(((pred[changed]>0)==(actual[changed]>0)).float().mean())
                if changed.any() else None)


def train(args):
    if args.epochs < 1 or args.threads < 1:
        raise ValueError("Expect positive training parameters")
    torch.manual_seed(args.seed)
    torch.set_num_threads(args.threads)
    torch.use_deterministic_algorithms(True)
    header,x,y = read_pairs(args.data)
    if args.expected_pairs is not None and len(x) != args.expected_pairs:
        raise ValueError("Pair count differs from the final collector report")
    train_ids, valid_ids, test_ids = split(len(x), args.seed)
    mean = y[train_ids].mean()
    model = net()
    best = None
    optimizer = torch.optim.AdamW(model.parameters(),lr=.0015,weight_decay=.02)
    for epoch in range(1,args.epochs+1):
        model.train()
        for batch in train_ids[torch.randperm(len(train_ids))].split(512):
            optimizer.zero_grad(set_to_none=True)
            pred = model(x[batch])[:,0]
            loss = F.mse_loss(pred, y[batch])
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),1.,error_if_nonfinite=True)
            optimizer.step()
        valid = evaluate(model.eval(), x, y, valid_ids, mean)
        print(json.dumps(dict(epoch=epoch, validation=valid)),flush=True)
        if best is None or valid["mse"] < best[0]:
            best = valid["mse"],epoch,copy.deepcopy(model.state_dict())
    _,epoch,weights = best
    model.load_state_dict(weights)
    test = evaluate(model, x, y, test_ids, mean)
    validation = evaluate(model, x, y, valid_ids, mean)
    with args.data.open("rb") as stream:
        digest = hashlib.file_digest(stream,"sha256").hexdigest()
    report = dict(architecture="ou-tera-v1",revision=REVISION,format="gen9ou",epoch=epoch,
                  pairs=len(x),train_pairs=len(train_ids),data_sha256=digest,seed=args.seed,
                  data_seed=header["seed"],validation=validation,test=test)
    print(json.dumps(report,allow_nan=False))
    # Parity inputs are disjoint from the test partition.
    sample = x[train_ids[:8]]
    with torch.no_grad():
        checks = dict(input=sample.tolist(),output=model(sample)[:,0].tolist())
    result = dict(**report,checks=checks,hidden=weights["0.weight"].flatten().tolist(),
                  bias=weights["0.bias"].tolist(),out=weights["2.weight"].flatten().tolist(),
                  intercept=weights["2.bias"].item())
    with args.out.open("x") as stream:
        json.dump(result,stream,allow_nan=False,separators=(",",":"))
        stream.write("\n")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("data",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--expected-pairs",type=int, help="Paired count in the final collector report")
    p.add_argument("--epochs",type=int,default=28)
    p.add_argument("--threads",type=int,default=1)
    p.add_argument("--seed",type=int,default=94100419)
    train(p.parse_args())
