"""Recurrent public information from each player, updated only after a turn.

The same model is shared by the two sides. The index map contains no
label, name, outcome, private request, current opposing action or rating.
"""
from dataclasses import dataclass

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.rnn import PackedSequence

from expert_controls import require
from response_calibration import TASKS, estimates, observed

HIDDEN = 12
ARMS = ("context", "previous", "recurrent")


@dataclass
class Timeline:
    packed: torch.Tensor
    sizes: torch.Tensor
    previous: torch.Tensor


def timeline(player, turn):
    """Build a ragged sequence per game and seat, pointing to STRICTLY older rows."""
    require(player.shape == turn.shape and player.ndim == 1 and len(player) and
            np.issubdtype(player.dtype,np.integer) and np.issubdtype(turn.dtype,np.integer) and
            (player >= 0).all() and (turn >= 1).all() and player.max() < 100000000 and turn.max() <= 10000,
            "Invalid timeline")
    identity = player.astype(np.int64)
    stride = int(turn.max()) + 1
    code = identity * stride + turn
    order = np.argsort(code)
    serial = code[order]
    require((np.diff(serial)>0).all(), "Repeated decision")
    _, groups, sizes = np.unique(identity,return_inverse=True,return_counts=True)
    inside = np.empty_like(order)
    inside[order] = np.arange(len(order))-np.repeat(sizes.cumsum()-sizes, sizes)
    # At step t the active batch is a prefix of the step t-1 batch.
    packed = np.lexsort((identity, -sizes[groups], inside))
    lengths = np.bincount(inside)
    position = np.empty_like(order)
    position[packed] = np.arange(len(order))+1
    previous = []
    for role in (0,1):
        sought = identity ^ role
        index = np.searchsorted(serial, sought * stride + turn, side="left")-1
        found = order[index.clip(min=0)]
        valid = (index >= 0) & (identity[found] == sought)
        require((turn[found[valid]] < turn[valid]).all(), "Future information")
        previous.append(np.where(valid, position[found], 0))
    return Timeline(torch.from_numpy(packed), torch.from_numpy(lengths),
                    torch.from_numpy(np.column_stack(previous)))


@dataclass
class Examples:
    # 'current' is visible now. 'completed' enters only the next history.
    current: torch.Tensor
    completed: torch.Tensor
    baseline: np.ndarray
    eligible: np.ndarray
    label: torch.Tensor
    mask: torch.Tensor
    game: np.ndarray
    seat: np.ndarray
    turn: np.ndarray


def examples(meta, x, bank, calibration, qualities):
    player = (meta[:,0]*2+meta[:,5]).numpy()
    seq = meta[:,4].numpy()
    original, predicted, eligible, revealed, observed_label = [], [], [], [], []
    for key in TASKS:
        task = bank[key]
        y, used = observed(key,meta,x)
        # The old estimator also enforces a strict previous-turn barrier.
        p = estimates(calibration[key], task, y, used, player, seq)["online"]
        original.append(task.probability)
        predicted.append(p)
        eligible.append(task.eligible)
        observed_label.append(y)
        revealed.append(used & task.eligible)
    label = np.column_stack(observed_label)
    mask = np.column_stack(revealed)
    prior = np.column_stack(predicted)
    active = np.column_stack(eligible)
    require(((0 <= prior) & (prior <= 1)).all(), "Invalid starting forecast")
    # Static board, raw probabilities, earlier posterior and public availability.
    current = np.column_stack((bank["switch"].context, *original, prior, active))
    mechanics = qualities[meta[:,7].numpy()]
    require(not mechanics[meta[:,6].numpy()==2].any(), "Invalid switch attributes")
    completed = np.column_stack((current, label, mask, (label - prior)*mask, mechanics))
    require(np.isfinite(completed).all(), "Nonfinite history")
    return Examples(torch.from_numpy(current).float(), torch.from_numpy(completed).float(),
                    prior, active, torch.from_numpy(label).float(), torch.from_numpy(mask).float(),
                    meta[:,0].numpy(),player,seq)


class Reader(nn.Module):
    def __init__(self, now, reveal):
        super().__init__()
        self.encoder = nn.GRU(reveal, HIDDEN)
        self.readout = nn.Sequential(nn.Linear(now+2*HIDDEN,16),nn.Tanh(),nn.Linear(16,3))
        nn.init.zeros_(self.readout[-1].weight)
        nn.init.zeros_(self.readout[-1].bias)

    def response(self, current, states):
        # All methods use the same readout and bounded log-odds adjustment.
        raw = self.readout(torch.cat((current,states.flatten(1)),1))
        return 1.5*torch.tanh(raw/1.5)

    def forward(self, current, completed, layout, arm, swap=False):
        require(arm in ARMS and len(completed)==len(current)==len(layout.packed), "Invalid batch")
        if arm == "context":
            states = current.new_zeros((len(current),2,HIDDEN))
        else:
            inputs = completed[layout.packed]
            if arm == "previous":
                output = self.encoder(inputs.unsqueeze(0))[0][0]
            else:
                seq = PackedSequence(inputs,layout.sizes)
                output = self.encoder(seq)[0].data
            states = F.pad(output,(0,0,1,0))[layout.previous]
        return self.response(current, states.flip(1) if swap else states)

    @torch.no_grad()
    def chronological(self, current, completed, identities, turns, arm):
        """Independent slow replay without ragged sorting or any future rows."""
        require(arm in ARMS, "Invalid readout")
        state, result = {}, current.new_zeros((len(current),3))
        zero = current.new_zeros((HIDDEN,))
        for game in np.unique(identities//2):
            selection = np.flatnonzero(identities//2 == game)
            state.clear()
            for t in np.unique(turns[selection]):
                ix = selection[turns[selection]==t]
                for i in ix:
                    seat = int(identities[i])
                    h = torch.stack([state.get(seat ^ other,zero) for other in [0,1]])
                    result[i] = self.response(current[i:i+1],h[None])[0]
                for i in ix:
                    seat = int(identities[i])
                    if arm != "context":
                        before = state.get(seat,zero) if arm == "recurrent" else zero
                        update = self.encoder(completed[i][None,None],before[None,None])
                        state[seat] = update[1][0,0]
        return result


def batch(data, ids):
    require(len(np.unique(ids))==len(ids) and len(ids)>0,"Duplicate batch")
    take = np.flatnonzero(np.isin(data.game,ids))
    layout = timeline(data.seat[take],data.turn[take])
    groups, inverse = np.unique(data.game[take],return_inverse=True)
    require(len(groups)==len(ids),"Missing game")
    mass = 1./(len(ids)*np.bincount(inverse)[inverse])
    weight = torch.from_numpy(mass).float()[:,None]
    prior = torch.logit(torch.from_numpy(data.baseline[take]).clamp(1e-12,1-1e-12)).float()
    return take,layout,prior,weight


def fit(data, arm, seed):
    torch.manual_seed(seed)
    model = Reader(data.current.shape[1],data.completed.shape[1])
    optimizer = torch.optim.AdamW(model.parameters(),lr=.007,weight_decay=.05)
    games = np.unique(data.game)
    random = np.random.default_rng(seed)
    history = []
    for epoch in range(10):
        epoch_loss = 0.
        for ids in np.array_split(random.permutation(games),max(1,(len(games)+47)//48)):
            i,layout,prior,weight = batch(data,ids)
            optimizer.zero_grad(set_to_none=True)
            delta = model(data.current[i],data.completed[i],layout,arm)
            loss = F.binary_cross_entropy_with_logits(prior + delta, data.label[i], reduction="none")
            effective = weight * data.mask[i]
            objective = ((loss+.02*delta.square())*effective).sum()
            require(bool(torch.isfinite(objective)), "Unstable memory update")
            objective.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),1.,error_if_nonfinite=True)
            optimizer.step()
            epoch_loss += float((loss.detach()*effective).sum()) * len(ids)/len(games)
        history.append(epoch_loss)
    return model.eval(), history
