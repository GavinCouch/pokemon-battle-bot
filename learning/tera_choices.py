"""Dependence between Tera use and move choice, preserving both marginals.

Inference uses only public features and static vocabulary attributes. The
observed order is used solely when constructing training labels or scores.
"""

import numpy as np

from expert_controls import require
from expert_model import ROW, MOVES
from response_calibration import logit, sigmoid

# 24 shared move properties, Tera Blast, STAB, resisted, super-effective,
# immune, publicly revealed, last shown. All move indices start at one.
SIZE, BLAST = 31, 24


class Attributes:
    def __init__(self, model, blast):
        require(0 < blast < MOVES, "Invalid move id")
        self.base = np.column_stack((
            model.qualities.detach().numpy().astype(float), np.arange(MOVES) == blast
        ))
        self.types = model.tags[:, 1].detach().numpy()
        self.chart = model.chart.detach().numpy().astype(float)
        require(self.base.shape == (MOVES, 25) and self.chart.shape == (18, 18) and
                np.isin(self.types, range(19)).all(), "Incompatible vocabulary")

    def matchup(self, public):
        a = public[:, 17:35]
        b = public[:, 6*ROW+17:6*ROW+35]
        table = b @ self.chart.T
        effects = np.stack((a, np.clip(-table,0,2), np.clip(table,0,2), table <= -3), axis=2)
        return np.pad(effects, ((0,0),(0,1),(0,0)))

    @staticmethod
    def tokens(public):
        shown, last = public[:, 1:5].astype(int), public[:, 5].astype(int)
        require(((shown >= 0) & (shown < MOVES)).all() and ((last >= 0) & (last < MOVES)).all(),
                "Invalid public move")
        sorted_ids = np.sort(shown, axis=1)
        require(not ((sorted_ids[:, :-1] == sorted_ids[:, 1:]) & (sorted_ids[:, 1:] > 0)).any(),
                "Repeated public move id")
        return shown, last

    def training(self, public, probabilities, move):
        """Gradient features at independence, evaluated only on training rows."""
        n = len(public)
        require(probabilities.shape == (n, MOVES) and move.shape == (n,)
                and ((move > 0) & (move < MOVES)).all(), "Missing observed order")
        np.testing.assert_allclose(probabilities.sum(1), 1., atol=2e-12, rtol=0.)
        index = np.arange(n)
        matchup = self.matchup(public)
        shown, last = self.tokens(public)
        kind = self.types[move]
        mass = np.zeros((n, 19))
        for i in range(19):
            mass[:, i] = probabilities[:, self.types == i].sum(1)
        picked = np.column_stack((self.base[move], matchup[index, kind],
                                  (shown == move[:, None]).any(1), last == move))
        expected = np.column_stack((
            probabilities @ self.base,
            np.einsum("bf,bfi->bi", mass, matchup),
            (probabilities[index[:, None], shown] * (shown > 0)).sum(1),
            probabilities[index, last] * (last > 0),
        ))
        return picked - expected

    def score(self, public, coefficients):
        """Score every vocabulary entry before reading the current decision."""
        require(coefficients.shape == (SIZE,), "Missing coefficients")
        by_type = self.matchup(public) @ coefficients[25:29]
        delta = by_type[:, self.types] + (self.base @ coefficients[:25])[None, :]
        shown, last = self.tokens(public)
        row = np.arange(len(public))
        for j, token in enumerate([*shown.T, last]):
            delta[row, token] += (token > 0) * coefficients[30 if j == 4 else 29]
        return delta


def solve(design, probability, tera, game, penalty=4.0):
    require(design.ndim == 2 and len(design) > 0 and np.isfinite(design).all() and
            len(design) == len(probability) == len(tera) == len(game), "Invalid training examples")
    require(penalty > 0 and np.isin(tera, [0,1]).all() and
            ((probability > 0) & (probability < 1)).all(), "Bad offset or target")
    group = np.unique(game, return_inverse=True)[1]
    mass = 25.0 / np.bincount(group)[group]
    offset = logit(probability)
    beta = np.zeros(design.shape[1])

    def objective(b):
        log_odds = offset + design @ b
        return mass @ (np.logaddexp(0, log_odds) - tera * log_odds) + penalty * (b @ b) / 2

    for _ in range(60):
        q = sigmoid(offset + design @ beta)
        grad = design.T @ (mass * (q - tera)) + penalty * beta
        if np.abs(grad).max() < 2e-6:
            return beta
        hessian = (design.T * (mass * q * (1-q))) @ design + np.eye(len(beta)) * penalty
        direction = np.linalg.solve(hessian, grad)
        step, start = 1., objective(beta)
        while objective(beta - step * direction) > start + 1e-10:
            step *= .5
            require(step > 1e-7, "Tera update increased loss")
        beta -= step * direction
    raise ValueError("No convergence")


def project(move, tera, score):
    """P(Tera | move, stay) without changing the probability of staying in.

    Each row gets its own common odds multiplier s. The weighted sum of
    s*r / (1 + s*r) is increasing and concave in s. Newton steps approach
    the root from below starting at zero. Reflect probabilities above 1/2.
    """
    n = len(move)
    require(move.ndim == 2 and move.shape == score.shape and tera.shape == (n,) and
            n > 0 and np.isfinite(score).all() and (move >= 0).all() and
            ((tera >= 0) & (tera <= 1)).all(), "Invalid Tera projection")
    np.testing.assert_allclose(move.sum(1), 1., atol=2e-12, rtol=0.)
    reflect = tera > .5
    target = np.where(reflect, 1. - tera, tera)
    odds = np.exp(np.where(reflect[:, None], -score, score).clip(-7., 7.))
    scale = target / (move * odds).sum(1)
    for _ in range(40):
        value = odds * scale[:, None]
        denom = 1. + value
        q = value / denom
        error = target - (move * q).sum(1)
        if np.all(np.abs(error) <= np.maximum(1e-14 * target, 1e-300)):
            result = np.where(reflect[:,None], 1. - q, q)
            require(((result >= 0.) & (result <= 1.)).all(), "Negative probability")
            np.testing.assert_allclose((result * move).sum(1), tera, rtol=0., atol=3e-12)
            return result
        derivative = (move * odds / denom**2).sum(1)
        scale = np.maximum(0., scale + error / derivative)
    raise ValueError("Marginal mismatch")
