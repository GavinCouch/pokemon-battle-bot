"""Fit marginal transition, terminal reward, value and policy with offline self-play."""
import argparse
import hashlib
import json
from pathlib import Path
import time
import numpy as np
import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file
from local_rollouts import Rollouts
from train import ROOT, REVISION, Policy, ou_pool, unpack, act
from dynamics import ACTIONS, DEPTH, Dynamics, objective, visible_rows

ACTOR = ROOT / "models" / "ou" / "policy.safetensors"


def load_policy():
    with safe_open(ACTOR, framework="pt") as file:
        meta = file.metadata()
        if not all(meta[k] == v for k, v in {"revision": REVISION, "format": "gen9ou",
                                           "architecture": "shared-v2", "width": "128"}.items()):
            raise ValueError("Expected matching Gen 9 OU actor")
    policy = Policy(128, float(meta["prior"]))
    policy.load_state_dict(load_file(ACTOR))
    return policy.eval()


class Stream:
    def __init__(self, args, policy, teams, seed):
        self.env = Rollouts(args.batch, args.threads, "self", seed, 180, teams)
        self.batch = unpack(self.env.reset(seed))
        self.rng = np.random.default_rng(seed)
        self.eye = torch.eye(ACTIONS)
        self.actor = policy
        self.games = self.cuts = self.samples = 0

    @torch.no_grad()
    def collect(self, length):
        entries, orders = [], []
        for i in range(length + 1):
            obs, mask, _, _, needs, _ = self.batch
            inputs = torch.from_numpy(obs)
            logits, value, _, context = self.actor(inputs, torch.from_numpy(mask), with_context=True)
            policy = torch.nn.functional.pad(logits.softmax(-1), (0, 1))
            policy[~needs] = self.eye[-1]
            entries.append((context, value, policy))
            if i == length:
                break
            actions = act(logits, self.rng)
            assert mask[np.arange(len(actions)), actions].all()
            selected = visible_rows(inputs)[torch.arange(len(actions)), torch.from_numpy(actions)]
            selected[~needs] = 0.
            encoded = self.eye[torch.from_numpy(np.where(needs, actions, ACTIONS - 1))]
            self.batch = unpack(self.env.step(actions))
            _, _, reward, end, *_ = self.batch
            self.games += int(np.count_nonzero(end))
            self.cuts += int(np.count_nonzero(end == 4))
            self.samples += len(actions)
            orders.append((encoded, selected, torch.from_numpy(reward.copy()),
                           torch.from_numpy((end != 0).repeat(2).astype(np.float32))))
        return [torch.stack(x) for x in (*zip(*entries), *zip(*orders))]


def train(args):
    if args.roll < DEPTH or min(args.batch, args.threads, args.iterations, args.save_every) < 1:
        raise ValueError("Invalid training limits")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    teams = ou_pool(args.pool, "train")
    dev = ou_pool(args.dev, "dev")
    if not set(teams).isdisjoint(dev):
        raise ValueError("Development overlap")
    actor = load_policy()
    sha = hashlib.sha256(ACTOR.read_bytes()).hexdigest()
    stream = Stream(args, actor, teams, args.seed)
    check = Stream(args, actor, dev, 76250521)
    held = check.collect(24)
    net = Dynamics()
    optimizer = torch.optim.AdamW(net.parameters(), lr=.0025)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=False)
    (out / "config.json").write_text(json.dumps(vars(args), indent=2) + "\n")
    start = time.monotonic()
    for i in range(1, args.iterations + 1):
        data = stream.collect(args.roll)
        for _ in range(3):
            optimizer.zero_grad(set_to_none=True)
            loss = objective(net, *data)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 1., error_if_nonfinite=True)
            optimizer.step()
        if i == 1 or i % 10 == 0 or i == args.iterations:
            with torch.no_grad():
                report = dict(iteration=i, games=stream.games, cuts=stream.cuts, samples=stream.samples,
                              loss=round(loss.item(), 5), dev=round(objective(net, *held).item(), 5),
                              seconds=round(time.monotonic() - start, 1))
            with (out / "progress.jsonl").open("a") as f:
                print(json.dumps(report), file=f)
            print(json.dumps(report), flush=True)
        if i % args.save_every == 0 or i == args.iterations:
            save_file(net.state_dict(), out / f"step-{i}.safetensors", metadata={
                "format": "gen9ou", "revision": REVISION, "architecture": "marginal-v1",
                "actor": sha, "games": str(stream.games), "cuts": str(stream.cuts),
                "samples": str(stream.samples), "seed": str(args.seed)})


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pool", required=True)
    p.add_argument("--dev", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--batch", type=int, default=128)
    p.add_argument("--roll", type=int, default=16)
    p.add_argument("--threads", type=int, default=1)
    p.add_argument("--seed", type=int, default=427528)
    p.add_argument("--iterations", type=int, default=500)
    p.add_argument("--save-every", type=int, default=100)
    train(p.parse_args())
