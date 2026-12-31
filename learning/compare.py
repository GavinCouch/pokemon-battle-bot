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
from train import REVISION, Rollouts, unpack, tensor, terminal_scores, pool_with_format


def load(path, device, fmt="gen9randombattle"):
    with safe_open(path, framework="pt") as f:
        meta = f.metadata()
    allowed = {"gen9randombattle", "gen9ou", fmt} if fmt != "gen9randombattle" else {"gen9randombattle"}
    if (meta["revision"] != REVISION or meta["format"] not in allowed
            or meta["architecture"] != "shared-v2"):
        raise ValueError("Incompatible policy")
    model = Policy(int(meta["width"]), float(meta["prior"]))
    model.load_state_dict(load_file(path))
    return model.to(device).eval()


@torch.inference_mode()
def play(agents, seed, n, threads, device, teams=None, fmt=None):
    env = Rollouts(n, threads, "self", seed, 200, teams, fmt)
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
        params = (args.seed + offset, size, args.threads, args.device, args.teams, args.fmt)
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
    parser.add_argument("--dev")
    args = parser.parse_args()
    args.teams, fmt = pool_with_format(args.dev or args.ou_dev, "dev")
    args.fmt = fmt or "gen9randombattle"
    torch.set_num_threads(2)
    reference = load(args.reference, args.device, args.fmt)
    for candidate in args.candidates:
        start = time.perf_counter()
        result = compare(load(candidate, args.device, args.fmt), reference, args)
        print(json.dumps({"candidate": str(candidate), "reference": str(args.reference),
                          "seconds": time.perf_counter() - start, **result}), flush=True)
