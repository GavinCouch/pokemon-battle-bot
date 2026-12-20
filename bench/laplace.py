"""Run the stock Laplace decision loop on our local, private channel."""

import hashlib
from pathlib import Path
import sys

import numpy as np
import torch

from pipe import project, serve
from poke_env_bot import EnvBot

root = Path(sys.argv[1]).resolve()
if not (root / "server/data/random-battles/gen9/sets.json").is_file():
    raise FileNotFoundError("Copy the pinned Showdown sets into the Laplace checkout first")
sys.path.insert(0, str(root / "src"))
modern = (root / "src/laplace/agent/engine_search.py").is_file()
if modern:
    from laplace.agent.engine_search import EnginePlayer
    from laplace.value.net import ValueNet
else:
    from engine_search import EnginePlayer
    from train_value import ValueNet


def weights():
    # Identical v5 weights to src/ladder.py, with restricted PyTorch loading.
    path = root / "models/value_net.pt"
    if hashlib.sha256(path.read_bytes()).hexdigest() != (
        "502a47a59a6f87786c56b835e972828bc8cbab8e75028b5ddf90b49b8b5d2861"
    ):
        raise ValueError("Unexpected Laplace value model")
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    net = ValueNet(checkpoint["n_in"], hidden=tuple(checkpoint["hidden"]),
                   dropout=checkpoint["dropout"])
    net.load_state_dict(checkpoint["state_dict"])
    torch.set_num_threads(1)
    return net.eval()


net = weights()


class Laplace(EnvBot):
    def make_player(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        np.random.seed(int(game["seed"][-8:], 16))
        # Serial worlds, one CPU, leave time for conversion and reranking.
        span = max(1, game["budgetMs"] - 26)
        worlds = min(8, max(1, span // 12))
        player = EnginePlayer(
            battle_format=game["format"], start_listening=False,
            threads=1, n_determinizations=worlds, search_time_ms=span // worlds,
            value_boost_margin=0, robust_vote=False, mix_root=True, mix_frac=0.9,
            **({"adaptive_search": True, "parallel_worlds": False} if modern else {}),
        )
        player._value_model = net
        self.policy = None
        if len(sys.argv) > 2:
            from japlace_policy import Policy
            self.policy = Policy(player, sys.argv[2])
        return player

    def decide(self, message):
        events = message["events"][self.seen:]
        req = self.update(message)
        updates = [s.split("|") for s in events]
        self.player._scan_speed_evidence(self.battle, updates)
        if modern:
            self.player._scan_item_evidence(self.battle, updates)
        if self.policy:
            self.policy.update(self.battle, updates)
        if len(message["legal"]) == 1:
            return {"action": message["legal"][0]}
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        diag = self.player.diag.copy()
        order = self.player.choose_move(self.battle)
        counts = self.player.diag
        answer = project(order.message, req, message["legal"])
        if self.policy:
            answer.update(self.policy.report(self.battle))
        return {**answer,
                "fallback": bool(answer.get("fallback")) or counts["fallback"] > diag["fallback"],
                "failedWorlds": counts["det_fail"] - diag["det_fail"],
                "worlds": counts["det_runs"] - diag["det_runs"]}


if __name__ == "__main__":
    serve(Laplace)
