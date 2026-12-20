"""Shared-action actor, win estimator, and next-action predictor."""

import torch
from torch import nn
from torch.nn import functional as F

GLOBAL, ROW = 256, 128
WIDTH = GLOBAL + 14 * ROW
LABELS = 28


class IdentityEmbedding(nn.Embedding):
    """Use a deterministic CPU reduction for repeated IDs on Metal when requested."""
    def forward(self, ids):
        if (torch.are_deterministic_algorithms_enabled() and torch.is_grad_enabled() and
                self.weight.requires_grad and self.weight.device.type == "mps"):
            # A device copy preserves the autograd link to the learner.
            # Only the small embedding lookup and its gradient move to CPU.
            return F.embedding(ids.cpu(), self.weight.cpu()).to(self.weight.device)
        return super().forward(ids)


class Policy(nn.Module):
    def __init__(self, width=96, prior=3.5):
        super().__init__()
        self.width = width
        self.prior = prior
        self.ids = IdentityEmbedding(6144, 18)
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
        policy.load_state_dict(source)
        return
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
