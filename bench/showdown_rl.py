"""Local benchmark for ShowdownRL's search player and packaged BC fallback."""

import hashlib
import io
from pathlib import Path
import random
import sys
from types import SimpleNamespace
from zipfile import ZipFile

import numpy as np
import torch
from torch.nn import functional as F

from pipe import project, serve
from poke_env_bot import EnvBot

root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root))
from showdownrl import search
from showdownrl.smart_heuristic import SmartHeuristicsPlayer

if not search.ENGINE_AVAILABLE or not search.engine_is_gen9():
    raise RuntimeError("Build poke-engine with Gen 9 Terastallization enabled")


class Policy:
    """The published 273 → 512 → 256 → 26 ReLU policy, weights only.

    Avoid executing Stable Baselines' serialized Python objects. Search
    only calls these two methods if it needs the fallback distribution.
    """
    def __init__(self):
        path = root / 'models/real/best.zip'
        if hashlib.sha256(path.read_bytes()).hexdigest() != (
            '2fdff4c755b69a630dec1e346a67ee75cad1162ac871ad659c5a974db5953579'
        ):
            raise ValueError("Unexpected ShowdownRL checkpoint")
        with ZipFile(path) as f:
            self.params = torch.load(io.BytesIO(f.read("policy.pth")), weights_only=True, map_location="cpu")
        torch.set_num_threads(1)
        test = self.get_distribution(torch.zeros(1, 273), np.ones((1, 26), bool))
        if not torch.isfinite(test.distribution.probs).all():
            raise ValueError("Invalid fallback model")

    @staticmethod
    def obs_to_tensor(obs):
        return torch.as_tensor(obs, dtype=torch.float32).view(1, 273), False

    def get_distribution(self, obs, action_masks):
        x = obs
        for layer in ("mlp_extractor.policy_net.0", "mlp_extractor.policy_net.2", "action_net"):
            x = F.linear(x, self.params[layer + ".weight"], self.params[layer + ".bias"])
            if layer != "action_net":
                x = F.relu(x)
        logits = x.masked_fill(~torch.as_tensor(action_masks, dtype=torch.bool), -1e8)
        return SimpleNamespace(distribution=SimpleNamespace(probs=logits.softmax(-1)))


model = SimpleNamespace(policy=Policy())


class ShowdownRL(EnvBot):
    def make_player(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        self.random = random.Random(game["seed"])
        self.time_ms = max(1, (game["budgetMs"] - 26) // 4)
        # Uses the same poke-env parser as search and never starts a listener.
        return SmartHeuristicsPlayer(battle_format=game["format"], start_listening=False)

    def decide(self, message):
        req = self.update(message)
        if len(message["legal"]) == 1:
            return {"action": message["legal"][0]}
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        stats = search.SearchStats()
        order = search.search_policy(self.battle, model=model, n_samples=4,
                                     time_ms=self.time_ms, rng=self.random, stats=stats)
        answer = project(order.message, req, message["legal"])
        if stats.fallbacks:
            answer.update(fallback=True, reason="ShowdownRL search fallback")
        return dict(answer, worlds=stats.samples, failedWorlds=stats.engine_errors,
                    nodes=stats.iterations, unmapped=stats.unmapped_choices,
                    illegalSamples=stats.illegal_choices)


if __name__ == "__main__":
    serve(ShowdownRL)
