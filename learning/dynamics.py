"""Action-conditioned, player-view dynamics for Gen 9 OU."""
import torch
from torch import nn
from torch.nn import functional as F
from network import GLOBAL, ROW

LATENT, ACTIONS, DEPTH = 48, 15, 3
DISCOUNT = 0.997


def visible_rows(x):
    rows = x[..., GLOBAL:].reshape(*x.shape[:-1], 14, ROW)
    # Exclude large categorical IDs and the move-class training label.
    return torch.cat([rows[..., :94], rows[..., 96:]], -1)


class Dynamics(nn.Module):
    def __init__(self):
        super().__init__()
        self.encode = nn.Linear(129, LATENT)
        self.change = nn.Linear(LATENT + ACTIONS, LATENT)
        self.order = nn.Linear(126, LATENT)
        self.residual = nn.Linear(LATENT, LATENT)
        self.head = nn.Linear(LATENT, 1 + ACTIONS)
        self.immediate = nn.Linear(LATENT, 2)
        with torch.no_grad():
            self.immediate.bias[:] = torch.tensor([0., -3.5])

    def represent(self, context, value):
        return self.encode(torch.cat([context, value[..., None]], -1)).tanh()

    def advance(self, hidden, action, first=None):
        # Unseen replies and chance outcomes are marginalized by training
        # on the actual transitions sampled from two independent policies.
        x = self.change(torch.cat([hidden, action], -1))
        if first is not None:
            x = x + self.order(first)
        z = (hidden + self.residual(F.silu(x))).tanh()
        outcomes = self.immediate(z)
        return z, outcomes[..., 0].tanh(), outcomes[..., 1]

    def predict(self, hidden):
        output = self.head(hidden)
        return output[..., 0].tanh(), output[..., 1:]

    @torch.no_grad()
    def plan(self, context, value, inputs, mask):
        """Two-step latent rollout. Only the root can issue a real order."""
        n = len(value)
        h = self.represent(context, value)[:, None].expand(n, 14, -1)
        actions = torch.eye(ACTIONS, device=h.device)
        z, r, done = self.advance(h, actions[:14].expand(n, -1, -1), visible_rows(inputs))
        v, next_logits = self.predict(z)
        probs = next_logits.softmax(-1)
        future = z[:, :, None].expand(n, 14, ACTIONS, LATENT)
        next_z, reward, stop = self.advance(future, actions.expand(n, 14, -1, -1))
        continuation = reward + DISCOUNT * (-stop).sigmoid() * self.predict(next_z)[0]
        deeper = (probs * continuation).sum(-1)
        q = r + DISCOUNT * (-done).sigmoid() * (.55 * v + .45 * deeper)
        centered = q - (q * mask).sum(1, keepdim=True) / mask.sum(1, keepdim=True)
        return (2.6 * centered).clamp(-.65, .65).masked_fill(~mask, 0)


def targets(rewards, dones, value, horizon=5):
    """Bootstrap within each episode. Reset observations never cross the terminal."""
    target = value.clone()
    for _ in range(horizon):
        target[:-1] = rewards + DISCOUNT * (1. - dones) * target[1:]
    return target


def objective(net, context, value, policy, moves, selected, reward, done):
    # Every starting position supplies up to three action-conditioned
    # transitions. Exclude all losses after the first terminal event.
    h = net.represent(context, value)
    target = targets(reward, done, value)
    length = len(moves) - DEPTH + 1
    if length < 1:
        raise ValueError("roll length must cover the unroll")
    z = h[:length]
    v0, p0 = net.predict(z)
    alive = torch.ones_like(v0)
    loss = F.mse_loss(v0, target[:length]) - .08 * (policy[:length] * p0.log_softmax(-1)).sum(-1).mean()
    for k in range(DEPTH):
        now = slice(k, k + length)
        after = slice(k + 1, k + 1 + length)
        z, r, end = net.advance(z, moves[now], selected[now] if k == 0 else None)
        v, logits = net.predict(z)
        terminal = done[now]
        immediate = (r - reward[now]).square() * (1. + terminal * 3.)
        immediate += .2 * F.binary_cross_entropy_with_logits(end, terminal, reduction="none")
        loss = loss + (alive * immediate).mean()
        alive = alive * (1. - terminal)
        continuation = (v - target[after]).square()
        continuation += .12 * (z - h[after].detach()).square().mean(-1)
        continuation -= .08 * (policy[after] * logits.log_softmax(-1)).sum(-1)
        loss = loss + (alive * continuation).mean()
    return loss / (DEPTH + 1)
