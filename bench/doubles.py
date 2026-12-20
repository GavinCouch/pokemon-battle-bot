"""Adapt public poke-env doubles players to two simultaneous local commands."""
from io import StringIO
import json
import logging
from pathlib import Path
import sys
from unittest.mock import patch

import numpy as np
from poke_env.battle import DoubleBattle
from poke_env.player import Player, SimpleHeuristicsPlayer

from pipe import choice, key, serve
from poke_env_bot import EnvBot


def translate(part, req, slot):
    command = part.strip().removeprefix("/choose ").removeprefix("/")
    if command.startswith("switch "):
        return choice(command, req)
    if not command.startswith("move "):
        return command
    _, name, *args = command.split()
    moves = req["active"][slot]["moves"]
    if not name.isdigit():
        index = next(i for i, move in enumerate(moves, 1) if key(move["id"]) == key(name))
        name = str(index)
    target = [f"{int(a):+d}" for a in args if a.lstrip("+-").isdigit()]
    # Only selectable targets take a slot number. The request is authoritative
    # for locked continuations and moves such as Curse on a non-Ghost.
    if moves[int(name) - 1].get("target") not in {
        "normal", "any", "adjacentAlly", "adjacentAllyOrSelf", "adjacentFoe"
    }:
        target = []
    flags = [a for a in args if not a.lstrip("+-").isdigit()]
    return " ".join(["move", name, *target, *flags])


class Doubles(EnvBot):
    def __init__(self, game):
        if game["format"] != "gen9randomdoublesbattle":
            raise ValueError("Expected Gen 9 Random Doubles Battle")
        self.seen = 0
        self.brain = sys.argv[1] in {"brain", "brain-pass"}
        if self.brain:
            sys.path.insert(0, str(Path(sys.argv[2]).resolve() / "src"))
            from sb.agent_doubles import VsAgentDoubles
            cls = VsAgentDoubles
        else:
            assert sys.argv[1] == "simple"
            cls = SimpleHeuristicsPlayer
        np.random.seed(int(game["seed"][-8:], 16))
        self.player = cls(battle_format=game["format"], start_listening=False)
        self.battle = DoubleBattle("battle-" + game["format"] + "-1", game["side"],
                                   logging.getLogger("offline"), 9)

    def decide(self, message):
        req = self.update(message)
        legal = message["legal"]
        if len(legal) == 1:
            return {"action": legal[0]}
        if self.brain:
            self.player._log = StringIO()
            # Count every upstream call, including an unjoinable pair that
            # produces an ordinary decision log before falling back.
            choose_random = Player.choose_random_doubles_move
            with patch.object(Player, "choose_random_doubles_move", wraps=choose_random) as fallback:
                order = self.player.choose_move(self.battle)
            random_order = fallback.called
        else:
            order = self.player.choose_move(self.battle)
        parts = order.message.split(",")
        action = ", ".join(translate(part, req, slot) for slot, part in enumerate(parts))
        result = {"action": action}
        if "default" in action:
            # The order is left-to-right, as in Showdown's autoChoose.
            choices = action.split(", ")
            compatible = [v for v in legal if all(a == b or a == "default"
                          for a, b in zip(choices, v.split(", "), strict=True))]
            if not compatible:
                raise ValueError((order.message, action, legal))
            action = compatible[0]
            result.update(action=action, auto=True)
            if len(compatible) > 1:
                result.update(fallback=True, reason="Upstream default order")
        if self.brain:
            trace = self.player._log.getvalue().splitlines()
            report = json.loads(trace[0]) if trace else {}
            slots = [report.get(name, {}) for name in ("slot0", "slot1")]
            if any(row.get("all_candidates_error") for row in slots):
                raise ValueError(report)
            result.update(pi2=self.player.pi2d is not None,
                          evaluations=sum(len(row.get("options", {})) for row in slots),
                          errors=sum(bool(row.get("error")) for row in slots))
            if random_order:
                cause = "joint order" if trace else "vacant slot"
                result.update(fallback=True, reason="Upstream random order after " + cause)
            elif len(trace) != 1:
                raise ValueError("Missing doubles decision log")
        if action not in legal:
            raise ValueError((order.message, action, legal, req))
        return result


if __name__ == "__main__":
    serve(Doubles)
