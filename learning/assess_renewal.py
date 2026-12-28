"""Evaluate every frozen estimator on both new, separate teacher populations."""

from copy import copy

import numpy as np
import torch
from safetensors import safe_open
from safetensors.torch import load_file

from quality_data import SEEDS, digest, load_json
from quality_fit import Recipe, metrics, recover, stable, weighted_run
from renewal_data import NEW, PANELS, CONTRASTS, assess_split, read_split
from teacher import require, sha
from train_renewal import arguments, recipe, priorities, streams
from train_teacher import check_native
from train_value import REVISION, Value


def audit_fit(folder, key, n, seed, source, base):
    schedule = Recipe()
    record = load_json(folder / "selected.json")
    candidate = Value(192)
    optimizer = torch.optim.AdamW(candidate.parameters(), lr=schedule.start, weight_decay=schedule.decay)
    history, best, parent = recover(folder, key, schedule, candidate, optimizer, "cpu", n=n, seed=seed)
    require(
        len(history) == schedule.epochs
        and history == record["history"]
        and key == record["run"]
        and record["epoch"] == min(history, key=lambda h: h["game_brier"])["epoch"]
        and record["updates"] == schedule.epochs * schedule.steps
        and record["positions"] == schedule.epochs * schedule.steps * schedule.batch
        and parent == record["last"]
        and record["seed"] == seed
        and record["arm"] == folder.name
        and record["native"]["max_error"] < 5e-6
        and record["native"]["rows"] == 2048,
        "Missing training history or bad selection",
    )
    for i in range(1, schedule.epochs + 1):
        payload = torch.load(folder / f"epoch-{i:03}" / "data.pt", map_location="cpu", weights_only=True)
        require(
            set(payload["weights"]) == set(best)
            and all(
                torch.isfinite(t).all() and t.shape == best[k].shape for k, t in payload["weights"].items()
            ),
            "Bad model state",
        )
        states = payload["optimizer"]["state"]
        for j, p in enumerate(candidate.parameters()):
            row = states[j]
            require(
                row["step"].item() == i * schedule.steps
                and (row["exp_avg_sq"] >= 0).all()
                and all(
                    t.shape == p.shape and torch.isfinite(t).all()
                    for t in [row["exp_avg"], row["exp_avg_sq"]]
                ),
                "Bad optimizer history",
            )
    file = folder / "value.safetensors"
    weights = load_file(file)
    with safe_open(file, framework="pt") as model:
        meta = model.metadata()
    require(
        meta["teacher"] == source
        and meta["fit"] == key
        and meta["format"] == "gen9ou"
        and meta["architecture"] == "value-v2"
        and meta["source"] == "local-guided-teacher"
        and meta["revision"] == REVISION
        and meta["parent"] == base
        and record["model"] == sha(file.read_bytes())
        and set(weights) == set(best)
        and all(torch.equal(weights[k], v) for k, v in best.items()),
        "Unrecognized evaluator",
    )
    return record, file


def audit_all(args, arms, files, plan):
    frozen = load_json(args.out / "frozen.json")
    require(
        load_json(args.out / "config.json") == plan
        and frozen["plan"] == digest(plan)
        and frozen["credit"] == 0
        and frozen["release"] is False,
        "Bad plan or incomplete freeze",
    )
    ordered = []
    models = {}
    observations = streams(args, arms["broad"])
    for seed in SEEDS:
        models[seed, "anchor"] = files[seed]
        weights, info = priorities(
            arms["broad"], files[seed], seed, observations, plan["source"]["parent"]["games"]
        )
        require(info == load_json(args.out / (str(seed) + "-priority.json")), "Changed weighting")
        control = None
        for arm in NEW:
            folder = args.out / str(seed) / arm
            ids = arms[arm].ids
            key = weighted_run(digest([plan, seed, arm]), ids, weights.get(arm))
            row, models[seed, arm] = audit_fit(folder, key, len(ids), seed, arms[arm].digest, plan["base"])
            ordered.append(dict(arm=arm, seed=seed, model=row["model"], receipt=digest(row)))
            if arm in ("broad", "emphasis", "permuted"):
                hashed = [s["sample"] for s in row["history"]]
                if arm == "broad":
                    control = hashed
                require(hashed == control, "Presentation order changed")
    require(frozen["models"] == ordered, "Frozen teacher changed")
    return models


def contrasts(players, errors, seed):
    entries = {}
    vectors = []
    for candidate, other in CONTRASTS:
        for key in ("brier", "loss", "accuracy"):
            label = f"{candidate}-{other}.{key}"
            delta = np.array([players[s, candidate][key] - players[s, other][key] for s in SEEDS])
            require(delta.ndim == 2 and delta.shape[1] >= 2 and np.isfinite(delta).all(), "Bad losses")
            vectors.append(delta.mean(axis=0))
            entries[label] = dict(bySeed=delta.mean(axis=1).tolist(), mean=float(delta.mean()))
    arr = np.array(vectors).T
    rng = np.random.default_rng(seed)
    n = len(arr)
    draws = []
    for _ in range(100):
        idx = rng.integers(0, n, (100, n), dtype=np.int32)
        draws.append(arr[idx].mean(axis=1))
    bounds = np.quantile(np.concatenate(draws), [0.025, 0.975], axis=0)
    for i, row in enumerate(entries.values()):
        row["paired95"] = bounds[:, i].tolist()
    verdicts = {}
    for candidate, other in CONTRASTS:
        label = f"{candidate}-{other}"
        error = entries[label + ".brier"]
        verdicts[label] = bool(
            error["paired95"][1] < 0
            and max(error["bySeed"]) < 0
            and entries[label + ".loss"]["mean"] <= 0
            and errors[candidate] <= errors[other] + 0.001
        )
    return dict(games=n, changes=entries, passes=verdicts, calibration=errors)


def report_panel(args, models, corpus, seed):
    players = {}
    rows = []
    flipped = copy(corpus)
    flipped.board = corpus.board[:, ::-1].copy()
    for (train_seed, arm), checkpoint in models.items():
        model = Value(192)
        model.load_state_dict(load_file(checkpoint))
        scores, players[train_seed, arm] = metrics(model, corpus)
        native = [check_native(args.native, checkpoint, data, 192) for data in (corpus, flipped)]
        require(all(m["rows"] == 2048 and m["max_error"] < 5e-6 for m in native), "Policy export mismatch")
        rows.append(dict(seed=train_seed, arm=arm, scores=scores, native=native))
    errors = {
        arm: float(np.mean([s["scores"]["ece"] for s in rows if s["arm"] == arm]))
        for arm in (*NEW, "anchor")
    }
    return dict(sample=corpus.describe(), rows=rows, **contrasts(players, errors, seed))


def assess(args):
    torch.set_num_threads(2)
    require(not (args.out / "assessment.json").exists(), "Assessment already stored")
    arms, _, files, source, settings, reserved = read_split(args)
    plan = recipe(args, source)
    models = audit_all(args, arms, files, plan)
    del arms
    # Neither outcome comparison nor check panel was used to choose the models.
    panels = assess_split(args, settings, reserved)
    results = {k: report_panel(args, models, panels[k], 29407000 + i) for i, k in enumerate(PANELS)}
    both = {
        label: all(p["passes"][label] for p in results.values()) for label in results[PANELS[0]]["passes"]
    }
    decisions = dict(
        broad=both["broad-anchor"],
        teacher=both["renewed-baseline"],
        emphasis=both["emphasis-broad"] and both["emphasis-permuted"],
    )
    report = dict(
        schema="ou-renewal-quality-1",
        plan=digest(plan),
        panels=results,
        passed=both,
        investigate=decisions,
        credit=0,
        release=False,
        defaultChanged=False,
    )
    stable(args.out / "assessment.json", report)
    print("Further investigation", decisions, flush=True)
    for k, r in results.items():
        print(k, r["changes"]["broad-anchor.brier"], flush=True)


if __name__ == "__main__":
    assess(arguments())
