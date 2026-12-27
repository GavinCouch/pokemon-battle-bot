"""Package sparse, training-only co-observation evidence and verify full logits."""

import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file

from condition_move import ARMS, count_pairs, lift, evidence, rebalance
from expert_controls import SEEDS, examples, require, write
from expert_model import Expert, forecast, PIN, MECHANICS
from expert_replays import digest

VERSION = "ou-public-v4"


def pack(factors, scale):
    require(-1 <= scale <= 1 and scale != 0.0, "Invalid influence")
    rows = [
        [s, a, b, scale * table[b]]
        for (s, a), table in sorted(factors.items())
        for b in sorted(table)
        if table[b] != 0.0
    ]
    result = torch.tensor(rows, dtype=torch.float32)
    require(
        result.ndim == 2 and result.shape[1] == 4 and torch.isfinite(result).all(), "Bad pair data"
    )
    return result


def verify(binary, weights, vx, reference):
    top = np.cumsum([0] + [h.shape[1] for h in reference])
    expected = torch.cat(reference, dim=1).numpy()
    raw = subprocess.run(
        [binary, weights],
        input=vx.numpy().astype("<f4").tobytes(),
        stdout=subprocess.PIPE,
        check=True,
    )
    native = np.frombuffer(raw.stdout, dtype="<f4").reshape(expected.shape)
    require(np.isfinite(native).all(), "Invalid native forecast")
    np.testing.assert_allclose(native, expected, atol=1e-4, rtol=0)
    for a, b in zip(top, top[1:]):
        np.testing.assert_array_equal(native[:, a:b].argmax(1), expected[:, a:b].argmax(1))
    return dict(rows=len(native), maximum=float(np.abs(native - expected).max()))


def run(args):
    torch.set_num_threads(2)
    meta, x, v, vx = examples(args.rows, args.vocab)
    require(not set(meta[:, 0].tolist()) & set(v[:, 0].tolist()), "Training and validation overlap")
    factors = lift(count_pairs(meta, x))
    known, changes = evidence(factors, vx)
    study = json.loads(args.results.read_text())
    require(
        study["arms"] == ARMS
        and study["rows"] == digest(args.rows)
        and study["vocabulary"] == digest(args.vocab)
        and tuple(study["seeds"]) == SEEDS,
        "Changed study",
    )
    args.out.mkdir(parents=True, exist_ok=False, mode=0o700)
    provenance = dict(
        study=digest(args.results), native=digest(args.native), schema=VERSION, models=[], league=0
    )
    for i, seed in enumerate(SEEDS):
        file = args.source / f"pool-{seed}" / "expert.safetensors"
        check = digest(file)
        require(check == study["checkpoints"][i], "Modified training checkpoint")
        with safe_open(file, framework="pt") as f:
            header = f.metadata()
        require(
            header.get("architecture") == MECHANICS
            and header.get("revision") == PIN
            and header.get("format") == "gen9ou",
            "Unexpected architecture",
        )
        original = load_file(file)
        model = Expert(tactical=True, mechanics=True)
        model.load_state_dict(original)
        k, m, d, f = forecast(model, vx)
        for arm, amount in ARMS.items():
            path = file
            if amount:
                path = args.out / f"{arm}-{seed}.safetensors"
                pairs = pack(factors, amount)
                save_file(
                    dict(original, move_pairs=pairs),
                    path,
                    metadata=dict(header, architecture=VERSION, parent=check),
                )
                loaded = load_file(path)
                require(
                    torch.equal(loaded.pop("move_pairs"), pairs)
                    and loaded.keys() == original.keys()
                    and all(torch.equal(value, loaded[key]) for key, value in original.items()),
                    "Weights changed",
                )
            move = rebalance(m.double(), known, changes, amount)
            parity = verify(args.native, path, vx, (k, move, d, f))
            record = dict(
                seed=seed, arm=arm, weight=amount, parent=check, sha256=digest(path), parity=parity
            )
            provenance["models"].append(record)
            print(seed, arm, parity, flush=True)
    write(args.out / "verified.json", provenance)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for k in ("rows", "vocab", "source", "results", "native", "out"):
        p.add_argument(k, type=Path)
    run(p.parse_args())
