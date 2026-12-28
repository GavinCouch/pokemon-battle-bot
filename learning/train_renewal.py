"""One-generation teacher experiment. Use only audited, local training partitions."""

import argparse
from dataclasses import asdict
from pathlib import Path
import time

import numpy as np
import torch
from safetensors.torch import load_file

from quality_data import SEEDS, digest
from quality_fit import Recipe, export, fit, metrics, stable, weighted_run
from renewal_data import NEW, factors, forecasts, read_split
from teacher import require, sha
from train_teacher import initial, check_native
from train_value import Value


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    for k in ("depth", "previous", "fits", "runs", "base", "native", "out"):
        parser.add_argument(k, type=Path)
    parser.add_argument("--teacher-sha", required=True)
    parser.add_argument("--offline-builds", nargs=2, type=Path, metavar=("OLD_DIST_SRC", "NEW_DIST_SRC"))
    parser.add_argument("--device", choices=("cpu", "mps"), default="cpu")
    return parser.parse_args()


def recipe(args, source):
    return dict(
        schema="ou-renewal-training-1",
        seeds=list(SEEDS),
        arms=list(NEW),
        source=source,
        credit=0,
        release=False,
        device=args.device,
        numpy=np.__version__,
        torch=str(torch.__version__),
        schedule=asdict(Recipe()),
        base=sha(args.base.read_bytes()),
        native=sha(args.native.read_bytes()),
        proposal=sha((args.runs.parent / "full.json").read_bytes()),
        code={
            p: sha(Path(__file__).with_name(p + ".py").read_bytes())
            for p in (
                "teacher",
                "train_value",
                "quality_data",
                "quality_fit",
                "train_teacher",
                "quality_confirmation",
                "renewal_data",
                "train_renewal",
                "assess_renewal",
            )
        },
    )


@torch.no_grad()
def priorities(data, anchor_file, seed, observations, parent_games):
    anchor = Value(192)
    anchor.load_state_dict(load_file(anchor_file))
    anchor.eval()
    positions = torch.from_numpy(data.board.copy())
    p = torch.cat([(2 * anchor(chunk)).sigmoid() for chunk in positions.split(2048)]).numpy()
    observed, votes = observations
    weights = factors(data.ids, votes, observed, p, seed)
    stats = {}
    for label, idx in [("parent", data.ids < parent_games), ("fresh", data.ids >= parent_games)]:
        use = idx & (votes > 0)
        require(bool(use.any()), "No eligible choices")
        stats[label] = dict(
            states=int(idx.sum()),
            eligible=int(use.sum()),
            meanAbsoluteDifference=float(np.abs(p[use] - observed[use]).mean()),
            extrema=[float(f(weights["emphasis"][use])) for f in (np.min, np.max)],
        )
    return weights, dict(
        anchor=sha(anchor_file.read_bytes()),
        forecasts=sha(p.tobytes()),
        data=stats,
        weights={k: sha(v.tobytes()) for k, v in weights.items()},
    )


def streams(args, data):
    return forecasts(
        data,
        [
            args.previous / "train",
            args.depth / "ordinary",
            args.depth / "deliberate",
            args.runs / "renewed",
            args.runs / "extra",
        ],
    )


def train(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True, warn_only=True)
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(not (args.out / "assessment.json").exists(), "Study already assessed")
    arms, selection, parents, meta, _, _ = read_split(args)
    plan = recipe(args, meta)
    stable(args.out / "config.json", plan)
    broad = arms["broad"]
    observations = streams(args, broad)
    reports = []
    schedule = Recipe()
    for seed in SEEDS:
        weights, diagnostic = priorities(broad, parents[seed], seed, observations, meta["parent"]["games"])
        stable(args.out / (str(seed) + "-priority.json"), diagnostic)
        for arm in NEW:
            start = time.perf_counter()
            data = arms[arm]
            folder = args.out / str(seed) / arm
            key = digest([plan, seed, arm])
            factor = weights.get(arm)
            run = weighted_run(key, data.ids, factor)
            torch.manual_seed(seed)
            model = initial(args.base, 192)
            history, best, parent = fit(
                folder, key, data, selection, seed, schedule, args.device, model, factors=factor
            )
            file = export(folder, run, best, data, plan["base"])
            fitted = Value(192)
            fitted.load_state_dict(best)
            validation, _ = metrics(fitted, selection)
            training, _ = metrics(fitted, data)
            curve = [h["game_brier"] for h in history]
            require(
                len(curve) == schedule.epochs and abs(validation["game_brier"] - min(curve)) < 1e-6,
                "Invalid validation minimum",
            )
            record = dict(
                seed=seed,
                arm=arm,
                run=run,
                last=parent,
                epoch=int(np.argmin(curve)) + 1,
                updates=schedule.epochs * schedule.steps,
                positions=schedule.epochs * schedule.steps * schedule.batch,
                native=check_native(args.native, file, selection, 192),
                model=sha(file.read_bytes()),
                history=history,
                training=training,
                validation=validation,
                gap=validation["game_brier"] - training["game_brier"],
                lateChange=curve[-1] - min(curve),
            )
            require(record["native"]["max_error"] < 5e-6, "Validation export changed")
            stable(folder / "selected.json", record)
            reports.append(dict(arm=arm, seed=seed, model=record["model"], receipt=digest(record)))
            print(
                seed,
                arm,
                "epoch",
                record["epoch"],
                "error",
                validation["game_brier"],
                "last minus best",
                record["lateChange"],
                "seconds",
                round(time.perf_counter() - start, 2),
                flush=True,
            )
    stable(args.out / "frozen.json", dict(plan=digest(plan), models=reports, credit=0, release=False))


if __name__ == "__main__":
    train(arguments())
