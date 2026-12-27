"""Calibrate public choices and infer a small within-battle style effect.

Forecast inputs have no labels, rating or identity. An offline history key
is used strictly for the reveal-after-scoring simulation.
"""
from dataclasses import dataclass

import numpy as np
import torch

from expert_controls import require
from expert_model import GLOBAL, ROW

TILT = np.array([-0.8, -0.4, 0.0, 0.4, 0.8])
TASKS = ("switch", "tera", "seen")
MODES = ("raw", "simple", "context", "online", "opposite")


def sigmoid(x):
    return np.exp(-np.logaddexp(0.0, -x))


def logit(x):
    return np.log(x) - np.log1p(-x)


def standardized(p, context, mean, scale):
    return np.column_stack((np.ones(len(p)), logit(p), (context - mean) / scale))


def fit_static(p, context, target, groups):
    """Weighted logistic regression with an offset equal to the raw logit."""
    require(len(p) and len(p) == len(context) == len(target) == len(groups), "Empty task")
    require(np.isin(target, [0, 1]).all() and ((p > 0) & (p < 1)).all(), "Non-binary event")
    require(np.isfinite(context).all(), "Nonfinite context")
    mean = context.mean(axis=0)
    scale = np.maximum(context.std(axis=0), 0.05)
    design = standardized(p, context, mean, scale)
    ids = np.unique(groups, return_inverse=True)[1]
    mass = 1.0 / np.bincount(ids)[ids]
    penalty = np.full(design.shape[1], 8.0)
    penalty[:2] = 0.5
    off = logit(p)
    beta = np.zeros_like(penalty)

    def obj(b):
        score = off + design @ b
        return mass @ (np.logaddexp(0, score) - target * score) + 0.5 * penalty @ (b * b)

    for _ in range(60):
        q = sigmoid(off + design @ beta)
        grad = design.T @ (mass * (q - target)) + beta * penalty
        if np.abs(grad).max() < 1e-6:
            break
        hessian = (design.T * (mass * q * (1.0 - q))) @ design + np.diag(penalty)
        move = np.linalg.solve(hessian, grad)
        step, loss = 1.0, obj(beta)
        while obj(beta - step * move) > loss + 1e-11:
            step *= 0.5
            require(step > 1e-7, "Step did not reduce loss")
        beta -= step * move
    else:
        raise ValueError("Calibration did not converge")
    return dict(mean=mean.tolist(), scale=scale.tolist(), coefficients=beta.tolist())


def static(params, p, context):
    x = standardized(p, context, params["mean"], params["scale"])
    return sigmoid(logit(p) + x @ params["coefficients"]).clip(1e-12, 1 - 1e-12)


def prior(q, target, player_game):
    """Fit a symmetric mixture. At new game start its mean equals q exactly."""
    ids = np.unique(player_game, return_inverse=True)[1]
    likelihood = np.zeros((ids.max() + 1, len(TILT)))
    np.add.at(likelihood, ids, np.log1p((target - q)[:, None] * TILT))
    likelihood = np.exp(likelihood - likelihood.max(1, keepdims=True))
    classes = np.column_stack((likelihood[:, 2], likelihood[:, [1, 3]].mean(1),
                               likelihood[:, [0, 4]].mean(1)))
    pseudocounts = np.array([8.0, 2.0, 2.0])
    weights = pseudocounts / pseudocounts.sum()
    for _ in range(80):
        post = classes * weights
        weights = (post / post.sum(1, keepdims=True)).sum(0) + pseudocounts
        weights /= weights.sum()
    neutral, mild, strong = weights.tolist()
    return [strong / 2, mild / 2, neutral, mild / 2, strong / 2]


def history(q, y, observe, player_game, turn, weights, opposite=False):
    """At each query use just the revealed events on strictly earlier turns."""
    require(np.all((q >= 0) & (q <= 1)) and np.isin(y, [0, 1]).all(), "Bad probabilities")
    require(np.all(np.asarray(weights) > 0) and np.isclose(sum(weights), 1), "Bad prior")
    require(np.array_equal(weights, weights[::-1]), "Population shift at turn one")
    require(np.all(turn >= 1) and np.all(player_game >= 0), "Bad timeline")
    order = np.lexsort((turn, player_game))
    groups = player_game[order]
    index = np.flatnonzero(np.r_[True, np.diff(groups) != 0])
    by_player = dict(zip(groups[index].tolist(), np.split(order, index[1:]), strict=True))
    result = q.copy()
    for game, rows in by_player.items():
        require(np.all(np.diff(turn[rows]) > 0), "Duplicate player decision")
        source = by_player.get(game ^ int(opposite))
        if source is None:
            continue
        events = source[observe[source]]
        if not len(events):
            continue
        increments = np.log1p((y[events] - q[events])[:, None] * TILT)
        totals = np.vstack((np.zeros(len(TILT)), increments.cumsum(0)))
        before = np.searchsorted(turn[events], turn[rows], side="left")
        log_weights = np.log(weights) + totals[before]
        odds = np.exp(log_weights - log_weights.max(1, keepdims=True))
        tilt = (odds @ TILT) / odds.sum(1)
        tilt[before == 0] = 0
        result[rows] += q[rows] * (1 - q[rows]) * tilt
    return result


@dataclass
class Task:
    probability: np.ndarray
    eligible: np.ndarray
    context: np.ndarray


def tasks(x, kind, move):
    """Build all three forecasts without consuming any outcome metadata."""
    require(len(x) == len(kind) == len(move), "Mismatched examples")
    board = x[:, :-GLOBAL].reshape(-1, 12, ROW)
    active, foe = board[:, 0], board[:, 6]
    g = x[:, -GLOBAL:]
    known = active[:, 1:5].long()
    require(known.min() >= 0 and known.max() < move.shape[1], "Unknown move token")
    distinct = known.sort(1).values
    require(not torch.any((distinct[:, :-1] == distinct[:, 1:]) & (distinct[:, :-1] > 0)),
            "Repeated public move")
    count = (known > 0).sum(1)
    seen = (move.double().softmax(1).gather(1, known) * (known > 0)).sum(1)
    probabilities = (kind.double().softmax(1)[:, 2], kind[:, :2].double().softmax(1)[:, 1], seen)
    masks = (g[:, 14] < 0.5, g[:, 10] < 0.5, (count >= 1) & (count < 4))
    shared = torch.cat((active[:, [6, 53, 54, 55, 56, 57, 61, 62, 83, 84, 85]],
                        foe[:, [6, 61, 62, 83, 84, 85]], g[:, [0, 1, 8, 9, 10, 11, 12, 13,
                        16, 17, 24, 25, 26, 27, 28, 29, 41, 42]]), 1).double().numpy()
    return {key: Task(p.numpy(), use.numpy(), shared)
            for key, p, use in zip(TASKS, probabilities, masks, strict=True)}


def observed(key, meta, x):
    """Labels for scoring or an already completed public turn only."""
    move = meta[:, 6] != 2
    labels = {"switch": ~move, "tera": meta[:, 6] == 1,
              "seen": (x[:, 1:5].long() == meta[:, 7:8]).any(1) & move}
    eligible = torch.ones_like(move) if key == "switch" else move
    return labels[key].double().numpy(), eligible.numpy()


def fit(task, y, observed_mask, player_game):
    use = observed_mask & task.eligible
    p = task.probability[use].clip(1e-12, 1 - 1e-12)
    c = task.context[use]
    ids = player_game[use]
    design = fit_static(p, c, y[use], ids // 2)
    q = static(design, p, c)
    return dict(context=design, simple=fit_static(p, c[:, :0], y[use], ids // 2),
                prior=prior(q, y[use], ids), n=int(use.sum()))


def estimates(fitted, task, y, observed_mask, player_game, turn):
    use = task.eligible
    p, c = task.probability[use].clip(1e-12, 1 - 1e-12), task.context[use]
    output = {k: task.probability.copy() for k in MODES}
    output["simple"][use] = static(fitted["simple"], p, c[:, :0])
    output["context"][use] = static(fitted["context"], p, c)
    for label in ("online", "opposite"):
        extrapolated = history(output["context"], y, use & observed_mask, player_game, turn,
                               fitted["prior"], opposite=label == "opposite")
        output[label][use] = extrapolated[use]
    return output


def distributions(x, original, changes):
    """Reallocate class mass, retaining destination and within-class odds."""
    k, m, d, _ = original
    base = k.double().softmax(1)
    pi = torch.as_tensor(changes["switch"], dtype=torch.double)
    tera = torch.as_tensor(changes["tera"], dtype=torch.double)
    mass = torch.as_tensor(changes["seen"], dtype=torch.double)
    require(all(t.shape == (len(x),) and ((t >= 0) & (t <= 1)).all() for t in (pi, tera, mass)),
            "Not a probability vector")
    require((pi[x[:, -GLOBAL + 14] == 1] == base[x[:, -GLOBAL + 14] == 1, 2]).all(),
            "Switch into an empty bench")
    require((tera[x[:, -GLOBAL + 10] == 1] == k[:, :2].double().softmax(1)[x[:, -GLOBAL + 10] == 1, 1]).all(),
            "Spending Tera twice")
    kind = torch.stack(((1 - pi) * (1 - tera), (1 - pi) * tera, pi), 1)
    moves = m.double().softmax(1)
    shown = x[:, 1:5].long()
    known = torch.zeros_like(moves, dtype=torch.bool).scatter_(1, shown, True)
    known[:, 0] = False
    before = (moves * known).sum(1)
    use = (known.sum(1) > 0) & (known.sum(1) < 4)
    # Sum unknown probabilities directly to avoid cancellation at high confidence.
    rest = (moves * ~known).sum(1)
    require(((before[use] > 0) & (rest[use] > 0)).all(), "Lost move support")
    ratio = torch.where(known[use], (mass[use] / before[use])[:, None],
                        ((1 - mass[use]) / rest[use])[:, None])
    moves[use] *= ratio
    dest = d.double().softmax(1)
    for table in [kind, moves, dest]:
        require(torch.isfinite(table).all() and (table >= 0).all()
                and (table.sum(1) - 1).abs().max() < 1e-9, "Distribution lost mass")
    return kind, moves, dest
