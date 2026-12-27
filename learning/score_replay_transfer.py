"""Report the locked public forecasts once on the disjoint rating-band sample."""

import argparse
import json
from pathlib import Path

import numpy as np
from safetensors.torch import load_file
import torch

from condition_move import evidence, metrics, rebalance
from expert_controls import interval, require, SEEDS, write
from expert_model import Expert, forecast, dataset
from expert_replays import digest
from export_pairs import verify, VERSION


def load_evaluation(folder):
    path = folder / "observations.bin"
    info = json.loads((folder / "inputs.json").read_text())
    require(
        info.get("scope") == "evaluation-only"
        and info.get("version") == "transfer-v1"
        and info["rows"] == digest(path)
        and info["stats"]["counts"][:2] == [[0] * 6, [0] * 6]
        and info["counts"]["ou"] == 466408
        and info["league"] == 0,
        "Use only the sealed adjacent-band study",
    )
    v, vx = dataset(path, 2)
    require(
        len(v) == info["stats"]["rows"]
        and torch.unique(v[:, 0]).numel() == info["games"]
        and path.stat().st_size == 4 * len(v) * (v.shape[1] + vx.shape[1]),
        "Mixed or partial input",
    )
    return info, v, vx


def control(folder, key, seed):
    path = folder / f"{key}-{seed}" / "expert.safetensors"
    data = json.loads(path.with_name("sealed.json").read_text())
    require(
        data["arm"] == key and data["seed"] == seed and data["weights"] == digest(path),
        "Frozen control changed",
    )
    model = Expert(tactical=True, mechanics=True)
    model.load_state_dict(load_file(path))
    return model, path


def load_pair_data(path, reference):
    loaded = load_file(path)
    table = loaded.pop("move_pairs")
    require(
        loaded.keys() == reference.keys()
        and all(torch.equal(v, reference[k]) for k, v in loaded.items()),
        "Trained model changed",
    )
    weights = {}
    for species, known, move, delta in table.tolist():
        row = weights.setdefault((int(species), int(known)), {})
        require(int(move) not in row, "Repeated conditional")
        row[int(move)] = delta
    return weights


def paired(samples):
    out = {}
    for name in ("full", "pool", "broad"):
        out[name] = {}
        for k in samples[name][0]:
            ref, a = [np.stack([seed[k] for seed in samples[x]]) for x in ("pool", name)]
            if name == "full" and k in ("switch", "revealed"):
                np.testing.assert_allclose(a, ref, atol=1e-10, rtol=0.0)
            require(
                a.shape[0] == 3 and a.shape[1] >= 1 and np.isfinite(a).all(), "Unscored comparison"
            )
            out[name][k] = dict(
                mean=float(a.mean()),
                games=a.shape[1],
                seedDelta=(a - ref).mean(1).tolist(),
                **interval(a.mean(0), ref.mean(0)),
            )
    return out


def measure(args, v, vx):
    params = json.loads((args.alternate / "verified.json").read_text())
    require(
        params["schema"] == VERSION and params["native"] == digest(args.native),
        "Different conditional reference",
    )
    model_summaries = []
    samples = {k: [] for k in ("full", "pool", "broad")}
    for seed in SEEDS:
        model, control_file = control(args.baseline, "pool", seed)
        baseline, earlier = control(args.baseline, "broad", seed)
        path = args.alternate / f"full-{seed}.safetensors"
        seal = next(s for s in params["models"] if s["seed"] == seed and s["arm"] == "full")
        require(
            seal["sha256"] == digest(path)
            and seal["parent"] == digest(control_file)
            and seal["weight"] == 1.0,
            "Conditional forecast changed",
        )
        weights = load_pair_data(path, model.state_dict())
        known, changes = evidence(weights, vx)
        q, m, d, f = [a.double() for a in forecast(model, vx)]
        shifted = rebalance(m, known, changes, 1.0)
        before = [a.double() for a in forecast(baseline, vx)]
        for name, file, logits in (
            ("broad", earlier, before),
            ("pool", control_file, (q, m, d, f)),
            ("full", path, (q, shifted, d, f)),
        ):
            parity = verify(args.native, file, vx, logits)
            samples[name].append(metrics(logits, v, known))
            model_summaries.append(dict(arm=name, seed=seed, sha256=digest(file), native=parity))
    new = (v[:, 6] != 2) & ~known[torch.arange(len(v)), v[:, 7]]
    return dict(
        compared=model_summaries,
        new=int(new.sum()),
        informed=int((new & known.any(1)).sum()),
        comparisons=paired(samples),
        league=0,
    )


def run(args):
    require(not args.report.exists(), "Do not overwrite an evaluation")
    torch.set_num_threads(2)
    info, v, vx = load_evaluation(args.folder)
    result = measure(args, v, vx)
    body = dict(info=info, study=digest(Path(__file__)), **result)
    write(args.report, body)
    print(info["games"], len(v), result["informed"], "eligible")
    for name, rows in result["comparisons"].items():
        print(name, rows["joint"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ("folder", "baseline", "alternate", "native", "report"):
        parser.add_argument(key, type=Path)
    run(parser.parse_args())
