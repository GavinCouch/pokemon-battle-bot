"""Offset for voluntary switch odds from the last resolved decision of each side.

Only an earlier public order may enter history. The board and action tables
are independent of the active player's private request. Each seat speaks
from its own perspective. The forecast only redistributes class mass.
"""
import numpy as np

from battle_memory import timeline
from expert_controls import require
from expert_model import ROW
from response_calibration import fit_static, logit, sigmoid, standardized

ARMS = ("context", "actor", "rival", "orders", "both")
BASE = 35
DETAILS = 24


def prior_rows(seats, turns):
    layout = timeline(seats, turns)
    return np.r_[-1, layout.packed.numpy()][layout.previous.numpy()]


def serial_rows(seats, turns, reverse):
    """Chronological reference using no lookup into the end of the battle."""
    seen, positions = {}, np.full((len(seats), 2), -1, dtype=int)
    order = np.lexsort((-seats if reverse else seats, turns, seats // 2))
    same = (seats[order[1:]] // 2 == seats[order[:-1]] // 2) & (np.diff(turns[order]) == 0)
    for batch in np.split(order, np.flatnonzero(~same) + 1):
        for i in batch:
            positions[i] = [seen.get(int(seats[i]) ^ w, -1) for w in (0,1)]
        for i in batch:
            seen[int(seats[i])] = i
    return positions


def effects(board, turns, seats, label, qualities, older):
    """Rows in the feature output never read the current action."""
    n = len(board)
    require(label.shape == (n,3) and qualities.shape == (n,DETAILS) and
            older.shape == (n,2) and np.issubdtype(older.dtype,np.integer) and
            ((older >= -1) & (older < n)).all(), "Bad recent actions")
    token = board[:, [0, 6*ROW]]
    hp = board[:, [6, 6*ROW+6]].astype(np.float64)
    require(((hp >= 0) & (hp <= 1.)).all(), "Invalid displayed HP")
    columns = []
    for k in range(2):
        prev = older[:,k]
        ok = prev >= 0
        j = prev[ok]
        require((turns[j] < turns[ok]).all() and (seats[j] == (seats[ok] ^ k)).all(),
                "History from another battle or unobserved turn")
        age = (turns[ok]-turns[j]).astype(np.float64)
        # Earlier rows use the acting player's perspective. Orient today's
        # board likewise before testing whether the active slot changed.
        sides = [k, 1-k]
        same = token[ok][:,sides] == token[j]
        change = same * (hp[ok][:,sides] - hp[j])
        switched, tera, known = label[j].T
        part = np.column_stack((np.ones(len(j)), age == 1, 1.0/age,
                                switched, tera, known, ~same, change, qualities[j]))
        out = np.zeros((n, part.shape[1]))
        out[ok] = part
        columns.append(out)
    return np.stack(columns,axis=1)


def design(now, history, arm):
    require(arm in ARMS and history.shape == (len(now),2,10+DETAILS) and
            now.shape == (len(now),BASE), "Wrong switch features")
    actor, rival = history[:,0], history[:,1]
    if arm == "context":
        return now
    if arm in ("actor","rival"):
        return np.column_stack((now, actor if arm == "actor" else rival))
    together = (actor[:,1]*rival[:,1])[:,None]
    paired = together * np.column_stack((actor[:,3]*rival[:,3], actor[:,3], rival[:,3]))
    if arm == "orders":
        return np.column_stack((now,actor[:,:6],rival[:,:6],paired))
    # Slot turnover may reflect a KO, a switch, a pivot or a forced move.
    extra = together * np.column_stack((actor[:,3]*rival[:,6],rival[:,3]*actor[:,6],
                                       actor[:,6]*rival[:,6]))
    return np.column_stack((now,actor,rival,paired,extra))


def features(data, x):
    history = effects(x.numpy(),data.turn,data.seat,data.label.numpy(),
                      data.completed[:,-DETAILS:].numpy(),prior_rows(data.seat,data.turn))
    return data.current[:,:BASE].numpy().astype(np.float64), history


def fit(data, x):
    now, history = features(data,x)
    valid = data.eligible[:,0]
    require(data.mask[valid,0].all(), "Missing voluntary switch target")
    return {arm:fit_static(data.baseline[valid,0].clip(1e-12,1-1e-12),design(now,history,arm)[valid],
                           data.label.numpy()[valid,0],data.game[valid]) for arm in ARMS}


def corrected(baseline, eligible, inputs, coef):
    out = baseline.copy()
    use = eligible[:,0]
    p = baseline[use,0].clip(1e-12,1-1e-12)
    scale = np.asarray(coef["scale"])
    mean = np.asarray(coef["mean"])
    beta = np.asarray(coef["coefficients"])
    width = inputs.shape[1]
    require(mean.shape == scale.shape == (width,) and beta.shape == (width+2,) and
            np.isfinite(mean).all() and np.isfinite(scale).all() and np.isfinite(beta).all()
            and (scale >= .049).all(), "Bad switch weights")
    offset = standardized(p, inputs[use], mean, scale) @ beta
    out[use,0] = sigmoid(logit(p) + offset.clip(-1.5,1.5))
    require(np.isfinite(out).all() and ((out>=0)&(out<=1)).all(), "Nonfinite forecast")
    return out
