"""One fixed comparison of selected offline teachers on the disjoint deep trajectories."""

import argparse
from pathlib import Path
import numpy as np
from safetensors.torch import load_file
import torch

from quality_data import (
    ARMS,
    CONTRASTS,
    SEEDS,
    digest,
    independent,
    load_json,
    recognized,
    sources,
)
from quality_fit import metrics, stable
from teacher import require, sha
from train_teacher import initial, interval
from train_value import Value


def validate_choices(fits, plan, seal):
    require(
        seal["plan"] == digest(plan)
        and plan["credit"] == seal["credit"] == 0
        and tuple(plan["arms"]) == ARMS
        and tuple(plan["seeds"]) == SEEDS
        and [(r["seed"], r["arm"]) for r in seal["reports"]]
        == [(s, name) for s in SEEDS for name in ARMS],
        "Unsealed study or missing treatment",
    )
    models = {}
    for row in seal["reports"]:
        seed, arm = row["seed"], row["arm"]
        folder = fits / str(seed) / arm
        report = load_json(folder / "fit.json")
        file = folder / "value.safetensors"
        require(
            [report["seed"], report["arm"]] == [seed, arm]
            and digest(report) == row["report"]
            and report["run"] == digest([plan, arm, seed])
            and report["sha256"] == row["model"] == sha(file.read_bytes())
            and report["selected"] == min(report["epochs"], key=lambda r: r["game_brier"])["epoch"]
            and report["native"]["max_error"] <= 5e-6,
            "Selection, native parity or weight mismatch",
        )
        models[arm, seed] = file
    return models


def check_anchors(args, plan, models):
    cohort = plan["cohort"]
    source = load_json(args.anchors / "plan.json")
    require(
        source["seeds"] == list(SEEDS)
        and source["training"] == cohort["prior"]
        and source["validation"] == cohort["validation"]
        and source["credit"] == 0
        and source["base"] == plan["base"] == sha(args.base.read_bytes()),
        "Unexpected frozen reference",
    )
    for seed in SEEDS:
        file = args.anchors / str(seed) / "outcome.safetensors"
        report = load_json(file.with_suffix(".json"))
        require(
            report["seed"] == seed
            and report["id"] == "outcome"
            and report["sha256"] == sha(file.read_bytes())
            and report["width"] == 192
            and report["native"]["max_error"] <= 5e-6,
            "Unknown prior evaluator",
        )
        models["prior", seed] = file


def compare(vectors):
    scores = {}
    for name, rows in vectors.items():
        require(len(rows) == (1 if name == "base" else 3), "Missing estimate")
        scores[name] = {metric: np.stack([v[metric] for v in rows]) for metric in rows[0]}
    pairs = list(CONTRASTS) + [(x, "prior") for x in ARMS] + [("prior", "base")]
    results = {}
    for a, b in pairs:
        results[f"{a}-{b}"] = result = {}
        for feature, x in scores[a].items():
            y = scores[b][feature]
            require(
                x.shape[1] == y.shape[1] and np.isfinite(x).all() and np.isfinite(y).all(),
                "Mismatched game outcomes",
            )
            result[feature] = dict(
                a=float(x.mean()),
                b=float(y.mean()),
                bySeed=(x - y).mean(1).tolist(),
                **interval(x.mean(0), y.mean(0)),
            )
    return results


def run(args):
    torch.set_num_threads(2)
    plan = load_json(args.fits / "recipe.json")
    seal = load_json(args.fits / "selections.json")
    models = validate_choices(args.fits, plan, seal)
    check_anchors(args, plan, models)
    anchors = [sha(p.read_bytes()) for p in models.values()]
    before = dict(
        selections=digest(seal),
        models=anchors,
        evaluation="development",
        script=sha(Path(__file__).read_bytes()),
        credit=0,
    )
    reservation = args.fits / "confirmation-plan.json"
    result = args.fits / "confirmation.json"
    require(not result.exists(), "Confirmation is closed")
    stable(reservation, before)
    # Lock all choices before accessing the first evaluation outcome.
    arms, select, cohort = sources(args.inputs, args.previous)
    require(cohort == plan["cohort"], "Training population has changed")
    dev, _ = recognized(args.inputs / "development", 768, 16384, True)
    independent(select, dev)
    for group in ("ordinary", "deliberate"):
        n, steps = (4096, 6144) if group == "ordinary" else (2048, 12288)
        past, _ = recognized(args.inputs / group, n, steps, True)
        independent(past, dev)
    past, _ = recognized(args.previous / "train", 4096, 6144, False)
    independent(past, dev)
    del arms, past
    table, vectors = {}, {}
    for (arm, seed), file in models.items():
        model = Value(192)
        model.load_state_dict(load_file(file))
        row, v = metrics(model, dev)
        table.setdefault(arm, []).append(dict(seed=seed, **row))
        vectors.setdefault(arm, []).append(v)
    # The unadapted random-battle head uses exactly the first 128 features.
    # initial pads the other 64 feature columns with zeros.
    base, v = metrics(initial(args.base, 192), dev)
    table["base"] = [base]
    vectors["base"] = [v]
    comparison = compare(vectors)
    require(anchors == [sha(p.read_bytes()) for p in models.values()], "Weights changed")
    stable(
        result,
        dict(
            plan=digest(before),
            evaluation=dev.digest,
            credit=0,
            reports=table,
            contrasts=comparison,
            games=base["games"],
            states=base["states"],
        ),
    )
    for name, row in comparison.items():
        print(name, row["brier"], flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for key in ("inputs", "previous", "base", "anchors", "fits"):
        p.add_argument(key, type=Path)
    run(p.parse_args())
