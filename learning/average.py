"""Average neighboring checkpoints from a single run, then test in full games."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

from safetensors import safe_open
from safetensors.torch import load_file, save_file
import torch

from network import Policy
from train import REVISION


def average(paths, out):
    if len(paths) < 2 or len(set(map(Path.resolve, paths))) != len(paths):
        raise ValueError("Provide at least two distinct checkpoints")
    previous = None
    hashes = []
    state = {}
    for i, path in enumerate(paths):
        with safe_open(path, framework="pt") as f:
            meta = f.metadata()
        if (meta["format"] != "gen9randombattle" or meta["revision"] != REVISION
                or meta["architecture"] != "shared-v2"):
            raise ValueError("Incompatible checkpoint")
        if previous:
            keys = ["seed", "width", "prior"]
            if any(previous[k] != meta[k] for k in keys) or int(meta["samples"]) <= int(previous["samples"]):
                raise ValueError("Pass the same training run in increasing order")
        params = load_file(path)
        if i and state.keys() != params.keys():
            raise ValueError("Parameter list changed")
        for name, x in params.items():
            if not torch.isfinite(x).all():
                raise ValueError("Non-finite parameters")
            if not i:
                state[name] = x.double()
            else:
                state[name].add_(x.double())
        previous = meta
        hashes.append(sha256(path.read_bytes()).hexdigest())
    combined = {k: (v / len(paths)).float() for k, v in state.items()}
    model = Policy(int(previous["width"]), float(previous["prior"]))
    model.load_state_dict(combined)
    if out.exists():
        raise FileExistsError(out)
    save_file(combined, out, metadata={**previous, "averaged": json.dumps(hashes)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="+", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    torch.set_num_threads(1)
    average(args.paths, args.out)
