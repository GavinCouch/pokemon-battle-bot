"""Seat-swapped development comparisons in the fast simulator.

Confirm selected candidates in the separate Showdown benchmark runner.
"""

import argparse
import json
from pathlib import Path
import time

import numpy as np
from safetensors import safe_open
from safetensors.torch import load_file
import torch

from network import Policy
from train import REVISION, Rollouts, unpack, tensor, terminal_scores, ou_pool


def load(path, device, ou=False):
    with safe_open(path, framework="pt") as f:
        meta = f.metadata()
    if (meta["revision"] != REVISION or meta["format"] not in ({"gen9randombattle", "gen9ou"} if ou else {"gen9randombattle"})
            or meta["architecture"] not in ({"shared-v2", "ou-transformer-v1"}
               if meta["format"] == "gen9ou" else {"shared-v2"})):
        raise ValueError("Incompatible policy")
    model = Policy(int(meta["width"]), float(meta["prior"]),
                   attention=meta["architecture"] == "ou-transformer-v1")
    model.load_state_dict(load_file(path))
    return model.to(device).eval()


@torch.inference_mode()
def play(agents, seed, n, threads, device, teams=None):
    env = Rollouts(n, threads, "self", seed, 200, teams)
    obs, mask, *_ = unpack(env.reset(seed))
    remaining = np.ones(n, dtype=bool)
    scores = np.zeros(n)
    cuts = 0
    for _ in range(600):
        # Autoreset also fills slots that have already ended. Never count
        # those later games. Keep Metal shapes fixed to reuse compiled kernels.
        slots = np.arange(n) if device == "mps" else np.flatnonzero(remaining)
        actions = mask.argmax(1).astype(np.int64)
        for j, policy in enumerate(agents):
            rows = 2 * slots + j
            inputs = tensor(obs[rows], device)
            valid = tensor(mask[rows], device)
            actions[rows] = policy(inputs, valid)[0].argmax(1).cpu().numpy()
        obs, mask, _, end, _, winner = unpack(env.step(actions))
        done = remaining & (end != 0)
        scores[done] = terminal_scores(winner[done])
        cuts += np.count_nonzero(done & (end == 4))
        remaining &= ~done
        if not remaining.any():
            return scores, cuts
    raise RuntimeError("Unfinished games")


def compare(first, second, args):
    scores = []
    cuts = 0
    for offset in range(0, args.pairs, args.batch):
        size = min(args.batch, args.pairs - offset)
        params = (args.seed + offset, size, args.threads, args.device, args.teams)
        x, a = play([first, second], *params)
        y, b = play([second, first], *params)
        scores.append(np.column_stack([x, 1. - y]))
        cuts += a + b
    results = np.concatenate(scores)
    paired = results.mean(axis=1)
    rng = np.random.default_rng(50779)
    estimates = np.concatenate([rng.choice(paired, (100, len(paired))).mean(axis=1)
                                for _ in range(50)])
    return {"pairs": len(paired), "seed": args.seed, "cuts": int(cuts),
            "wins": int((results == 1).sum()), "losses": int((results == 0).sum()),
            "ties": int((results == 0.5).sum() - cuts), "score": paired.mean(),
            "score95": np.quantile(estimates, [0.025, 0.975]).tolist()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidates", nargs="+", type=Path)
    parser.add_argument("--pairs", type=int, default=2048)
    parser.add_argument("--seed", type=int, default=74510001)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--batch", type=int, default=1024)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--ou-dev")
    args = parser.parse_args()
    args.teams = ou_pool(args.ou_dev, "dev")
    torch.set_num_threads(2)
    reference = load(args.reference, args.device, bool(args.teams))
    for candidate in args.candidates:
        start = time.perf_counter()
        result = compare(load(candidate, args.device, bool(args.teams)), reference, args)
        print(json.dumps({"candidate": str(candidate), "reference": str(args.reference),
                          "seconds": time.perf_counter() - start, **result}), flush=True)
