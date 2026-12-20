"""Resumable PPO segments. State is data-only and never loaded by the browser."""
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file


def validate(args):
    span = args.segment
    if min(span, args.game_goal, args.stop_after) < 0:
        raise ValueError("Negative training limit")
    if not span:
        if args.game_goal or args.resume or args.stop_after:
            raise ValueError("Use --segment with --resume, --stop-after or --game-goal")
        return
    if any(v < 1 for v in [args.batch, args.horizon, args.epochs, args.minibatch,
                           args.freeze, args.report, args.save, args.updates]):
        raise ValueError("Segmented training requires positive intervals and batch sizes")
    if span % args.report or span % args.save:
        raise ValueError("Use a segment divisible by report and save intervals")
    if args.stop_after and (args.stop_after % span or args.stop_after > args.updates):
        raise ValueError("Stop at a full segment boundary within the training schedule")


def segment_seed(seed, start):
    # Keep the first segment identical to the ordinary training pipeline.
    # Later segments use independent seeds, regardless of process restarts.
    if start == 0:
        return seed
    digest = sha256(f"battle-training/v1/{seed}/{start}".encode()).digest()
    return int.from_bytes(digest[:8], "little") >> 1


def fingerprint(args, revision, runtime):
    def digest(path):
        return sha256(Path(path).read_bytes()).hexdigest() if path else None
    config = {k: v for k, v in vars(args).items()
              if k not in ("out", "resume", "stop_after", "game_goal")}
    for key in ("ou_pool", "ou_dev", "init"):
        config[key] = digest(config[key])
    config["population"] = [digest(path) for path in (args.population or [])]
    sources = {name: digest(Path(__file__).with_name(name)) for name in
               ("train.py", "segments.py", "population.py", "network.py", "lanes.py")}
    header = dict(version=1, revision=revision, settings=config, sources=sources,
                  torch=str(torch.__version__), numpy=np.__version__, runtime=digest(runtime))
    header["sha256"] = sha256(json.dumps(header, sort_keys=True).encode()).hexdigest()
    return header


def save_state(path, signature, counters, models, optimizer):
    # Keep the actor, value, auxiliary head, rolling rival and Adam moments
    # in a single atomic file. The permanent opponents are digest-pinned inputs.
    tensors = {}
    for name, module in models.items():
        if module is not None:
            for key, x in module.state_dict().items():
                tensors[name + "." + key] = x.detach().cpu().contiguous()
    adam = optimizer.state_dict()
    for i, state in adam["state"].items():
        for key, x in state.items():
            tensors[f"adam.{i}.{key}"] = x.detach().cpu().contiguous()
    meta = {"signature": signature, "counters": json.dumps(counters, allow_nan=False),
            "param_groups": json.dumps(adam["param_groups"], allow_nan=False)}
    tmp = path.with_suffix(".tmp")
    save_file(tensors, tmp, metadata=meta)
    tmp.replace(path)


def restore(path, signature, models, optimizer, args, seat_count):
    with safe_open(path, framework="pt", device="cpu") as f:
        meta = f.metadata()
    if not meta or meta.get("signature") != signature:
        raise ValueError("Changed training inputs, software or schedule")
    progress = json.loads(meta["counters"])
    for key in ("update", "games", "cuts", "samples", "unfinished"):
        if type(progress[key]) is not int or progress[key] < 0:
            raise ValueError("Invalid progress")
    update = progress["update"]
    if (not update or update % args.segment or update >= args.updates or
            progress["samples"] != update * args.horizon * seat_count or
            progress["cuts"] > progress["games"] or
            progress["games"] > update * args.horizon * args.batch or
            progress["unfinished"] > (update // args.segment) * args.batch):
        raise ValueError("Inconsistent progress or completed schedule")
    if ((args.stop_after and update >= args.stop_after) or
            (args.game_goal and progress["games"] - progress["cuts"] >= args.game_goal)):
        raise ValueError("Stop condition already reached")
    tensors = load_file(path)
    if any(not x.isfinite().all().item() for x in tensors.values()):
        raise ValueError("Nonfinite training state")
    for name, module in models.items():
        if module is not None:
            module.load_state_dict({k: tensors.pop(name + "." + k) for k in module.state_dict()})
    groups = json.loads(meta["param_groups"])
    expected = optimizer.state_dict()["param_groups"]
    if len(groups) != 1 or groups[0]["params"] != expected[0]["params"]:
        raise ValueError("Different optimizer parameters")
    # Preserve current Adam defaults and the scheduled learning rate.
    groups[0]["betas"] = tuple(groups[0]["betas"])
    for key, value in expected[0].items():
        if key != "lr" and value != groups[0][key]:
            raise ValueError("Changed optimizer settings")
    state = {}
    for i, param in zip(groups[0]["params"], optimizer.param_groups[0]["params"]):
        state[i] = {key: tensors.pop(f"adam.{i}.{key}") for key in ("step", "exp_avg", "exp_avg_sq")}
        for key in ("exp_avg", "exp_avg_sq"):
            if state[i][key].shape != param.shape or state[i][key].dtype != param.dtype:
                raise ValueError("Inconsistent optimizer moment")
    if tensors:
        raise ValueError("Unexpected training tensors")
    optimizer.load_state_dict({"state": state, "param_groups": groups})
    return progress
