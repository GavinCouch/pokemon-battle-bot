"""Local Gen 9 benchmark for a separate, unmodified pmariglia/foul-play checkout."""

import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from time import monotonic_ns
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
from fp.modes.standard_battle import StandardBattleMode
from prepare_ou import FILES
import fp.search.main as search

# Stock Foul Play starts a fresh process pool per turn. With one worker,
# a serial thread pool keeps the same jobs and avoids macOS process startup.
search.ProcessPoolExecutor = ThreadPoolExecutor
upstream_search = search.get_result_from_mcts
logging.disable(logging.WARNING)


class Lead:
    """Capture the upstream preview choice in memory, with no websocket."""

    async def send_message(self, _, message):
        command, = message
        order = command.removeprefix("/team ").split("|")[0]
        if sorted(order) != list("123456"):
            raise ValueError(command)
        self.action = "team " + order[0]


class FoulPlay:
    def __init__(self, game):
        if game["format"] not in {"gen9randombattle", "gen9ou"}:
            raise ValueError("Expected Gen 9 Random Battle or OU")
        self.ou = game["format"] == "gen9ou"
        self.budget = game["budgetMs"]
        files = [f[2] for f in FILES] if self.ou else ["pkmn_sets_cache/gen9randombattle.json"]
        if not all((root / "fp/data" / f).is_file() for f in files):
            raise FileNotFoundError("Populate Foul Play's offline sets cache first")
        search.get_result_from_mcts = upstream_search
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
        if self.ou:
            b.mode = StandardBattleMode()
        else:
            b.mode = RandomBattleMode()
            b.mode.datasets.initialize(b.format_spec)

    def allocate(self, started, samples):
        # StandardBattleMode runs the samples serially. Count the actual
        # preview, inference and sampling time before splitting the rest
        # between the unsearched states. Even if late, request a real move.
        deadline = started + self.budget * 1_000_000

        def limited(state, _, index, threads):
            left = samples - index
            if left < 1 or threads != 1:
                raise ValueError("Unexpected OU search configuration")
            ms = (deadline - monotonic_ns()) // 1_000_000
            return upstream_search(state, max(8, (ms - 20) // left), index, threads)

        search.get_result_from_mcts = limited

    def decide(self, message):
        started = monotonic_ns()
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
            if self.ou:
                if not req.get("teamPreview"):
                    raise ValueError("Missing OU team preview")
                prefix = "|poke|" + b.opponent.name + "|"
                rival = [s.split("|")[3] for s in lines if s.startswith(prefix)]
                if len(rival) != 6:
                    raise ValueError("Expected six opponent species")
                b.initialize_team_preview(rival, b.pokemon_format)
                b.during_team_preview()
                names = {p.name for p in b.opponent.reserve + b.user.reserve}
                b.mode.initialize_team_preview_datasets(b.pokemon_format, names, "\n".join(lines))
                self.allocate(started, 2)
                sink = Lead()
                asyncio.run(b.mode.handle_team_preview(b, sink))
                return {"action": sink.action}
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
        if self.ou:
            # Standard mode samples either one or two states. Give the
            # single-state turns the whole remaining allowance as well.
            n, _ = b.mode.search_params(b)
            self.allocate(started, n)
        command, _ = asyncio.run(async_pick_move(b))
        return project(command, req, message["legal"])


if __name__ == "__main__":
    serve(FoulPlay)
