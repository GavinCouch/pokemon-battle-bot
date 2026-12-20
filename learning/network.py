"""Shared-action actor, win estimator, and next-action predictor."""

import torch
from torch import nn
from torch.nn import functional as F

GLOBAL, ROW = 256, 128
WIDTH = GLOBAL + 14 * ROW
LABELS = 28


class AttentionBlock(nn.Module):
    """Pre-RMSNorm, four heads of width eight and a two-layer feed-forward block."""
    def __init__(self):
        super().__init__()
        self.qkv = nn.Linear(32, 96)
        self.mix = nn.Linear(32, 32)
        self.expand = nn.Linear(32, 64)
        self.reduce = nn.Linear(64, 32)

    @staticmethod
    def normalize(x):
        return x * torch.rsqrt((x * x).mean(-1, keepdim=True) + 1e-5)

    def forward(self, x, keys):
        n, length, _ = x.shape
        q, k, v = self.qkv(self.normalize(x)).reshape(n, length, 3, 4, 8).permute(2, 0, 3, 1, 4).unbind(0)
        weights = ((q @ k.transpose(-1, -2)) * (8 ** -0.5)).masked_fill(~keys, -1e4)
        context = (weights.softmax(-1) @ v).transpose(1, 2).reshape(n, length, 32)
        x = x + self.mix(context)
        return x + self.reduce(F.silu(self.expand(self.normalize(x))))


class BattleTransformer(nn.Module):
    """One public-state token and the legal action tokens, with no slot-order bias."""
    def __init__(self, width):
        super().__init__()
        self.board = nn.Linear(width, 32)
        self.action = nn.Linear(width, 32)
        self.blocks = nn.ModuleList([AttentionBlock() for _ in range(2)])
        self.output = nn.Linear(32, width)
        # Identical initial policy to a verified OU checkpoint.
        nn.init.zeros_(self.output.weight)
        nn.init.zeros_(self.output.bias)

    def forward(self, context, rows, mask):
        x = torch.cat([self.board(context)[:, None], self.action(rows)], dim=1)
        keys = torch.cat([torch.ones_like(mask[:, :1]), mask], dim=1)[:, None, None]
        for block in self.blocks:
            x = block(x, keys)
        delta = self.output(AttentionBlock.normalize(x))
        return context + delta[:, 0], rows + delta[:, 1:]


class Policy(nn.Module):
    def __init__(self, width=96, prior=3.5, *, attention=False):
        super().__init__()
        self.width = width
        self.prior = prior
        self.ids = nn.Embedding(6144, 18)
        self.board = nn.Linear(392, width)
        self.local = nn.Linear(144, width)
        self.pool = nn.Linear(width * 3, width)
        self.context = nn.Linear(width, width)
        self.refine = nn.Linear(width, width)
        self.rank = nn.Linear(width, width)
        self.actor = nn.Linear(width, 1, bias=False)
        self.outcomes = nn.Linear(width, 1 + LABELS)
        nn.init.normal_(self.ids.weight, std=0.2)
        nn.init.normal_(self.actor.weight, std=0.003)
        nn.init.zeros_(self.outcomes.weight)
        nn.init.zeros_(self.outcomes.bias)
        self.attention = BattleTransformer(width) if attention else None
        self.attributes = nn.Linear(width, 27) if attention else None

    def forward(self, obs, mask, *, with_context=False):
        tokens = self.ids(obs[:, 128:136].long()).flatten(1)
        global_ = torch.cat((obs[:, :128], obs[:, 136:GLOBAL], tokens), -1)
        moves = obs[:, GLOBAL:].reshape(-1, 14, ROW)
        # Column 95 becomes a target only after both players act.
        embedding = self.ids(moves[:, :, 94].long())
        x = torch.cat((moves[:, :, :94], moves[:, :, 96:], embedding), -1)
        state = self.board(global_)
        rows = F.silu(self.local(x) + state[:, None])
        valid = mask[:, :, None]
        masked = rows * valid
        summary = torch.cat((F.silu(state), masked.amax(dim=1), masked.sum(dim=1) * 0.15), -1)
        context = F.silu(self.pool(summary))
        context = context + F.silu(self.refine(context))
        if self.attention is not None:
            context, rows = self.attention(context, rows, mask)
        y = F.silu(self.rank(rows) + self.context(context)[:, None])
        logits = self.actor(y).squeeze(-1) + self.prior * moves[:, :, 0]
        logits = logits.masked_fill(~mask, -1e4)
        predictions = self.outcomes(context)
        # Material is a starting point. Fewer pieces can still win.
        value = torch.tanh(predictions[:, 0] + global_[:, 10] * 1.6 + global_[:, 11] * 0.9)
        if with_context:
            return logits, value, predictions[:, 1:], context
        return logits, value, predictions[:, 1:]


@torch.no_grad()
def expand(policy, source):
    """Preserve all original outputs when adding hidden units for training."""
    old = source["actor.weight"].shape[1]
    if policy.width < old:
        raise ValueError("Cannot shrink a checkpoint")
    if old == policy.width:
        if policy.attention is not None and "attention.board.weight" not in source:
            missing, extra = policy.load_state_dict(source, strict=False)
            if extra or any(not k.startswith(("attention.", "attributes.")) for k in missing):
                raise ValueError("Incomplete base actor")
        else:
            policy.load_state_dict(source)
        return
    if policy.attention is not None:
        raise ValueError("Transformer transfer requires the original width")
    n = policy.width
    # Extra units have independent incoming weights but initially have no
    # influence on any copied unit. The pool concatenates three blocks.
    for name, target in policy.state_dict().items():
        src = source[name]
        if target.shape == src.shape:
            target.copy_(src)
            continue
        if target.ndim == 1:
            target[:old].copy_(src)
        elif name == "pool.weight":
            target[:old].zero_()
            for k in range(3):
                target[:old, k*n:k*n+old].copy_(src[:, k*old:(k+1)*old])
        else:
            h, w = src.shape
            target[:h].zero_()
            target[:h, :w].copy_(src)
