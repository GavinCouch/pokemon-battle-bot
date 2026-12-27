"""Export the frozen responses for offline native play, then check every head."""

import argparse
import json
from pathlib import Path
import struct
import subprocess

import numpy as np
from safetensors.torch import load_file, save_file
import torch

from expert_controls import SEEDS, examples, require, write
from expert_model import forecast, MOVES, FAMILIES, PIN
from expert_replays import digest
from response_calibration import TASKS, tasks, distributions, estimates, observed
from score_responses import read_model, player


def encode(x, m):
    # Each player's timeline is contiguous. No current reply or label is
    # delivered to the observation routine before a forecast can be made.
    group, turn = player(m), m[:, 4].numpy()
    order = np.lexsort((turn, group))
    chunks = []
    last, prior = None, None
    for i in order:
        require(group[i] != last or turn[i] > prior, "Corrupt turn sequence")
        chunks.append(struct.pack("<B", int(group[i] != last)))
        chunks.append(x[i].numpy().astype("<f4", copy=False).tobytes())
        chunks.append(struct.pack("<BH", int(m[i, 6]), int(m[i, 7])))
        last, prior = group[i], turn[i]
    return b"".join(chunks), np.argsort(order)


def native(executable, model, data, reverse):
    raw = subprocess.run([executable, model, "--ordered"], input=data,
                         stdout=subprocess.PIPE, check=True).stdout
    logits = np.frombuffer(raw, "<f4").reshape(len(reverse), 3 + MOVES + 5 + FAMILIES)
    require(np.isfinite(logits).all(), "Invalid native output")
    return [part.softmax(1) for part in torch.from_numpy(logits[reverse]).double().split((3, MOVES, 5, FAMILIES), 1)]


def convert(fit, old, mode, dest):
    model = load_file(old)
    if mode != "raw":
        for key in ["coef", "mean", "scale", "prior"]:
            def values(task):
                if key == "prior":
                    return fit[task][key]
                return fit[task]["context"]["coefficients" if key == "coef" else key]
            model["response." + key] = torch.tensor([values(k) for k in TASKS], dtype=torch.float32)
    version = {"raw": "ou-public-v3", "context": "ou-public-v6", "online": "ou-public-v6-history"}[mode]
    save_file(model, dest, metadata=dict(revision=PIN, format="gen9ou", architecture=version))


def compare(executable, folder, fit, original, m, x, seed):
    model = read_model(folder, seed)
    logits = forecast(model, x)
    probs = {}
    for key, task in tasks(x, *logits[:2]).items():
        y, mask = observed(key, m, x)
        probs[key] = estimates(fit[key], task, y, mask, player(m), m[:, 4].numpy())
    data, inverse = encode(x, m)
    rows = []
    for mode in ("raw", "context", "online"):
        path = original / f"{mode}-{seed}.safetensors"
        require(not path.exists(), "Retain prior export")
        convert(fit, folder / "expert.safetensors", mode, path)
        ref = distributions(x, logits, {k: v[mode] for k, v in probs.items()})
        ref = (*ref, logits[3].double().softmax(1))
        actual = native(executable, path, data, inverse)
        error = [float((a-b).abs().max()) for a,b in zip(ref, actual, strict=True)]
        disagreements = [int((a.argmax(1) != b.argmax(1)).sum()) for a,b in zip(ref, actual, strict=True)]
        row = dict(seed=seed, arm=mode, rows=len(x), changedTop=disagreements, maximum=error, model=digest(path))
        print(seed, mode, error, disagreements, flush=True)
        write(path.with_suffix(".json"), row)
        require(max(error) < 1e-5 and not any(disagreements), "Failed native parity")
        rows.append(row)
    return rows


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    _, _, dev, x = examples(args.rows, args.vocab)
    plan = json.loads((args.fit / "plan.json").read_bytes())
    result = json.loads((args.fit / "result.json").read_bytes())
    model = args.fit / "model.json"
    require(result["primary"] and result["credit"] == 0 and result["model"] == digest(model)
            and result["plan"] == digest(args.fit / "plan.json")
            and plan["rows"] == digest(args.rows) and plan["seeds"] == list(SEEDS), "Missing primary gate")
    args.out.mkdir(mode=0o700, exist_ok=False)
    fit = json.loads(model.read_bytes())
    checks = []
    for seed, expected in zip(SEEDS, plan["controls"], strict=True):
        folder = args.controls / f"pool-{seed}"
        require(digest(folder / "expert.safetensors") == expected, "Wrong original model")
        checks.extend(compare(args.native, folder, fit, args.out, dev, x, seed))
    write(args.out / "verified.json", dict(credit=0, native=digest(args.native), fit=digest(model), checks=checks))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("rows", "vocab", "controls", "fit", "native", "out"):
        parser.add_argument(name, type=Path)
    main(parser.parse_args())
