"""Optional policy hook for the public Xyqc/japlace fork.

Attach its feature encoder to the upstream observer. Collection returns
features from the worker's own channel, never from the referee.
"""
import base64
from functools import lru_cache
import io
import zlib

import numpy as np
import torch
from laplace.cli.gen_policy_data import _class_index
from laplace.policy import history
from laplace.policy.action_space import targets_from_pooled
from laplace.policy.features import build_inputs, opponent_bench_species, TERA_TYPES
from laplace.policy.net import PolicyNet
from laplace.value.value_features import _ITEM_FLAGS, _ABILITY_FLAGS
from poke_env.data import to_id_str


@lru_cache(maxsize=1)
def load(path):
    checkpoint = torch.load(path, weights_only=True, map_location="cpu")
    model = PolicyNet(**checkpoint["arch_kwargs"])
    model.load_state_dict(checkpoint["state_dict"])
    # A single counter belongs to the cached model in this serial process.
    # Forward hooks leave the output untouched and count actual inference.
    count = [0]

    def record(_model, _inputs, _result):
        count[0] += 1

    model.register_forward_hook(record)
    return model.eval(), count


class Policy:
    def __init__(self, player, mode):
        self.player = player
        self.collect = mode == "collect"
        self.sample = None
        self.count = [0]
        # Always play out the result, even when upstream would concede.
        player.RESIGN_ENABLED = False
        if self.collect:
            player.observer = self.observe
            player.N_DETERMINIZATIONS = 4
            player.THREADS = 2
            player.SEARCH_TIME_MS = 60
            player.adaptive_search = False
        elif mode != "base":
            player._policy_model, self.count = load(mode)

    def update(self, battle, messages):
        self.sample = None
        self.previous = self.count[0]
        events = self.player._event_history.setdefault(battle.battle_tag, [])
        for line in messages:
            history.push_event(events, line, battle.player_role, battle.turn)

    def observe(self, event, **data):
        if event != "decision" or not data.get("ranked") or not self.player._worlds:
            return
        battle = data["battle"]
        obs = build_inputs(self.player._worlds[0][0], battle,
                           self.player._event_history[battle.battle_tag])
        target = targets_from_pooled(dict(data["ranked"]), obs["slot_to_choice"])
        if sum(target) <= 0:
            return
        buf = io.BytesIO()
        np.savez(buf, board=obs["board"].astype(np.float16), hist=obs["history"].astype(np.float16),
                 afeat=obs["action_feats"].astype(np.float16), mask=obs["action_mask"],
                 target=np.asarray(target, dtype=np.float16))
        self.sample = {"input": base64.b64encode(zlib.compress(buf.getvalue())).decode("ascii"),
                       "species": opponent_bench_species(battle)}

    def report(self, battle):
        if self.player.diag.get("observer_err") or self.player.diag.get("policy_prior_err"):
            raise RuntimeError("Japlace failed to encode a search observation")
        if not self.collect:
            return {"policyCalls": self.count[0] - self.previous}
        revealed = {}
        for mon in battle.opponent_team.values():
            tera = mon.tera_type.name.lower() if mon.is_terastallized and mon.tera_type else None
            revealed[to_id_str(mon.species)] = [
                _class_index(mon.item, _ITEM_FLAGS), _class_index(mon.ability, _ABILITY_FLAGS),
                TERA_TYPES.index(tera) if tera in TERA_TYPES else -1,
            ]
        return {"observed": revealed, "example": self.sample}
