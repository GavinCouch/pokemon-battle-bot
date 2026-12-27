"""Cross-fitted public-action calibration, offline diagnostics only."""

import argparse
import json
from pathlib import Path

import numpy as np
from safetensors.torch import load_file
import torch

from expert_controls import SEEDS, examples, average_by_game, interval, require, write, sha
from expert_replays import digest
from expert_model import Expert, forecast, losses
from forecast_folds import grouped
from prepare_forecast import BASES
from response_calibration import (MODES, TASKS, observed, fit, tasks, distributions, estimates, Task)


def load(path):
    return json.loads(path.read_bytes())


def player(m):
    return (m[:, 0] * 2 + m[:, 5]).numpy()


def read_model(folder, seed, rows=None):
    path = folder / "expert.safetensors"
    info = load(folder / "sealed.json")
    require(info["weights"] == digest(path) and info["seed"] == seed and info["arm"] == "pool"
            and info["history"][-1]["step"] == 1600, "Unverified forecast checkpoint")
    if rows is not None:
        require(info["rows"] == rows, "Training cohort changed")
    model = Expert(tactical=True, mechanics=True)
    model.load_state_dict(load_file(path))
    return model


def crossfit(args, meta, x):
    recipe = load(args.cross / "plan.json")
    ready = load(args.cross / "ready.json")
    require(ready["plan"] == digest(args.cross / "plan.json") and ready["credit"] == 0
            and recipe["rows"] == digest(args.rows) and recipe["torch"] == str(torch.__version__)
            and recipe["seed"] == SEEDS[0] and recipe["credit"] == 0
            and recipe["bases"] == digest(args.bases) == BASES
            and recipe["vocab"] == digest(args.vocab)
            and len(recipe["folds"]) == len(ready["complete"]) == 5,
            "Unverified cross-fit plan")
    splits = grouped(meta, x, load(args.bases))
    bank = {}
    for i, (use, held) in enumerate(splits):
        folder = args.cross / f"fold-{i}"
        entry = ready["complete"][i]
        require(entry["held"] == int(held.sum()) and entry["fit"] == digest(folder / "sealed.json")
                and entry["model"] == digest(folder / "expert.safetensors")
                and recipe["folds"][i] == [sha(t.numpy().tobytes()) for t in (use, held)] + [int(use.sum()), int(held.sum())],
                "Forecast provenance changed")
        model = read_model(folder, SEEDS[0], int(use.sum()))
        part = x[held]
        outputs = tasks(part, *forecast(model, part)[:2])
        for name, d in outputs.items():
            if name not in bank:
                bank[name] = Task(np.full(len(x), np.nan), np.zeros(len(x), dtype=bool),
                                  np.full((len(x), d.context.shape[1]), np.nan))
            sink = bank[name]
            sink.probability[held.numpy()] = d.probability
            sink.eligible[held.numpy()] = d.eligible
            sink.context[held.numpy()] = d.context
    coefficients = {}
    for key, task in bank.items():
        require(np.isfinite(task.probability).all() and np.isfinite(task.context).all(), "Missing fold")
        y, revealed = observed(key, meta, x)
        coefficients[key] = fit(task, y, revealed, player(meta))
        print(key, coefficients[key]["n"], coefficients[key]["prior"], flush=True)
    return coefficients


def summarize(p, y, ids):
    m = 1 / np.bincount(ids)[ids]
    m /= m.sum()
    idx = np.minimum(9, (p * 10).astype(int))
    bins, ece = [], 0
    for i in range(10):
        mask = idx == i
        if not mask.any():
            bins.append(None)
            continue
        mean, freq = [np.average(v[mask], weights=m[mask]) for v in (p, y)]
        mass = m[mask].sum()
        ece += mass * abs(mean - freq)
        bins.append([int(mask.sum()), float(mass), float(mean), float(freq)])
    return dict(bins=bins, games=int(ids.max()+1), n=len(ids), ece=float(ece))


def assess(fit, model, m, x):
    logits = forecast(model, x)
    bank = tasks(x, *logits[:2])
    seq = m[:, 4].numpy()
    raw = {}
    targets = {}
    for k in TASKS:
        y, flag = observed(k, m, x)
        raw[k] = estimates(fit[k], bank[k], y, flag, player(m), seq)
        targets[k] = (y, flag & bank[k].eligible)
    idx = torch.arange(len(m))
    cls, mv, dest = m[:, 6:9].T
    ids = m[:, 0].numpy()

    def groups(use):
        return np.unique(ids[use], return_inverse=True)[1]

    result = {}
    for kind in MODES:
        dist, move, switch = distributions(x, logits, {k: raw[k][kind] for k in TASKS})
        true = dist[idx, cls] * torch.where(cls == 2, switch[idx, (dest-1).clamp_min(0)], move[idx, mv])
        norm = move.square().sum(1) * dist[:, :2].square().sum(1) + switch.square().sum(1) * dist[:, 2].square()
        nll, brier = -true.log().numpy(), (1 + norm - 2 * true).numpy()
        require(np.isfinite(nll).all() and np.isfinite(brier).all(), "Nonfinite score")
        if kind == "raw":
            np.testing.assert_allclose(nll, sum(losses(logits, m)[:3]).numpy(), rtol=3e-6, atol=4e-6)
        metrics, cal = {}, {}
        for k, use in [("all", seq > 0), ("early", seq <= 5), ("late", seq >= 25),
                       ("actor1900", m[:, 2].numpy() >= 1)]:
            metrics[k + "Nll"] = average_by_game(nll[use], groups(use))
            metrics[k + "Brier"] = average_by_game(brier[use], groups(use))
        for k in TASKS:
            y, use = targets[k]
            p = raw[k][kind][use].clip(1e-14, 1-1e-14)
            truth = y[use]
            g = groups(use)
            loss = -np.where(truth, np.log(p), np.log1p(-p))
            metrics[k+"Nll"] = average_by_game(loss, g)
            metrics[k+"Brier"] = average_by_game((p-truth)**2, g)
            cal[k] = summarize(p, truth, g)
        result[kind] = (metrics, cal)
    return result


def compare(all_scores):
    out = {}
    for a, b in [("simple", "raw"), ("context", "raw"), ("online", "raw"),
                 ("online", "context"), ("online", "opposite"), ("opposite", "raw")]:
        rows = {}
        for k in all_scores[0][a][0]:
            t, ref = [np.stack([r[v][0][k] for r in all_scores]) for v in (a,b)]
            require(t.shape == ref.shape and len(t) == len(SEEDS), "Lost observations")
            rows[k] = dict(games=t.shape[1], trial=float(t.mean()), baseline=float(ref.mean()),
                           seeds=(t-ref).mean(1).tolist(), **interval(t.mean(0), ref.mean(0)))
        print(a, b, *(dict(name=k, **rows[k]) for k in ("allNll","allBrier")), flush=True)
        out[a+"-"+b] = rows
    primary = out["online-raw"]
    main = ("allNll", "allBrier")
    def improvement(key):
        return all(out[key][k]["paired95"][1] < 0 for k in main)
    safe = all(primary[k + metric]["paired95"][0] <= 0 for k in TASKS for metric in ("Nll", "Brier"))
    approved = improvement("online-raw") and safe
    return dict(scores=out, binaryRegression=not safe, primary=approved,
                history=approved and improvement("online-context") and improvement("online-opposite"))


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    m, x, dev, vx = examples(args.rows, args.vocab)
    require(not set(m[:, 0].tolist()) & set(dev[:, 0].tolist()), "Repeated game")
    args.out.mkdir(mode=0o700, exist_ok=True)
    script = Path(__file__)
    plan = dict(rows=digest(args.rows), base=digest(args.bases), cross=digest(args.cross / "ready.json"),
                code=[digest(script.with_name(n+".py")) for n in
                      ["forecast_folds", "response_calibration", "score_responses"]],
                seeds=list(SEEDS), controls=[digest(args.controls / f"pool-{s}" / "expert.safetensors")
                                              for s in SEEDS], credit=0)
    write(args.out / "plan.json", plan)
    coefficients = crossfit(args, m, x)
    write(args.out / "model.json", coefficients)
    if args.operation == "fit":
        return
    study = []
    for seed in SEEDS:
        model = read_model(args.controls / f"pool-{seed}", seed, len(m))
        study.append(assess(coefficients, model, dev, vx))
    report = compare(study)
    histograms = [{k: v[1] for k,v in item.items()} for item in study]
    write(args.out / "result.json", dict(plan=digest(args.out / "plan.json"), model=digest(args.out / "model.json"),
                                        histograms=histograms, credit=0, **report))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("operation", choices=("fit", "score"))
    for key in ("rows", "vocab", "bases", "cross", "controls", "out"):
        p.add_argument(key, type=Path)
    main(p.parse_args())
