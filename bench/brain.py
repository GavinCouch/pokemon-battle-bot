"""Evaluate Showdown Brain's published singles self-play configuration offline."""
from pathlib import Path
import sys

import numpy as np

from pipe import project, serve
from poke_env_bot import EnvBot

root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root / 'src'))
from sb.agent import VsAgent


class Checked(VsAgent):
    # The upstream player catches individual prediction errors. Count them
    # independently so a broken model cannot masquerade as a real opponent.
    def evaluate(self, fn, *args, **kwargs):
        self.calls += 1
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            self.failures.append(type(exc).__name__)
            raise

    def _ev_move(self, *args, **kwargs):
        return self.evaluate(super()._ev_move, *args, **kwargs)

    def _ev_switch(self, *args, **kwargs):
        return self.evaluate(super()._ev_switch, *args, **kwargs)


class Brain(EnvBot):
    def make_player(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        np.random.seed(int(game["seed"][-8:], 16))
        # Same model and feature set as scripts/selfplay.py. The upstream
        # player falls back to a uniform opponent prior if pi2 is absent.
        return Checked(battle_format=game["format"], start_listening=False,
                       brain={"model": "v2_model.txt", "featurizer": "v2", "pi2": True})

    def decide(self, message):
        req = self.update(message)
        if len(message["legal"]) == 1:
            return {"action": message["legal"][0]}
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        self.player.calls, self.player.failures = 0, []
        order = self.player.choose_move(self.battle)
        if self.player.calls <= len(self.player.failures):
            raise ValueError(f"No successful evaluations, errors {self.player.failures}")
        return {**project(order.message, req, message["legal"]), "pi2": self.player.pi2 is not None,
                "evaluations": self.player.calls, "errors": self.player.failures}


if __name__ == "__main__":
    serve(Brain)
