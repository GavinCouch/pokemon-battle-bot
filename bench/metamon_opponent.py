"""Run the published Metamon policy on its own side's local OU requests."""

from contextlib import redirect_stdout
from functools import lru_cache
import hashlib
import logging
import os
from pathlib import Path
from types import SimpleNamespace
import random
import sys
import tempfile

from pipe import serve, project

CHECKPOINTS = {
    "Kakuna": (34, "7e7474d5b2ec6624afdeb29a7cf1dc5c84817d5aee8ec39c1d35a153b18df26c"),
    "Superkazam": (50, "bb8d4b36168048b1912548b8c110c334d5e3683ba7e17ea15056fdfbfbd07297"),
    "Alakazam": (8, "47a98516df7b346118fa824f9137e6aaaa1428d5a7150af01bf606c1ea935944"),
    "Kadabra4": (50, "5f266999409eb4c8cb9bf18a8bbd873585a3dca0b275e95017ab63d7fb92eab2"),
}

def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("Metamon evaluation is offline")


sys.addaudithook(offline)
workspace = tempfile.TemporaryDirectory(prefix="battle-mm-")
root = Path(workspace.name)
os.environ.update(TORCH_FORCE_WEIGHTS_ONLY_LOAD="1", WANDB_MODE="disabled", HF_HUB_OFFLINE="1",
                  ACCELERATE_USE_CPU="true", CUDA_VISIBLE_DEVICES="", METAMON_CACHE_DIR=str(root),
                  TORCHDYNAMO_DISABLE="1", OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", VECLIB_MAXIMUM_THREADS="1")
with redirect_stdout(sys.stderr):
    import gin
    import numpy as np
    import torch
    from metamon.env.metamon_player import MetamonPlayer
    from amago.nets.transformer import SelfAttention
    from metamon.rl.pretrained import get_pretrained_model
    from metamon.env.metamon_battle import MetamonBackendBattle, PokeAgentBackendBattle
    from metamon.interface import UniversalAction, UniversalState

torch.set_num_threads(1)
torch.set_num_interop_threads(1)


@gin.configurable
class CPUWindow(SelfAttention):
    """Single-stream inference with Metamon's 96-step causal left window."""

    def forward(self, qkv, key_cache=None, val_cache=None, cache_seqlens=None):
        if self.training or qkv.shape[:2] != (1, 1) or cache_seqlens is None:
            raise ValueError("Expected a cached single-step evaluation")
        # CUDA FlashAttention casts queries, keys and values to bfloat16.
        q, k, v = qkv.bfloat16().float().unbind(2)
        pos = int(cache_seqlens.item())
        key_cache[:, pos:pos+1] = k
        val_cache[:, pos:pos+1] = v
        span = slice(max(0, pos - 96), pos + 1)
        output = torch.nn.functional.scaled_dot_product_attention(
            q.transpose(1, 2), key_cache[:, span].transpose(1, 2),
            val_cache[:, span].transpose(1, 2))
        return output.transpose(1, 2).bfloat16()


def options(flags):
    """Fail before importing a model on unrecognized or duplicate flags."""
    flags = list(flags)
    preview = None
    if "--preview" in flags:
        i = flags.index("--preview")
        if len(flags) <= i + 1 or not flags[i + 1] or flags[i + 1].startswith("--"):
            raise ValueError("Pass the team preview checkpoint")
        preview = flags.pop(i + 1)
        flags.pop(i)
    if flags and flags != ["--strict-mask"]:
        raise ValueError("Expected optional --strict-mask and --preview PATH")
    return bool(flags), preview


@lru_cache(maxsize=1)
def load(name, file):
    strict, preview = options(sys.argv[3:])
    epoch, expected = CHECKPOINTS[name]
    source = Path(file).resolve()
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError("Unrecognized model file")
    local = root / name.lower() / "ckpts" / "policy_weights" / source.name
    local.parent.mkdir(parents=True)
    local.symlink_to(source)
    model = get_pretrained_model(name)
    if model.default_checkpoint != epoch:
        raise ValueError("Unexpected default checkpoint")
    # Keep all generated experiment artifacts private to the worker.
    model.get_path_to_checkpoint = lambda checkpoint: str(local)
    # The AMAGO 3.4 default is 1e10. Python 3.12 requires integer bounds in randint.
    model.gin_overrides = {**(model.gin_overrides or {}), "MetamonAMAGOExperiment.traj_save_len": 10**10}
    if strict:
        # Optional comparison removes the 0.1% floor on masked actions.
        model.gin_overrides["MetamonDiscrete.clip_prob_low"] = 0.
    if preview:
        load_preview(preview)
    config = Path(model.model_gin_config_path).read_text()
    if config.count("@transformer.FlashAttention") != 1 or "window_size = (96, 0)" not in config:
        raise ValueError("Unexpected Metamon attention configuration")
    cpu_config = root / "cpu.gin"
    cpu_config.write_text(config.replace("@transformer.FlashAttention", "@CPUWindow"))
    model.model_gin_config_path = str(cpu_config)
    experiment = model.initialize_agent(checkpoint=epoch, log=False, action_temperature=1.0)
    if experiment.DEVICE.type != "cpu":
        raise ValueError("Expected a CPU experiment")
    experiment.policy.eval()
    return model, experiment


PREVIEW_HASH = "39cb5c65f30e9e363b5a8dee6fcaa7ea130077b3af0a1b4865e5d48de11daeaa"


@lru_cache(maxsize=1)
def load_preview(file):
    with Path(file).open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != PREVIEW_HASH:
            raise ValueError("Expected the pinned Gen 9 OU team preview model")
    from metamon.backend.team_preview.preview import TeamPreviewModel
    logger = logging.getLogger("offline-preview")
    logger.propagate = False
    logger.addHandler(logging.NullHandler())
    model = TeamPreviewModel.load_from_checkpoint(file, device="cpu", use_argmax=True)
    return SimpleNamespace(team_preview_model=model, logger=logger, _format="gen9ou",
                           random_teampreview=no_random_lead)


def no_random_lead(battle):
    raise ValueError("The learned lead selector could not choose a team")


def lead(command):
    # The local singles offer asks for the first digit. The other five
    # positions keep their relative ordering in upstream teampreview.
    order = command.removeprefix("/team ")
    if not command.startswith("/team ") or sorted(order) != list("123456"):
        raise ValueError("Invalid Metamon team order")
    if order[1:] != "123456".replace(order[0], ""):
        raise ValueError("Team order would differ from the local singles request")
    return "team " + order[0]


class Metamon:
    def __init__(self, game):
        if game["format"] != "gen9ou":
            raise ValueError("Expected Gen 9 OU")
        self.model, self.experiment = load(sys.argv[1], sys.argv[2])
        self.policy = self.experiment.policy
        _, preview = options(sys.argv[3:])
        self.preview = load_preview(preview) if preview else None
        seed = int(game["seed"][-8:], 16)
        random.seed(game["seed"])
        torch.manual_seed(seed)
        np.random.seed(seed)
        backend = {"metamon": MetamonBackendBattle, "pokeagent": PokeAgentBackendBattle}
        self.battle = backend[self.model.battle_backend](
            battle_tag="battle-gen9ou-1", username=game["side"],
            logger=logging.getLogger("offline"), save_replays=False, gen=9)
        self.space = self.model.observation_space
        self.space.reset()
        self.hidden = self.policy.traj_encoder.init_hidden_state(1, self.experiment.DEVICE)
        self.index = self.seen = 0
        self.last = self.choice = None

    @torch.no_grad()
    def decide(self, message):
        b = self.battle
        for line in message["events"][self.seen:]:
            fields = line.split("|")
            if len(fields) > 1 and fields[0] == "":
                b.parse_message(fields)
        self.seen = len(message["events"])
        request = message["request"]
        b.parse_request(request)
        if request.get("teamPreview"):
            if self.preview is not None:
                command = MetamonPlayer.teampreview(self.preview, b)
                return {"action": lead(command), "mode": "learned preview"}
            # Metamon uses a random lead unless given a separate preview model.
            positions = list(range(1, len(request["side"]["pokemon"]) + 1))
            random.shuffle(positions)
            return {"action": "team " + str(positions[0]), "mode": "random preview"}
        state = UniversalState.from_Battle(b)
        valid = UniversalAction.definitely_valid_actions(state=state, battle=b)
        inputs = self.space.state_to_obs(state)
        size = self.model.action_space.gym_space.n
        illegal = np.ones(size, dtype=bool)
        for action in valid:
            illegal[self.model.action_space.action_to_agent_output(state, action)] = False
        inputs["illegal_actions"] = illegal
        obs = {k: torch.as_tensor(v).view(1, 1, *v.shape) for k, v in inputs.items()}
        # Match the reward, one-hot previous action and time input of AMAGO.
        history = torch.zeros((1, 1, size + 1), dtype=torch.float32)
        if self.last is not None:
            history[0, 0, 0] = float(self.model.reward_function(self.last, state))
            history[0, 0, self.choice + 1] = 1.
        selected, self.hidden = self.policy.get_actions(
            obs=obs, rl2s=history, time_idxs=torch.tensor([[[self.index]]], dtype=torch.int64),
            hidden_state=self.hidden, sample=self.experiment.sample_actions_val)
        self.index += 1
        self.choice = int(selected.item())
        self.last = state
        move = self.model.action_space.agent_output_to_action(state, self.choice)
        order = move.to_BattleOrder(b)
        if order is None:
            # Metamon's probability floor can reintroduce masked moves.
            # Mirror its on_invalid_order and record every such occurrence.
            order = MetamonPlayer.choose_random_move(b)
            return dict(project(order.message, request, message["legal"]),
                        mode="metamon", index=self.choice, fallback=True,
                        reason="Metamon random order after an invalid prediction")
        return dict(project(order.message, request, message["legal"]), mode="metamon", index=self.choice)


if __name__ == "__main__":
    serve(Metamon)
