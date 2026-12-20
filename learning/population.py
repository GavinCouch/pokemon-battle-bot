"""Frozen OU rivals for the designated one-sided training slots."""
from hashlib import sha256
from pathlib import Path

import torch
from safetensors import safe_open
from safetensors.torch import load_file

from network import Policy


class Population:
    def __init__(self, paths, current, seats, device, revision):
        if len(paths) < 2 or seats < len(paths) + 1:
            raise ValueError("Need at least two archived policies and one current rival")
        self.lineup = []
        self.agents = []
        seen = set()
        for path in paths:
            digest = sha256(Path(path).read_bytes()).hexdigest()
            if digest in seen:
                raise ValueError("Duplicate population checkpoint")
            seen.add(digest)
            with safe_open(path, framework="pt") as f:
                meta = f.metadata()
            if (meta["format"], meta["revision"], meta["architecture"]) != ("gen9ou", revision, "shared-v2"):
                raise ValueError("Incompatible OU rival")
            model = Policy(int(meta["width"]), float(meta["prior"]))
            model.load_state_dict(load_file(path))
            model = model.eval().to(device).requires_grad_(False)
            self.agents.append(model)
            self.lineup.append(dict(name=Path(path).name, games=int(meta["games"]), sha256=digest))
        self.agents.append(current)
        self.lineup.append(dict(name="rolling"))
        # Partition by vector slot. Historical opponents are immutable;
        # only the last group receives the scheduled frozen-policy refresh.
        self.slices = []
        for i in range(len(self.agents)):
            a, b = (seats * j // len(self.agents) for j in (i, i + 1))
            self.slices.append(slice(a, b))
            self.lineup[i].update(start=a, stop=b)
        self.seats = seats

    @torch.no_grad()
    def logits(self, board, legal):
        if len(board) != self.seats or len(legal) != self.seats:
            raise ValueError("Missing rival information")
        # All rows come from rivals' player views. No training-side
        # observations, gradients or action labels enter this method.
        return torch.cat([model(board[slots], legal[slots])[0]
                          for model, slots in zip(self.agents, self.slices)], dim=0)
