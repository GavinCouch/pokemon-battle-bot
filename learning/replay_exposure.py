"""Replay exposure experiment on the existing, corrected development corpus.

The public decision forecaster is independent of the playing policy and value model.
Work only with authorized local artifacts. Keep every output outside the repository.
See docs/ou-exposure.md for the protocol and limitations.
"""

import argparse
from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import time

import numpy as np
import torch
from safetensors.torch import load_file, save_file

from expert_controls import BATCH, INPUTS, SEEDS, STEPS, require, roster, schedule
from expert_model import Expert, MECHANICS, PIN, dataset, forecast, losses
from expert_replays import digest
from prepare_forecast import BASES, canonical


@dataclass(frozen=True)
class Inputs:
    rows: Path
    vocabulary: Path
    bases: Path
    native: Path

    def identity(self):
        require(digest(self.rows) == INPUTS["developmentRows"], "Unexpected decision stream")
        require(digest(self.vocabulary) == INPUTS["vocabulary"], "Unexpected mechanics")
        require(digest(self.bases) == BASES, "Unexpected base species")
        require(self.native.is_file() and os.access(self.native, os.X_OK), "Build expert_check first")
        files = [
            "expert_controls.py",
            "expert_corpus.py",
            "expert_model.py",
            "expert_replays.py",
            "expert_support.py",
            "forecast_folds.py",
            "prepare_forecast.py",
            "replay_exposure.py",
        ]
        code = {name: digest(Path(__file__).with_name(name)) for name in files}
        return packed_digest(
            dict(code=code, inputs=INPUTS, species=BASES, numpy=np.__version__, engine=digest(self.native))
        )


ARMS = ("broad", "both", "random", "varied")
BUDGETS = ("full", "prefix", "short")


def read(file):
    return json.loads(file.read_bytes())


def compact(data):
    return json.dumps(data, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


def packed_digest(data):
    return sha256(compact(data)).hexdigest()


def store(file, data):
    payload = compact(data) + b"\n"
    if file.exists():
        require(file.read_bytes() == payload, "Different record " + file.name)
    else:
        with file.open("xb") as dest:
            dest.write(payload)


def signature(tensor):
    return sha256(tensor.detach().cpu().contiguous().numpy().tobytes()).hexdigest()


def partition(which, config):
    source, vocab, mapping = config.rows, config.vocabulary, config.bases
    require(which in (0, 1), "Training and development only")
    require(digest(source) == INPUTS["developmentRows"], "Wrong decision source")
    require(digest(vocab) == INPUTS["vocabulary"] and digest(mapping) == BASES, "Wrong mechanics")
    meta, x = dataset(source, which)
    require(len(meta) == (78769, 8448)[which] and (meta[:, 1] == which).all(), "Invalid partition")
    teams = canonical(meta, x, read(mapping))
    require(len(teams) == (1415, 144)[which], "Unexpected enrollment")
    return meta, x, teams


def varied(teams, size, seed):
    # No turn, result, rating, label or completion status is available here.
    # Each input contains two order-independent previews of six base species.
    require(0 < size <= len(teams), "Invalid cohort size")
    keys = sorted(teams)
    for pair in teams.values():
        require(
            len(pair) == 2 and all(len(r) == len(set(r)) == 6 and min(r) > 0 for r in pair),
            "Invalid species roster",
        )
    rng = np.random.default_rng(seed + 752)
    order = rng.permutation(len(keys))
    rosters = {tuple(sorted(team)) for pair in teams.values() for team in pair}
    ids = {r: i for i, r in enumerate(sorted(rosters))}
    stories = [[tuple(sorted(s)) for s in sorted(tuple(sorted(r)) for r in teams[key])] for key in keys]
    pair_ids = np.array([[ids[t] for t in pair] for pair in stories], dtype=np.int64)
    mons = np.array([sorted(pair[0] + pair[1]) for pair in stories], dtype=np.int64)
    roster_count = np.zeros(len(ids), dtype=np.int64)
    species_count = np.zeros(int(mons.max()) + 1, dtype=np.int64)
    chosen = np.zeros(len(keys), dtype=bool)
    # Members on both sides each count once. If a species or roster occurs twice
    # within a single game, the second occurrence gets its discounted increment.
    same = np.zeros_like(mons)
    same[:, 1:] = mons[:, 1:] == mons[:, :-1]
    mirrors = np.zeros_like(pair_ids)
    mirrors[:, 1] = pair_ids[:, 0] == pair_ids[:, 1]
    for _ in range(size):
        preview = (0.5 / (1 + roster_count[pair_ids] + mirrors)).sum(1)
        species = (1.0 / (12 * (1 + species_count[mons] + same))).sum(1)
        gains = preview + species
        gains[chosen] = -np.inf
        j = order[gains[order].argmax()]
        require(not chosen[j], "Repeated game")
        chosen[j] = True
        np.add.at(roster_count, pair_ids[j], 1)
        np.add.at(species_count, mons[j], 1)
    require((roster_count.sum(), species_count.sum()) == (2 * size, 12 * size), "Lost observations")
    return [g for g, take in zip(keys, chosen, strict=True) if take]


def exposure(rows, total, steps=STEPS):
    require(0 < rows <= total and steps > 0, "Invalid update count")
    return max(1, (steps * rows + total // 2) // total)


def support(teams, keys):
    layouts = Counter(t for g in keys for t in teams[g])
    mons = Counter(s for g in keys for t in teams[g] for s in t)
    return dict(
        rosters=len(layouts),
        species=len(mons),
        largest=max(layouts.values()),
        duplicateAppearances=sum(layouts.values()) - len(layouts),
    )


def stream(meta, previews, arm, seed):
    require(arm in ARMS and seed in SEEDS, "Unknown intervention or seed")
    require((meta[:, 1] == 0).all() and set(previews) == set(meta[:, 0].tolist()), "Training games only")
    games, index, tiers = roster(meta)
    strict = (tiers >= 1).all(1)
    require(len(games) == 1415 and strict.sum().item() == 255, "Skill threshold changed")
    if arm == "varied":
        chosen = torch.tensor(varied(previews, int(strict.sum()), seed))
        source_ids = torch.where(torch.isin(meta[:, 0], chosen))[0]
        base, batches, sub_w = schedule(meta[source_ids], "broad", seed)
        idx = source_ids[batches]
        w = torch.zeros(len(meta), dtype=sub_w.dtype)
        w[source_ids] = sub_w
        require(torch.equal(source_ids[base], source_ids), "Cohort lost a row")
    else:
        source_ids, idx, w = schedule(meta, arm, seed)
    group = torch.unique(meta[source_ids, 0])
    require(torch.equal(source_ids, torch.where(torch.isin(meta[:, 0], group))[0]), "Partial training game")
    require(len(group) == (1415 if arm == "broad" else 255), "Mismatched cohort")
    count = exposure(len(source_ids), len(meta))
    require(idx.shape == (STEPS, BATCH) and count <= STEPS, "Schedule shape")
    for chunk in (idx[:count], idx):
        hits = torch.bincount(chunk.flatten(), minlength=len(meta))
        require(torch.equal(torch.where(hits > 0)[0], source_ids), "Wrong training selection")
        require(hits[source_ids].max() - hits[source_ids].min() <= 1, "Unequal exposures")
    if arm == "both":
        require((strict[index[source_ids]]).all(), "Lower tier decision in the strict cohort")
    info = dict(
        arm=arm,
        seed=seed,
        games=len(group),
        rows=len(source_ids),
        tierGames=int(torch.isin(group, games[strict]).sum()),
        steps=count,
        exposure=count * BATCH / len(source_ids),
        repeated=STEPS * BATCH / len(source_ids),
        gamesHash=signature(group),
        rowsHash=signature(source_ids),
        batches=signature(idx),
        prefix=signature(idx[:count]),
        weights=signature(w[source_ids]),
        **support(previews, group.tolist()),
    )
    return source_ids, idx, w, info


def classes(teams):
    # Connected components of games sharing *either* six-species preview.
    # Return indices aligned with the sorted game ids used in aggregation.
    keys = sorted(teams)
    parent = list(range(len(keys)))

    def tree(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    by = {}
    for i, g in enumerate(keys):
        for t in teams[g]:
            ref = by.setdefault(tuple(sorted(t)), i)
            parent[tree(i)] = tree(ref)
    return np.array([tree(i) for i in range(len(keys))], dtype=np.int64)


def create(vocab, meta, x, subset, seed, budget):
    require((meta[subset, 1] == 0).all() and budget > 0, "Train only")
    torch.manual_seed(seed)
    model = Expert(tactical=True, mechanics=True)
    model.vocabulary(vocab)
    model.initialize(meta[subset], x[subset])
    opt = torch.optim.AdamW(model.parameters(), lr=0.003, weight_decay=0.03)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=budget, eta_min=0.0003)
    return model, opt, scheduler


def step(learner, tensors, ids):
    model, opt, decay = learner
    meta, x, weights = tensors
    model.train()
    a, b, c, d = losses(model(x[ids]), meta[ids])
    w = weights[ids]
    loss = ((a + 0.6 * b + c + 0.25 * d) * w).sum() / w.sum()
    opt.zero_grad(set_to_none=True)
    loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0, error_if_nonfinite=True)
    opt.step()
    decay.step()


def parts(learner):
    model, opt, scheduler = learner
    state = opt.state_dict()
    metadata = dict(groups=state["param_groups"], scheduler=scheduler.state_dict())
    params = model.state_dict()
    moments = {f"{i}/{k}": v for i, values in state["state"].items() for k, v in values.items()}
    expected = {"step", "exp_avg", "exp_avg_sq"}
    count = len(list(model.parameters()))
    steps = scheduler.last_epoch
    require(
        steps in (0,)
        or (
            len(state["state"]) == count
            and all(set(x) == expected and x["step"].item() == steps for x in state["state"].values())
        ),
        "Adam step or moments missing",
    )
    moments["rng"] = torch.get_rng_state()
    require(all(torch.isfinite(t).all() for t in [*params.values(), *moments.values()]), "Unstable state")
    proof = packed_digest([metadata, [{k: signature(v) for k, v in t.items()} for t in (params, moments)]])
    return params, moments, metadata, proof


def checkpoint(path, learner):
    weights, moments, meta, proof = parts(learner)
    path.mkdir(mode=0o700)
    save_file(
        weights,
        path / "expert.safetensors",
        metadata=dict(format="gen9ou", revision=PIN, architecture=MECHANICS),
    )
    save_file(moments, path / "optimizer.safetensors")
    store(path / "meta.json", meta)
    return dict(
        step=learner[2].last_epoch,
        proof=proof,
        files={
            name: digest(path / name)
            for name in ("meta.json", "expert.safetensors", "optimizer.safetensors")
        },
    )


def verify_files(path, data):
    require(
        set(data["files"]) == {"expert.safetensors", "optimizer.safetensors", "meta.json"}, "Missing state"
    )
    for key, value in data["files"].items():
        require(digest(path / key) == value, f"Changed file {key}")


def recover(path, data, learner):
    verify_files(path, data)
    model, opt, scheduler = learner
    model.load_state_dict(load_file(path / "expert.safetensors"))
    tensors = load_file(path / "optimizer.safetensors")
    state = {}
    rng = tensors.pop("rng")
    for k, v in tensors.items():
        i, name = k.split("/")
        state.setdefault(int(i), {})[name] = v
    info = read(path / "meta.json")
    opt.load_state_dict(dict(state=state, param_groups=info["groups"]))
    scheduler.load_state_dict(info["scheduler"])
    torch.set_rng_state(rng)
    require(
        scheduler.last_epoch == data["step"] and parts(learner)[-1] == data["proof"], "Restore diverged"
    )


def name(arm, seed):
    return f"{arm}-{seed}"


def choices(arm):
    return ("full",) if arm == "broad" else BUDGETS


def train(vocab, path, meta, x, subset, idx, weights, info):
    stage = {}
    origin = start = None
    path.mkdir(mode=0o700)
    steps = info["steps"]
    tensors = meta, x, weights
    for short in [False] if info["arm"] == "broad" else [False, True]:
        count = steps if short else STEPS
        learner = create(vocab, meta, x, subset, info["seed"], count)
        proof = parts(learner)
        # Learning-rate plans differ. Every tensor and the initial dropout stream agree.
        context = packed_digest([{k: signature(v) for k, v in group.items()} for group in proof[:2]])
        if not short:
            start = context
        require(context == start, "Different initial weights")
        for j in range(count):
            step(learner, tensors, idx[j])
            if j == 0:
                first = packed_digest([{k: signature(v) for k, v in g.items()} for g in parts(learner)[:2]])
                if short:
                    require(origin == first, "First gradient mismatch")
                else:
                    origin = first
            if not short and steps < count:
                if j + 1 == steps:
                    stage["prefix"] = checkpoint(path / "prefix", learner)
                if j == steps:
                    stage["prefix"]["next"] = parts(learner)[-1]
        tag = "short" if short else "full"
        stage[tag] = checkpoint(path / tag, learner)
        # Disposable one-update restore probe. It never changes the frozen export.
        step(learner, tensors, idx[count % STEPS])
        stage[tag]["next"] = parts(learner)[-1]
    require(set(stage) == set(choices(info["arm"])), "Missing endpoint")
    require(start and origin, "Missing reference initialization or first update")
    store(path / "frozen.json", dict(inputs=info, initial=start, first=origin, stage=stage, credit=0))


def audit(vocab, path, meta, x, subset, idx, weights, info, restore):
    record = read(path / "frozen.json")
    require(record["inputs"] == info and record["credit"] == 0, "Record mismatch")
    require(set(record["stage"]) == set(choices(info["arm"])), "Missing export")
    for tag, data in record["stage"].items():
        verify_files(path / tag, data)
        require(data["step"] == (STEPS if tag == "full" else info["steps"]), "Update count mismatch")
        if restore:
            learner = create(
                vocab, meta, x, subset, info["seed"], info["steps"] if tag == "short" else STEPS
            )
            recover(path / tag, data, learner)
            step(learner, (meta, x, weights), idx[data["step"] % STEPS])
            require(parts(learner)[-1] == data["next"], "Next optimizer update changed")
    return digest(path / "frozen.json")


def fit(directory, op, config):
    require(op in ("plan", "train", "restore"), "Unknown operation")
    torch.set_num_threads(3)
    torch.use_deterministic_algorithms(True)
    meta, x, teams = partition(0, config)
    directory.mkdir(mode=0o700, exist_ok=True)
    plan = dict(
        credit=0,
        threads=torch.get_num_threads(),
        torch=str(torch.__version__),
        policy="public-action forecast only",
        protocol=config.identity(),
        jobs={},
    )
    for seed in SEEDS:
        for arm in ARMS:
            info = stream(meta, teams, arm, seed)[-1]
            plan["jobs"][name(arm, seed)] = info
    store(directory / "PLAN", plan)
    if op == "plan":
        for key, spec in plan["jobs"].items():
            print(key, spec["rows"], spec["steps"], spec["rosters"], spec["species"])
        return
    if op == "restore":
        frozen = read(directory / "FROZEN")
        require(frozen["plan"] == digest(directory / "PLAN"), "Changed freeze")
        for key, proof in frozen["records"].items():
            require(
                key in plan["jobs"] and proof == digest(directory / key / "frozen.json"),
                "Changed fitted model",
            )
        require(set(frozen["records"]) == set(plan["jobs"]), "Missing fit")
    books = {}
    for seed in SEEDS:
        for arm in ARMS:
            start = time.monotonic()
            path = directory / name(arm, seed)
            args = stream(meta, teams, arm, seed)
            require(args[-1] == plan["jobs"][path.name], "Schedule mismatch")
            if op == "train" and not (path / "frozen.json").exists():
                train(config.vocabulary, path, meta, x, *args)
            books[path.name] = audit(config.vocabulary, path, meta, x, *args, restore=op == "restore")
            print(op, path.name, round(time.monotonic() - start, 3), flush=True)
    manifest = dict(plan=digest(directory / "PLAN"), records=books, credit=0)
    store(directory / "FROZEN", manifest)
    if op == "restore":
        store(directory / "RESTORED", dict(frozen=digest(directory / "FROZEN"), count=30, credit=0))


def native(logits, x, path, backend):
    expected = [z.detach().cpu().numpy() for z in logits]
    raw = subprocess.run(
        [str(backend), str(path)],
        check=True,
        stdout=subprocess.PIPE,
        input=x.numpy().astype("<f4", copy=False).tobytes(),
    ).stdout
    matrix = np.frombuffer(raw, dtype="<f4").reshape(len(x), -1)
    lengths = np.cumsum([0] + [z.shape[1] for z in expected])
    require(lengths[-1] == matrix.shape[1] and np.isfinite(matrix).all(), "Native dimension")
    variations = []
    for k, scores in enumerate(expected):
        native = matrix[:, lengths[k] : lengths[k + 1]]
        diff = np.abs(scores - native)
        mismatch = np.flatnonzero(np.argmax(scores, axis=1) != np.argmax(native, axis=1))
        variations.append(
            dict(error=float(diff.max()), unequalTops=len(mismatch), firstRows=mismatch[:3].tolist())
        )
    return dict(
        rows=len(x),
        heads=variations,
        maximum=max(r["error"] for r in variations),
        topChange=sum(r["unequalTops"] for r in variations),
    )


def estimate(logits, meta):
    k, m, d, _ = logits
    target = meta[:, 6]
    tera = target == 1
    swap = target == 2
    token = meta[:, 7]
    dest = (meta[:, 8] - 1).clamp_min(0)
    indices = torch.arange(len(target))
    kind, move, to = [z.double().softmax(-1) for z in (k, m, d)]
    p = kind[indices, target] * torch.where(swap, to[indices, dest], move[indices, token])
    base = kind[:, :2].square().sum(-1) * move.square().sum(-1) + kind[:, 2].square() * to.square().sum(-1)
    require((p > 0).all() and (p <= 1).all(), "Forecast excluded observed outcome")
    nll = -p.log()
    torch.testing.assert_close(nll, sum(losses(logits, meta)[:3]).double(), rtol=2e-5, atol=2e-5)
    joint = 1 + base - 2 * p
    require((joint >= -1e-12).all() and (joint <= 2).all(), "Brier out of range")
    point = torch.nn.functional.one_hot(target, 3)
    _, ix, tiers = roster(meta)
    high = (tiers >= 1).all(-1)[ix]
    all_decisions = torch.ones(len(meta), dtype=torch.bool)

    def reduce(values, keep=all_decisions):
        ids, inverse = torch.unique(meta[keep, 0], sorted=True, return_inverse=True)
        if not len(ids):
            return np.empty(0, dtype=np.int64), np.empty(0, dtype=float)
        means = torch.bincount(inverse, values[keep].double()) / torch.bincount(inverse)
        return ids.numpy(), means.numpy()

    return {
        "logLoss": reduce(nll),
        "jointBrier": reduce(joint),
        "kindBrier": reduce((kind - point).square().sum(1)),
        "switchBrier": reduce((kind[:, 2] - swap.double()).square()),
        "switchBias": reduce(kind[:, 2] - swap.double()),
        "teraBrier": reduce((kind[:, 1] - tera.double()).square()),
        "teraBias": reduce(kind[:, 1] - tera.double()),
        "moveAccuracy": reduce(move.argmax(1) == token, ~swap),
        "destinationAccuracy": reduce(to.argmax(1) == dest, swap),
        "earlyLogLoss": reduce(nll, meta[:, 4] <= 5),
        "lateLogLoss": reduce(nll, meta[:, 4] >= 25),
        "highLogLoss": reduce(nll, high),
        "highBrier": reduce(joint, high),
    }


def intervals(diff, clusters, draws=10000):
    require(len(clusters) == len(diff) > 0 and draws > 0 and np.isfinite(diff).all(), "Invalid pairs")
    _, ids = np.unique(clusters, return_inverse=True)
    n = np.bincount(ids)
    t = np.bincount(ids, weights=diff)
    rng = np.random.default_rng(291002)
    # Sample whole units but still report mean change per game, including
    # for a component containing several games. Recompute its denominator.
    pick = rng.integers(len(n), size=(draws, len(n)))
    values = t[pick].sum(-1) / n[pick].sum(-1)
    return dict(groups=len(n), largest=int(n.max()), interval=np.quantile(values, [0.025, 0.975]).tolist())


def paired(results, keys, components):
    aggregate = {}

    def build(arm, which):
        pairs = [t[which] for t in results[arm]]
        require(all(np.array_equal(pairs[0][0], row[0]) for row in pairs), "Unaligned seeds")
        return pairs[0][0], np.stack([x[1] for x in pairs])

    trials = [
        ("both-prefix", "both-full"),
        ("both-short", "random-short"),
        ("both-short", "broad-full"),
        ("varied-short", "random-short"),
        ("varied-short", "broad-full"),
        ("random-short", "broad-full"),
        ("both-full", "random-full"),
        ("both-full", "broad-full"),
        ("random-full", "broad-full"),
        ("varied-full", "random-full"),
    ]
    for arm in ARMS[1:]:
        trials += [(arm + "-short", arm + "-prefix"), (arm + "-short", arm + "-full")]
    for newer, older in trials:
        stats = {}
        for k in results[newer][0]:
            g, a = build(newer, k)
            h, b = build(older, k)
            require(np.array_equal(g, h), "Misaligned examples")
            delta = a - b
            diffs = delta.mean(axis=0)
            loc = np.searchsorted(keys, g)
            require(np.array_equal(keys[loc], g), "Missing roster group")
            comparison = dict(
                games=len(g),
                trial=float(a.mean()),
                reference=float(b.mean()),
                change=float(diffs.mean()),
                seeds=delta.mean(axis=1).tolist(),
                below=int((diffs < 0).sum()),
                above=int((diffs > 0).sum()),
                paired95=intervals(diffs, g)["interval"],
            )
            if k in ("logLoss", "jointBrier"):
                comparison["rosterSensitivity"] = intervals(diffs, components[loc])
            stats[k] = comparison
        aggregate[newer + "_minus_" + older] = stats
    return aggregate


def assess(d, config):
    backend, vocab = config.native, config.vocabulary
    torch.set_num_threads(3)
    torch.use_deterministic_algorithms(True)
    require(
        read(d / "RESTORED") == dict(frozen=digest(d / "FROZEN"), count=30, credit=0),
        "Missing next-step proofs",
    )
    frozen = read(d / "FROZEN")
    plan = read(d / "PLAN")
    require(
        frozen["plan"] == digest(d / "PLAN") and plan["protocol"] == config.identity(),
        "Plan or source changed",
    )
    files = {}
    for seed in SEEDS:
        for arm in ARMS:
            job = d / name(arm, seed)
            require(digest(job / "frozen.json") == frozen["records"][job.name], "Checkpoint index changed")
            seal = read(job / "frozen.json")
            require(seal["inputs"] == plan["jobs"][job.name], "Changed selection")
            for endpoint in choices(arm):
                data = seal["stage"][endpoint]
                verify_files(job / endpoint, data)
                files[arm + "-" + endpoint, seed] = job / endpoint / "expert.safetensors"
    require(len(files) == 30, "Incomplete panel")
    _, _, train = partition(0, config)
    meta, x, teams = partition(1, config)
    require(set(teams).isdisjoint(train), "Overlapping games")
    require(
        {t for p in teams.values() for t in p}.isdisjoint(t for p in train.values() for t in p),
        "Overlapping team previews",
    )
    groups = classes(teams)
    keys = np.array(sorted(teams))
    # Check all native outputs before looking at scores.
    checks = {}

    def infer(path):
        model = Expert(tactical=True, mechanics=True)
        model.vocabulary(vocab)
        model.load_state_dict(load_file(path))
        return forecast(model, x)

    for (arm, seed), path in files.items():
        logits = infer(path)
        key = f"{arm}-{seed}"
        checks[key] = native(logits, x, path, backend)
        checks[key]["proof"] = [signature(a) for a in logits]
        print(key, "native", checks[key]["maximum"], checks[key]["topChange"], flush=True)
    store(d / "parity.json", checks)
    require(
        all(v["maximum"] <= 1e-4 and v["topChange"] == 0 for v in checks.values()),
        "Inspect native discrepancy before examining scores",
    )
    outcomes = {}
    for (arm, seed), path in files.items():
        logits = infer(path)
        require(checks[f"{arm}-{seed}"]["proof"] == [signature(a) for a in logits], "Inference unstable")
        outcomes.setdefault(arm, []).append(estimate(logits, meta))
    require(all(len(v) == len(SEEDS) for v in outcomes.values()), "Missing initialization")
    stats = {
        arm: {k: float(np.stack([r[k][1] for r in batches]).mean()) for k in batches[0]}
        for arm, batches in outcomes.items()
    }
    contrasts = paired(outcomes, keys, groups)
    require(
        all(r["logLoss"]["games"] == 144 and r["highLogLoss"]["games"] == 12 for r in contrasts.values()),
        "Subgroup drift",
    )
    store(
        d / "assessment.json",
        dict(
            credit=0,
            observations=len(meta),
            games=len(teams),
            parity=digest(d / "parity.json"),
            receipt=digest(d / "RESTORED"),
            scores=stats,
            contrasts=contrasts,
        ),
    )
    for key, value in contrasts.items():
        print(key, value["logLoss"]["change"], value["logLoss"]["paired95"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["plan", "train", "restore", "assess"])
    parser.add_argument("--rows", type=Path, required=True)
    parser.add_argument("--vocabulary", type=Path, required=True)
    parser.add_argument("--bases", type=Path, required=True)
    parser.add_argument("--native", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    config = Inputs(args.rows, args.vocabulary, args.bases, args.native.resolve(strict=True))
    root = args.out.resolve()
    repo = Path(__file__).resolve().parents[1]
    require(
        root != repo and repo not in root.parents, "Use a private output location outside this checkout"
    )
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = root / ".running"
    lock.mkdir(mode=0o700)
    try:
        # A changed source, binary, partition, training plan or saved model
        # must fail before any new work is credited to the study.
        if args.stage == "plan":
            require(set(root.iterdir()) == {lock}, "Plan in a new output directory")
        else:
            plan = read(root / "PLAN")
            require(plan["protocol"] == config.identity(), "Study inputs changed")
        if args.stage == "assess":
            assess(root, config)
        else:
            fit(root, args.stage, config)
    finally:
        lock.rmdir()


if __name__ == "__main__":
    main()
