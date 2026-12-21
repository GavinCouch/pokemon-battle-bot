"""Train a public-history Gen 9 OU action prior with disjoint time splits."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from ladder_logs import file_sha

WIDTH = 160
HIDDEN = 64
OUTPUT = 29
DTYPE = np.dtype([("game", "<u4"), ("fold", "u1"), ("kind", "u1"), ("family", "u1"),
                  ("pad", "u1"), ("x", "<f4", WIDTH)])
SEED = 58146811
BATCH = 4096


def save(path, data):
    path.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n")


def checked(data):
    if len(data) < 6 or len(data) % 2:
        raise ValueError("Expected both perspectives at each turn")
    if not (np.all(data["game"][::2] == data["game"][1::2]) and
            np.all(data["game"][1:] >= data["game"][:-1]) and
            np.all((data["game"][1:] != data["game"][:-1]) | (data["fold"][1:] == data["fold"][:-1]))):
        raise ValueError("Game split or record order mismatch")
    if set(np.unique(data["fold"])) != {0, 1, 2} or not np.all(data["kind"] < 3):
        raise ValueError("Invalid action group")
    family = data["family"]
    if not np.all((family == 255) | ((family >= 2) & (family < 28) & (data["kind"] != 2))):
        raise ValueError("Invalid observed move")
    if not np.all(data["pad"] == 0):
        raise ValueError("Bad record alignment")


def batch(data, ids):
    subset = data[ids]
    x = torch.from_numpy(subset["x"].copy())
    y = torch.from_numpy(subset["kind"].astype("int64"))
    z = torch.from_numpy(subset["family"].astype("int64")) - 2
    z[z == 253] = -100
    return x, y, z


def per_row(logits, y, z):
    main = F.cross_entropy(logits[:, :3], y, reduction="none")
    moves = F.cross_entropy(logits[:, 3:], z, reduction="none", ignore_index=-100)
    return main + 0.45 * moves


def batches(ids):
    for i in range(0, len(ids), BATCH):
        yield ids[i:i + BATCH]


@torch.no_grad()
def score(net, data, ids, reference=None):
    raw = []
    losses = []
    for chunk in batches(ids):
        x, y, z = batch(data, chunk)
        out = net(x)
        losses.append(per_row(out, y, z))
        raw.append(out)
    row = torch.cat(losses)
    if reference is None:
        return row.mean().item()
    logit = torch.cat(raw)
    _, y, z = batch(data, ids)
    valid = z >= 0
    values = {}
    for title, p in [("marginal", reference.expand(len(y), -1)), ("trained", logit)]:
        kind = p[:, :3]
        prob = kind.softmax(-1)
        move = p[valid, 3:]
        ref = F.one_hot(y, num_classes=3)
        values[title] = dict(
            loss=per_row(p, y, z).mean().item(), kindNll=F.cross_entropy(kind, y).item(),
            brier=(prob - ref).square().sum(-1).mean().item(),
            kindTop1=(kind.argmax(1) == y).float().mean().item(),
            familyTop1=(move.argmax(1) == z[valid]).float().mean().item(),
            familyNll=F.cross_entropy(move, z[valid]).item(),
            mean=prob.mean(0).tolist(),
        )
    # Bootstrap full games. Perspective pairs and sequential turns are dependent.
    before = per_row(reference.expand(len(y), -1), y, z)
    game, idx = np.unique(data["game"][ids], return_inverse=True)
    n = np.bincount(idx)
    delta = np.bincount(idx, weights=(row - before).numpy())
    rng = np.random.default_rng(SEED)
    changes = []
    for _ in range(100):
        draws = rng.integers(0, len(n), (100, len(n)))
        changes.extend(delta[draws].sum(1) / n[draws].sum(1))
    return dict(games=len(game), decisions=len(y), labelledMoves=int(valid.sum()),
                actions=torch.bincount(y, minlength=3).tolist(), **values,
                lossDelta=float(delta.sum() / n.sum()),
                lossDelta95=np.quantile(changes, [.025, .975]).tolist())


def prior(data, ids):
    rows = data["kind"][ids]
    types = data["family"][ids]
    counts = [np.bincount(rows, minlength=3), np.bincount(types[types != 255] - 2, minlength=26)]
    return torch.tensor(np.log(np.concatenate(counts).astype("float64") + 1), dtype=torch.float32)


def readout(net):
    return dict(schema="ou-public-prior-v1", width=WIDTH, hidden=HIDDEN, outputs=OUTPUT,
                a=net[0].weight.detach().flatten().tolist(), b=net[0].bias.detach().tolist(),
                c=net[3].weight.detach().flatten().tolist(), d=net[3].bias.detach().tolist())


def main(args):
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.manual_seed(SEED)
    torch.use_deterministic_algorithms(True)
    net = nn.Sequential(nn.Linear(WIDTH, HIDDEN), nn.ReLU(), nn.Dropout(.12), nn.Linear(HIDDEN, OUTPUT))
    optimizer = torch.optim.AdamW(net.parameters(), lr=.003, weight_decay=.012)
    source = args.dataset / "decisions.bin"
    data = np.memmap(source, mode="r", dtype=DTYPE)
    checked(data)
    parts = [np.flatnonzero(data["fold"] == f) for f in range(3)]
    train, dev, test = parts
    config = dict(seed=SEED, batch=BATCH, data=file_sha(source), driver=file_sha(__file__),
                  sources=file_sha(args.dataset / "sources.json"), sizes=list(map(len, parts)),
                  numpy=np.__version__, torch=str(torch.__version__))
    identity = hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()
    start, best, best_val, best_net, history = 0, 0, float("inf"), None, []
    if args.resume:
        ck = torch.load(args.resume, map_location="cpu", weights_only=True)
        if ck["key"] != identity:
            raise ValueError("Unexpected training inputs")
        net.load_state_dict(ck["network"])
        optimizer.load_state_dict(ck["optimizer"])
        torch.set_rng_state(ck["rng"])
        start, best, best_val, best_net, history = (ck[k] for k in ("epoch","best","loss","chosen","history"))
    if not start < args.epochs <= 64:
        raise ValueError("Expected 1-64 epochs and a stop later than the checkpoint")
    args.out.mkdir()
    save(args.out / "manifest.json", dict(key=identity, config=config))
    for epoch in range(start + 1, args.epochs + 1):
        net.train()
        rng = np.random.default_rng([SEED, epoch])
        # Shuffle blocks and their rows to avoid random paging of a large mapping.
        chunks = list(batches(train))
        total = 0.
        for i in rng.permutation(len(chunks)):
            x, y, z = batch(data, rng.permutation(chunks[i]))
            optimizer.zero_grad(set_to_none=True)
            loss = per_row(net(x), y, z).mean()
            if not torch.isfinite(loss):
                raise ValueError("Non-finite loss")
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 2.)
            optimizer.step()
            total += loss.item() * len(y)
        net.eval()
        validation = score(net, data, dev)
        history.append(dict(epoch=epoch, train=total / len(train), dev=validation))
        if validation < best_val:
            best, best_val = epoch, validation
            best_net = {key: val.clone() for key, val in net.state_dict().items()}
        ck = dict(epoch=epoch, network=net.state_dict(), optimizer=optimizer.state_dict(),
                  key=identity, rng=torch.get_rng_state(), best=best, loss=best_val,
                  chosen=best_net, history=history)
        path = args.out / "state.tmp"
        torch.save(ck, path)
        path.replace(args.out / "latest.pt")
        print(json.dumps(history[-1]), flush=True)
    net.load_state_dict(best_net)
    model = args.out / "public.json"
    save(model, readout(net))
    # Evaluate the selected model once, against a marginal estimated on training only.
    baseline = prior(data, train)
    report = dict(key=identity, selected=best, parameters=sum(p.numel() for p in net.parameters()),
                  sha256=file_sha(model), history=history, test=score(net, data, test, baseline))
    save(args.out / "report.json", report)
    print(json.dumps(report["test"]))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("dataset", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--epochs", type=int, default=12)
    p.add_argument("--resume", type=Path)
    main(p.parse_args())
