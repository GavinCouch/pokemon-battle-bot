"""A high Elo decision forecast, with equal-count and equal-update controls.

All candidates consume only scrubbed training prefixes. Neither seat is
selected by outcome. Narrower cohorts must earn their way in by improving
held-out forecasts and subsequent independent playing tests.
"""

import argparse
import json
import hashlib
import time
from pathlib import Path

import torch
import numpy as np
from safetensors.torch import save_file, load_file

from expert_model import Expert, PIN, MECHANICS, dataset, losses, evaluate, forecast
from expert_replays import digest
from expert_corpus import COLUMNS, verify


def require(condition, why):
    if not condition:
        raise ValueError(why)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def interval(left, right):
    # One observation per game. Average over initializations before sampling.
    delta = left - right
    rng = np.random.default_rng(2722027)
    batches = [delta[rng.integers(0, len(delta), (100, len(delta)))].mean(1) for _ in range(100)]
    return dict(
        change=float(delta.mean()),
        paired95=np.quantile(np.concatenate(batches), [0.025, 0.975]).tolist(),
    )


def average_by_game(values, groups):
    return np.bincount(groups, weights=values) / np.bincount(groups)


def development(rows):
    """Remove the final evaluation and renumber games in their retained order."""
    keep = (rows[:, 1] == 0) | (rows[:, 1] == 1)
    require(np.isin(rows[:, 1], (0, 1, 2)).all(), "Unknown partition")
    small = rows[keep].copy()
    require(len(small) and set(small[:, 1]) == {0, 1}, "Missing development data")
    require(np.all(np.diff(small[:, 0]) >= 0), "Invalid chronology")
    _, small[:, 0] = np.unique(small[:, 0], return_inverse=True)
    return small


def prepare(full, output, manifest):
    verify(full)
    raw = np.memmap(full, dtype="<f4", mode="r").reshape(-1, COLUMNS)
    data = development(raw)
    require(sha(data.tobytes()) == manifest["developmentRows"], "Different corrected replay cohort")
    with output.open("xb") as stream:
        data.tofile(stream)


def examples(path, vocab):
    # This particular comparison has fixed inputs, including label version.
    # Never silently train on a replacement data source.
    require(
        digest(path) == INPUTS["developmentRows"] and digest(vocab) == INPUTS["vocabulary"],
        "Different development rows or mechanics vocabulary",
    )
    meta, x = dataset(path, 0)
    v, vx = dataset(path, 1)
    require((len(x), len(vx)) == (78769, 8448), "Unexpected number of decisions")
    return meta, x, v, vx


INPUTS = dict(
    developmentRows="1cef789c99682ee9dafdc9840e90af10a6d30e409885040b103bd9be239251e3",
    vocabulary="68f51e7ce2e6c410898a5349848256997a3de5ebb2311dbc1d4e5e03ea0e6cf7",
)


SEEDS = (279005, 279006, 279007)
STEPS, BATCH = 1600, 768
ARMS = ("broad", "complete", "actor", "both", "random", "emphasis", "ladder")
CHECKS = (100, 200, 400, 800, 1200, 1600)


def write(name, content):
    if name.exists():
        require(json.loads(name.read_text()) == content, "Changed study " + name.name)
        return
    with name.open("x") as f:
        f.write(json.dumps(content, allow_nan=False, indent=2) + "\n")


def roster(meta):
    """Cross-check both observed seats and consistency within each game."""
    ids, index = torch.unique(meta[:, 0], sorted=True, return_inverse=True)
    i = 2 * index + meta[:, 5]
    require(
        bool(
            (meta[:, 2] >= 0).all()
            and (meta[:, 2] <= 2).all()
            and ((meta[:, 5] == 0) | (meta[:, 5] == 1)).all()
        ),
        "Tier or side missing",
    )
    tiers = torch.full((2 * len(ids),), -1, dtype=torch.long)
    tiers.scatter_reduce_(0, i, meta[:, 2], reduce="amax")
    require(bool((tiers[i] == meta[:, 2]).all()), "Pregame tier changed in replay")
    done = torch.zeros(len(ids), dtype=torch.long)
    done.scatter_reduce_(0, index, meta[:, 3], reduce="amax")
    require(bool((done[index] == meta[:, 3]).all()), "Inconsistent game completion")
    tiers = tiers.reshape(-1, 2)
    require(bool((tiers >= 0).any(1).all()), "Missing replay")
    return ids, index, tiers


def cohort(meta, arm, seed):
    require(arm in ARMS and bool((meta[:, 1] == 0).all()), "Not eligible for training")
    ids, ix, tiers = roster(meta)
    selected = torch.ones(len(meta), dtype=torch.bool)
    strict = (tiers >= 1).all(1)
    if arm == "actor":
        selected = meta[:, 2] >= 1
    if arm == "both":
        selected = strict[ix]
    if arm == "complete":
        selected = meta[:, 3] == 1
    if arm == "random":
        # Same game count as both-1900. No conditioning on count, tournament
        # outcome, timing, matchup, or the validation and test partitions.
        gen = torch.Generator().manual_seed(seed + 130)
        chosen = torch.randperm(len(ids), generator=gen)[: int(strict.sum())]
        selected = torch.isin(ix, chosen)
    require(bool(selected.any()), "No observations")
    return selected, strict[ix], (tiers >= 2).all(1)[ix]


def schedule(meta, arm, seed, steps=STEPS, batch=BATCH):
    selected, strict, elite = cohort(meta, arm, seed)
    base = torch.where(selected)[0]
    gen = torch.Generator().manual_seed(seed + 41)
    size = steps * batch

    def shuffled(population, n):
        require(len(population) > 0, "Empty training stratum")
        return torch.cat(
            [
                population[torch.randperm(len(population), generator=gen)]
                for _ in range((n - 1) // len(population) + 1)
            ]
        )[:n]

    if arm == "ladder":
        prefix = size * 3 // 4
        stream = torch.cat(
            [shuffled(base, prefix), shuffled(torch.where(strict)[0], size - prefix)]
        )
    else:
        stream = shuffled(base, size)
    visits = torch.bincount(meta[base, 0], minlength=int(meta[:, 0].max()) + 1)[
        meta[:, 0]
    ].clamp_min(1)
    weight = (48 / visits.float()).sqrt().clamp(0.5, 2.0) * (1.0 + 0.15 * meta[:, 2])
    if arm == "emphasis":
        weight *= 1.0 + 0.65 * strict.float() + 0.65 * elite.float() + 0.25 * meta[:, 3].float()
    # Scale within the actual batch to avoid changing the effective learning rate.
    require(bool(selected[stream].all()), "Sampler escaped selected games")
    return base, stream.reshape(steps, batch), weight


def learn(args, meta, x, v, vx, out, arm, seed, *, batches=None, initialize=None):
    torch.manual_seed(seed)
    start = time.monotonic()
    subset, idx, weights = schedule(meta, arm, seed) if batches is None else batches
    model = Expert(tactical=True, mechanics=True)
    model.vocabulary(args.vocab)
    # Rebuild the backoff on only the permitted cohort for this condition.
    model.initialize(meta[subset], x[subset])
    if initialize is not None:
        initialize(model, meta[subset], x[subset])
    model.to(args.device)
    opt = torch.optim.AdamW(model.parameters(), lr=0.003, weight_decay=0.03)
    anneal = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=STEPS, eta_min=0.0003)
    history = []
    # Fixed rows for measuring fit versus drift within the same source.
    probe = subset[
        torch.randperm(len(subset), generator=torch.Generator().manual_seed(seed + 2))[:4096]
    ]
    tx, ty, tw, index = [t.to(args.device) for t in (x, meta, weights, idx)]
    for step in range(1, STEPS + 1):
        model.train()
        use = index[step - 1]
        a, b, c, d = losses(model(tx[use]), ty[use])
        w = tw[use]
        loss = ((a + 0.6 * b + c + 0.25 * d) * w).sum() / w.sum()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
        opt.step()
        anneal.step()
        if step in CHECKS:
            valid = evaluate(forecast(model, vx), v)
            train = evaluate(forecast(model, x[probe]), meta[probe])
            history.append(dict(step=step, validation=valid, probe=train))
    model.cpu().eval()
    require(all(torch.isfinite(t).all() for t in model.state_dict().values()), "Unstable forecast")
    item = out / "expert.safetensors"
    require(not item.exists(), "Retain incomplete fit separately")
    save_file(
        model.state_dict(),
        item,
        metadata=dict(format="gen9ou", revision=PIN, architecture=MECHANICS),
    )
    record = dict(
        arm=arm,
        seed=seed,
        history=history,
        rows=len(subset),
        games=len(torch.unique(meta[subset, 0])),
        schedule=sha(idx.numpy().tobytes()),
        weights=digest(item),
        seconds=round(time.monotonic() - start, 2),
    )
    write(out / "sealed.json", record)
    print(
        arm,
        seed,
        record["games"],
        record["rows"],
        round(history[-1]["validation"]["joint"], 5),
        round(history[-1]["probe"]["joint"], 5),
        record["seconds"],
        flush=True,
    )


@torch.inference_mode()
def score(args, arm, seed, v, vx):
    folder = args.out / (arm + "-" + str(seed))
    item = folder / "expert.safetensors"
    record = json.loads((folder / "sealed.json").read_text())
    require(
        record["weights"] == digest(item) and record["arm"] == arm and record["seed"] == seed,
        "Changed forecast",
    )
    model = Expert(tactical=True, mechanics=True)
    model.vocabulary(args.vocab)
    model.load_state_dict(load_file(item))
    logits = forecast(model, vx)
    k, m, d, _ = logits
    truth = v[:, 6]
    mv = v[:, 7]
    dest = (v[:, 8] - 1).clamp_min(0)
    pred = losses(logits, v)
    p = k.softmax(-1)
    one_hot = torch.nn.functional.one_hot(truth, 3)
    move = m.softmax(-1)
    switch = d.softmax(-1)
    a = torch.arange(len(v))
    observed = torch.where(truth == 2, switch[a, dest], move[a, mv]) * p[a, truth]
    size = (
        move.square().sum(1) * p[:, :2].square().sum(1) + switch.square().sum(1) * p[:, 2].square()
    )
    score = sum(pred[:3])
    torch.testing.assert_close(observed, torch.exp(-score), rtol=0.00015, atol=0.000002)

    def avg(metric, select=None):
        if select is None:
            select = torch.ones_like(truth, dtype=torch.bool)
        ids = np.unique(v[select, 0].numpy(), return_inverse=True)[1]
        return average_by_game(metric[select].double().numpy(), ids)

    _, ix, tiers = roster(v)
    return dict(
        joint=avg(score),
        actor1900=avg(score, v[:, 2] >= 1),
        both1900=avg(score, (tiers >= 1).all(1)[ix]),
        actor2000=avg(score, v[:, 2] >= 2),
        tera=avg(score, truth == 1),
        move=avg(pred[1], truth != 2),
        switch=avg(pred[2], truth == 2),
        kindBrier=avg((p - one_hot).square().sum(1)),
        jointBrier=avg(1.0 + size - 2.0 * observed),
        early=avg(score, v[:, 4] <= 5),
        late=avg(score, v[:, 4] >= 25),
        moveTop=avg(m.argmax(1) == mv, truth != 2),
        switchTop=avg(d.argmax(1) == dest, truth == 2),
    )


def compare(args, v, vx):
    results = {arm: [score(args, arm, s, v, vx) for s in SEEDS] for arm in ARMS}
    trials = {}
    for arm, reference in [(arm, "broad") for arm in ARMS[1:]] + [("both", "random")]:
        measures = {}
        for key in results[arm][0]:
            new, prior = [np.stack([t[key] for t in results[a]]) for a in (arm, reference)]
            measures[key] = dict(
                prior=float(prior.mean()),
                current=float(new.mean()),
                games=new.shape[1],
                seeds=(new - prior).mean(1).tolist(),
                **interval(new.mean(0), prior.mean(0)),
            )
        trials[arm + "_" + reference] = measures
        print(
            arm,
            reference,
            "NLL change",
            measures["joint"]["change"],
            measures["joint"]["paired95"],
            flush=True,
        )
    write(args.out / "results.json", dict(role="development", comparisons=trials, leagueCredit=0))


def run(args):
    torch.set_num_threads(3)
    meta, x, v, vx = examples(args.rows, args.vocab)
    require(
        not (set(meta[:, 0].tolist()) & set(v[:, 0].tolist())) and (v[:, 1] == 1).all(),
        "Validation overlap",
    )
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    _, _, tiers = roster(meta)
    plan = dict(
        arms=list(ARMS),
        seeds=list(SEEDS),
        device=args.device,
        torch=str(torch.__version__),
        training=len(meta),
        development=len(v),
        inputs=digest(args.rows),
        games=len(tiers),
        both1900=int((tiers >= 1).all(1).sum()),
        both2000=int((tiers >= 2).all(1).sum()),
        missing=int((tiers < 0).any(1).sum()),
        mechanics=digest(args.vocab),
        steps=STEPS,
        batch=BATCH,
        code={
            s: digest(Path(__file__).with_name(s + ".py"))
            for s in ("expert_controls", "expert_corpus", "expert_model", "expert_replays")
        },
    )
    write(args.out / "plan.json", plan)
    for seed in SEEDS:
        for arm in ARMS:
            out = args.out / (arm + "-" + str(seed))
            out.mkdir(exist_ok=True)
            if not (out / "sealed.json").exists():
                learn(args, meta, x, v, vx, out, arm, seed)
    compare(args, v, vx)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="mode", required=True)
    subset = commands.add_parser(
        "prepare", help="Build the corrected development stream from a sealed corpus"
    )
    subset.add_argument("full", type=Path)
    subset.add_argument("output", type=Path)
    fit = commands.add_parser(
        "fit", help="Compare fixed training filters in the development stream"
    )
    for name in ("rows", "vocab", "out"):
        fit.add_argument(name, type=Path)
    fit.add_argument("--device", choices=("mps", "cpu"), default="cpu")
    args = parser.parse_args()
    if args.mode == "prepare":
        prepare(args.full, args.output, INPUTS)
    else:
        run(args)
