"""Run the public FutureSightBot's local search with fixed, offline priors."""

import hashlib
import json
import logging
import os
from pathlib import Path
import sys

from pipe import project, serve
from poke_env_bot import EnvBot

root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root))
os.environ.update(SERVER_MODE="local", POLICY_NET_ENABLED="false", PRIORS_FORMAT="gen9ou")
from bot import FutureSightBot
from smogon_priors import SmogonPriors

logging.disable(logging.CRITICAL)
# The public bot uses OU priors for Random Battle by default. Keep its
# exact schema. Resolve the files once and never refresh during a match.
data = {}
for name, expected in {
    "stats": "00827d46fb08c629c098cd09bf24beaab8ca7c01354572ba15d03b04d344f44a",
    "sets": "6b813ce879f6502f2617af3cda021302c726c2de597dae68425b6d02f69e5814",
}.items():
    raw = (root / ".cache" / f"gen9ou_{name}.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Unexpected Smogon " + name)
    data[name] = json.loads(raw)


def cached(self, url, data_type):
    if self.format_id != "gen9ou":
        raise ValueError("Unsupported format")
    return data[data_type]


SmogonPriors._fetch_json = cached


class Worker(EnvBot):
    def make_player(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        player = FutureSightBot(battle_format=game["format"], start_listening=False)
        engine = player.search_engine
        engine.max_time_ms = min(engine.max_time_ms, game["budgetMs"])
        original = engine.get_best_action

        def observed(*args, **kwargs):
            # The upstream bot catches search errors and substitutes a
            # random action. Do not accept a result from a crashed search.
            result = original(*args, **kwargs)
            self.ranked = len(result[1])
            self.default = result[0] is None
            return result

        engine.get_best_action = observed
        return player

    def decide(self, message):
        request = self.update(message)
        if request["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        self.ranked = None
        order = self.player.choose_move(self.battle)
        if self.ranked is None:
            raise RuntimeError("FutureSightBot search failed")
        response = project(order.message, request, message["legal"])
        response["ranked"] = self.ranked
        if self.default:
            response.update(fallback=True, reason="Upstream search returned no action")
        return response


if __name__ == "__main__":
    serve(Worker)
