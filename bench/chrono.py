"""Offline Chronoquazicalar with its published PPO parameters and JAX search."""
from copy import copy
from hashlib import sha256
import os
from pathlib import Path
import pickletools
import random
import sys
import time

os.environ.setdefault("JAX_PLATFORMS", "cpu")
os.environ.setdefault("XLA_FLAGS", "--xla_cpu_multi_thread_eigen=false intra_op_parallelism_threads=1")
import jax
import numpy as np

from pipe import project, serve
from poke_env_bot import EnvBot

root = Path(sys.argv[1]).resolve()
weight_path = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(root))
from bot_client import ChronosPlayer


def parameters(template):
    # Read the data segments of this *specific* checkpoint without calling
    # pickle.load or running any functions named in the serialized stream.
    # Its leaves are little-endian float32 in JAX's sorted parameter order.
    raw = weight_path.read_bytes()
    if sha256(raw).hexdigest() != "d55c065ae3163a849775293ba1f2a77405c038f970825ad85896d2a50421fa5f":
        raise ValueError("Unexpected Chronoquazicalar weights")
    blocks = [arg for op, arg, _ in pickletools.genops(raw)
              if op.name in ("BINBYTES", "SHORT_BINBYTES") and len(arg) % 4 == 0]
    leaves, structure = jax.tree_util.tree_flatten(template)
    restored = []
    for param, block in zip(leaves, blocks, strict=True):
        arr = np.frombuffer(block, dtype="<f4").reshape(param.shape)
        if not np.isfinite(arr).all() or param.dtype != np.float32:
            raise ValueError("Invalid parameters")
        restored.append(jax.device_put(arr))
    return jax.tree_util.tree_unflatten(structure, restored)


class OfflinePlayer(ChronosPlayer):
    def _warmup_jit(self, dummy):
        self.params = parameters(self.params)
        self.searcher.params = self.params
        # Never accept a silent failure to warm up with the real weights.
        self.searcher.evaluate_state(dummy)
        self.searcher.search(dummy, max_simulations=1, time_limit_sec=10.0)


class Chrono(EnvBot):
    template = None

    def make_player(self, game):
        if game["format"] != "gen9randombattle":
            raise ValueError("Expected Gen 9 Random Battle")
        if Chrono.template is None:
            Chrono.template = OfflinePlayer(start_listening=False)
        # Cache compilation and weights across games. All mutable search
        # trees are local to search(), and the player sees a new Battle.
        player = copy(Chrono.template)
        player.searcher = copy(player.searcher)
        player.sampler = copy(player.sampler)
        np.random.seed(int(game["seed"][-8:], 16))
        self.budget = game["budgetMs"] / 1000
        sample = player.sampler.sample_worlds
        search = player.searcher.search_belief_worlds

        def seeded(**kwargs):
            return sample(**kwargs, seed=random.getrandbits(63))

        def limited(**kwargs):
            left = self.budget - (time.perf_counter() - self.start)
            kwargs["time_limit_sec"] = min(kwargs["time_limit_sec"], max(0.001, left))
            result = search(**kwargs)
            self.nodes = int(result[2]["searched_simulations"])
            self.worlds = int(result[2]["num_worlds_searched"])
            return result

        player.sampler.sample_worlds = lambda battle, **kw: seeded(battle=battle, **kw)
        player.searcher.search_belief_worlds = limited
        return player

    def decide(self, message):
        self.start = time.perf_counter()
        self.worlds = self.nodes = 0
        req = self.update(message)
        if len(message["legal"]) == 1:
            return {"action": message["legal"][0]}
        if req["side"]["pokemon"][0].get("reviving"):
            return {"action": message["legal"][0], "fallback": True,
                    "reason": "First legal Revival Blessing target"}
        order = self.player.choose_move(self.battle)
        return {**project(order.message, req, message["legal"]), "nodes": self.nodes, "worlds": self.worlds}


if __name__ == "__main__":
    serve(Chrono)
