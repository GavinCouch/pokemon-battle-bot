"""Local Gen 9 benchmark for a separate, unmodified pmariglia/foul-play checkout."""

import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys

from pipe import key, project, serve

root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root))

from fp.battle.protocol import process_battle_updates, update_battle
from fp.battle.state import Battle, LastUsedMove
from fp.config import FoulPlayConfig as config
from fp.data.mods.apply_mods import apply_mods
from fp.modes.base import async_pick_move
from fp.modes.random_battle import RandomBattleMode
import fp.search.main as search

# Stock Foul Play starts a fresh process pool per turn. With one worker,
# a serial thread pool keeps the same jobs and avoids macOS process startup.
search.ProcessPoolExecutor = ThreadPoolExecutor
logging.disable(logging.WARNING)


class FoulPlay:
    def __init__(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        if not (root / "fp/data/pkmn_sets_cache/gen9randombattle.json").is_file():
            raise FileNotFoundError("Populate Foul Play's offline sets cache first")
        config.pokemon_format = game["format"]
        config.parallelism = config.search_threads = 1
        # Two full searches or four half searches in RandomBattleMode.
        config.search_time_ms = max(2, (game["budgetMs"] - 26) // 2)
        apply_mods(config.format_spec)
        self.seen = 0
        b = self.battle = Battle("battle-" + game["format"] + "-1")
        b.user.name = game["side"]
        b.opponent.name = "p2" if b.user.name == "p1" else "p1"
        b.opponent.account_name = b.opponent.name
        b.pokemon_format = game["format"]
        b.generation = b.format_spec.generation
        b.battle_type = b.format_spec.battle_type
        b.mode = RandomBattleMode()
        b.mode.datasets.initialize(b.format_spec)

    def decide(self, message):
        b = self.battle
        req = {**message["request"], "rqid": message["id"]}
        events = message["events"]
        lines = events[self.seen:]
        self.seen = len(events)
        if not b.started:
            b.started = True
            b.request_json = req
            b.user.initialize_first_turn_user_from_json(req)
            b.rqid = req["rqid"]
            b.msg_list = [s for s in lines[lines.index("|start") + 1:]
                          if not s.startswith("|switch|" + b.user.name)]
            process_battle_updates(b)
        else:
            update_battle(b, "\n".join(lines + ["|request|" + json.dumps(req)]))
        if len(message["legal"]) == 1:
            # async_pick_move normally records this. Its own Illusion
            # handler needs the selected species even on a forced choice.
            action = message["legal"][0]
            kind, slot, *_ = action.split()
            if kind == "switch":
                incoming = req["side"]["pokemon"][int(slot) - 1]
                selected = "switch " + key(incoming["details"].split(",")[0])
            else:
                selected = req["active"][0]["moves"][int(slot) - 1]["id"]
            b.user.last_selected_move = LastUsedMove(b.user.active.name, selected, b.turn)
            return {"action": action}
        # The pinned engine has no revival target action and can offer
        # a living switch-in here. Showdown requires a fainted teammate.
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        command, _ = asyncio.run(async_pick_move(b))
        return project(command, req, message["legal"])


if __name__ == "__main__":
    serve(FoulPlay)
