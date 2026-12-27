"""Hold learned parameters fixed while measuring an alternate move prior."""

import argparse
import json
from pathlib import Path

import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file

from check_expert import parity
from expert_controls import SEEDS, examples, require, write
from expert_model import Expert, forecast, PIN, MECHANICS
from expert_replays import digest
from expert_support import ARMS, available, reports, tables


def verify_replacement(before, after, prior):
    require(before.keys() == after.keys() and "prior" in before, "Different tensor keys")
    for name, value in before.items():
        expected = prior if name == "prior" else value
        require(
            expected.dtype == after[name].dtype and torch.equal(expected, after[name]),
            "Unapproved change to " + name,
        )


def run(args):
    torch.set_num_threads(2)
    meta, x, v, vx = examples(args.rows, args.vocab)
    priors = tables(meta, x, available(args.pool))
    # Both the position-filter and move-pool studies fitted broad controls.
    source = json.loads((args.controls / "plan.json").read_text())
    inputs = source.get("inputs", {})
    require(
        source.get("training") == digest(args.rows) or inputs.get("rows") == digest(args.rows),
        "Wrong control data",
    )
    require(
        source.get("vocabulary") == digest(args.vocab) or inputs.get("vocab") == digest(args.vocab),
        "Wrong control vocabulary",
    )
    require(args.out.resolve() != args.controls.resolve(), "Choose a separate output directory")
    args.out.mkdir(exist_ok=True, parents=True, mode=0o700)
    plan = dict(
        inputs={k: digest(getattr(args, k)) for k in ["rows", "vocab", "native", "pool"]},
        controls=digest(args.controls / "plan.json"),
        seeds=list(SEEDS),
        arms=list(ARMS),
        version=digest(Path(__file__)),
        trained=False,
    )
    write(args.out / "plan.json", plan)
    for seed in SEEDS:
        origin = args.controls / ("broad-" + str(seed))
        weights = origin / "expert.safetensors"
        info = json.loads((origin / "sealed.json").read_text())
        require(
            info["arm"] == "broad" and info["seed"] == seed and info["weights"] == digest(weights),
            "Control checkpoint changed",
        )
        with safe_open(weights, framework="pt") as reader:
            header = reader.metadata()
        require(
            header == dict(format="gen9ou", revision=PIN, architecture=MECHANICS),
            "Unexpected forecast architecture",
        )
        original = load_file(weights)
        verify_replacement(original, original, priors["broad"])
        for name, prior in priors.items():
            folder = args.out / (name + "-" + str(seed))
            folder.mkdir(exist_ok=True, mode=0o700)
            target = folder / "expert.safetensors"
            if not target.exists():
                save_file(dict(original, prior=prior), target, metadata=header)
            loaded = load_file(target)
            verify_replacement(original, loaded, prior)
            model = Expert(tactical=True, mechanics=True)
            model.load_state_dict(loaded)
            check = parity(args.native, target, vx, forecast(model, vx))
            write(
                folder / "sealed.json",
                dict(
                    arm=name,
                    seed=seed,
                    weights=digest(target),
                    parent=info["weights"],
                    native=check,
                ),
            )
    reports(args, v, vx)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ["rows", "vocab", "pool", "native", "controls", "out"]:
        parser.add_argument(key, type=Path)
    run(parser.parse_args())
