"""Run the published poke-env singles baselines without connecting to a server."""

import logging
import sys

from poke_env.battle import Battle
from poke_env.player import MaxBasePowerPlayer, SimpleHeuristicsPlayer

from pipe import choice, serve


class EnvBot:
    def __init__(self, game):
        self.seen = 0
        self.player = self.make_player(game)
        self.battle = Battle(
            "battle-" + game["format"] + "-1", game["side"],
            logging.getLogger("offline"), int(game["format"][3]),
        )

    def make_player(self, game):
        cls = {"simple": SimpleHeuristicsPlayer, "power": MaxBasePowerPlayer}[sys.argv[1]]
        return cls(battle_format=game["format"], start_listening=False)

    def update(self, message):
        events = message["events"]
        for line in events[self.seen:]:
            fields = line.split("|")
            if len(fields) > 1 and fields[1] not in self.player.MESSAGES_TO_IGNORE and fields[1] != "error":
                self.battle.parse_message(fields)
        self.seen = len(events)
        request = message["request"]
        self.battle.parse_request(request)
        return request

    def decide(self, message):
        request = self.update(message)
        if request.get("teamPreview"):
            command = self.player.teampreview(self.battle)
        else:
            command = self.player.choose_move(self.battle).message
        return {"action": choice(command, request)}


if __name__ == "__main__":
    serve(EnvBot)
