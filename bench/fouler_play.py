"""Fouler Play's offline search and lead selector on a single player's channel."""
import asyncio
from copy import deepcopy
from functools import cache as once
from hashlib import sha256
import json
import logging
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from time import monotonic

from pipe import key, project, serve

# Provide fresh runtime directories and fixed caches for this worker. No
# websocket, external services, live data downloads or cross-game files.
root = Path(sys.argv[1]).resolve()
cache = Path(sys.argv[2]).resolve()
work = TemporaryDirectory(prefix="local-fouler-")
os.environ["HOME"] = work.name
for part in ("STATE", "LOG", "TEMP"):
    os.environ["FOULER_RUNTIME_" + part + "_ROOT"] = str(Path(work.name) / part)
os.environ["FOULER_RUNTIME_CACHE_ROOT"] = str(cache)
os.environ["RAYON_NUM_THREADS"] = "1"


def offline(event, args):
    if event in ("socket.connect", "socket.getaddrinfo"):
        raise RuntimeError("The benchmark requires an offline cache")


sys.addaudithook(offline)
sys.path.insert(0, str(root))
logging.disable(logging.CRITICAL)
from config import FoulPlayConfig as config
from constants import BattleType
from data.mods.apply_mods import apply_mods
from data.pkmn_sets import RandomBattleTeamDatasets, TeamDatasets, SmogonSets
from fp.battle import Battle, LastUsedMove
from fp.battle_modifier.dispatcher import process_battle_updates, update_battle
from fp.opponent_model import OPPONENT_MODEL, OpponentModel
import fp.search.main as search
import fp.run_battle as runner


@once
def check_cache(fmt):
    # Use the same evaluated sets and preprocessed usage data on a later
    # machine, independent of the worker's current month and timezone.
    if fmt == "gen9ou":
        files = {
            "pkmn_sets_cache/gen9ou/pokemon_full_sets.json":
                "e6129b38f2a605a5464d014a817ca3083986eae87617033a4f82266565b51772",
            "pkmn_sets_cache/gen9ou/replay_moves.json":
                "c9fc21cedf5b4468b767285fba7e9a998dd3d3a4c775a5b02827895fe9647889",
            "pkmn_sets_cache/gen9ou/showdown_sets.json":
                "21a0223c5cece637a53284802afe7a7b922950ac2f2f1811bfc5c812dd4b1360",
            "smogon_stats_cache/2026-11-gen9ou-0.json":
                "ccc1bdbbf9249c248093811a9648a937f0275d607980ea0a4bc3fceb926919ca",
        }
        SmogonSets._get_smogon_stats_file_name = lambda *a, **kw: (
            "https://www.smogon.com/stats/2026-11/chaos/gen9ou-0.json"
        )
    else:
        files = {"pkmn_sets_cache/gen9randombattle.json":
                 "86d7614621c09ab289cdae6a0f2b45a7d12474d70f25fa114a6b44780fdb1351"}
    for path, expected in files.items():
        if sha256((cache / path).read_bytes()).hexdigest() != expected:
            raise ValueError("Revalidate competitor data at " + path)


class Preview:
    def __init__(self):
        self.battle_queues = {}

    async def send_message(self, _, messages):
        msg, = messages
        order = msg.removeprefix("/team ").split("|")[0]
        if sorted(order) != list("123456"):
            raise ValueError(msg)
        self.action = "team " + order[0]


class Fouler:
    def __init__(self, game):
        fmt = game["format"]
        if fmt not in {"gen9randombattle", "gen9ou"}:
            raise ValueError("Expected Gen 9 Random Battle or OU")
        check_cache(fmt)
        self.ou = fmt == "gen9ou"
        OPPONENT_MODEL.__dict__.clear()
        OPPONENT_MODEL.__dict__.update(vars(OpponentModel()))
        config.pokemon_format = fmt
        config.parallelism = 1
        config.max_mcts_battles = None
        config.team_name = ""
        config.decision_policy = "eval"
        self.budget = game["budgetMs"] / 1000
        apply_mods(fmt)
        self.seen = 0
        b = self.battle = Battle("battle-" + fmt + "-1")
        runner.clear_battle_strategy(b.battle_tag)
        b.user.name = game["side"]
        b.opponent.name = "p1" if game["side"] == "p2" else "p2"
        b.opponent.account_name = b.opponent.name
        b.pokemon_format = fmt
        b.generation = "gen9"
        b.battle_type = BattleType.STANDARD_BATTLE if self.ou else BattleType.RANDOM_BATTLE
        if not self.ou:
            RandomBattleTeamDatasets.initialize(b.generation)

    def preview(self, lines):
        b = self.battle
        prefix = "|poke|" + b.opponent.name + "|"
        rival = [s.split("|")[3] for s in lines if s.startswith(prefix)]
        if len(rival) != 6:
            raise ValueError("Expected all six opponent species")
        b.initialize_team_preview(rival, b.pokemon_format)
        b.during_team_preview()
        names = {p.name for p in b.opponent.reserve + b.user.reserve}
        SmogonSets.initialize(b.pokemon_format, names)
        TeamDatasets.initialize(b.pokemon_format, names)
        sink = Preview()
        asyncio.run(runner.handle_team_preview(b, sink))
        return {"action": sink.action}

    def decide(self, message):
        started = monotonic()
        b = self.battle
        req = {**message["request"], "rqid": message["id"]}
        lines = message["events"][self.seen:]
        self.seen = len(message["events"])
        if not b.started:
            b.started = True
            b.request_json = req
            b.user.initialize_first_turn_user_from_json(req)
            b.rqid = req["rqid"]
            if self.ou:
                if not req.get("teamPreview"):
                    raise ValueError("Missing OU preview")
                return self.preview(lines)
            b.msg_list = [s for s in lines[lines.index("|start")+1:]
                          if not s.startswith("|switch|" + b.user.name)]
            process_battle_updates(b)
        else:
            update_battle(b, "\n".join(lines + ["|request|" + json.dumps(req)]))
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": len(message["legal"]) > 1,
                    "reason": "First legal Revival Blessing target"}
        if len(message["legal"]) == 1:
            action = message["legal"][0]
            kind, idx, *_ = action.split()
            if kind == "switch":
                target = req["side"]["pokemon"][int(idx)-1]
                order = "switch " + key(target["details"].split(",")[0])
            else:
                order = req["active"][0]["moves"][int(idx)-1]["id"]
            self.record(order)
            return {"action": action}
        # The upstream clock normally deducts 400 ms for sending actions.
        # Both time limits are local and fixed here, with no network time.
        remaining = max(.01, self.budget - (monotonic() - started) - .012)
        search.MIN_DECISION_TIME_SECONDS = remaining
        search.MAX_DECISION_TIME_SECONDS = remaining
        config.search_time_ms = max(5, int(remaining * 1000))
        capture = []
        runner.TRACE_DECISIONS = True
        runner.write_decision_trace = capture.append
        command, _ = asyncio.run(runner.async_pick_move(b))
        trace, = capture
        try:
            answer = project(command, req, message["legal"])
        except ValueError:
            # Upstream can repeat a disabled move such as Gigaton Hammer.
            # Ask its own request-aware emergency policy and account for
            # the correction in the benchmark and public fallback audit.
            backup = deepcopy(b)
            backup.user.update_from_request_json(req)
            selected = runner._fallback_decision(backup)
            replacement, _ = runner.format_decision(backup, selected)
            answer = project(replacement, req, message["legal"])
            answer.update(fallback=True, reason="Upstream rejected choice", rejected=command)
            b.user.action_history.pop()
            self.record(selected)
        mode = trace.get("decision_mode", "unknown")
        override = trace.get("choice_override")
        if "fallback" in mode or trace.get("fallback") or override:
            answer.update(fallback=True, reason=trace.get("fallback_reason") or override or mode)
        return dict(answer, mode=mode, worlds=trace.get("search", {}).get("num_battles", 0))

    def record(self, selected):
        b = self.battle
        move = selected.removesuffix("-tera")
        b.user.last_selected_move = LastUsedMove(b.user.active.name if b.user.active else "", move, b.turn)
        b.user.action_history.append(move)
        b.user.action_history = b.user.action_history[-10:]


if __name__ == "__main__":
    serve(Fouler)
