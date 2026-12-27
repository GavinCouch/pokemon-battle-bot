"""Experimental public-action forecaster for prefiltered OU replays.

A species backoff prior and all learned parameters use the training fold
only. Outcome, rating, game number, seat and future events are never inputs.
A forecast is not a value estimate and does not certify legal actions.
"""
import argparse
import hashlib
import json
from pathlib import Path
import time

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from safetensors.torch import save_file
from expert_corpus import verify

PIN = 'fffbaec21d70695badea6bdf6b6c2d2747c56954'
ARCH = 'ou-public-v1'
TACTICAL = 'ou-public-v2'
MECHANICS = 'ou-public-v3'
SPECIES, MOVES, FAMILIES = 2048, 1024, 28
ROW, GLOBAL = 88, 48
WIDTH = 12 * ROW + GLOBAL
HEADER = 10


def dataset(path, split, cohort='all'):
    read = np.memmap(path, dtype='<f4', mode='r')
    rows = read.reshape((-1, WIDTH + HEADER))
    mask = rows[:, 1] == split
    if cohort == 'knockout':
        mask &= rows[:, 3] == 1
    elif cohort == '1900':
        mask &= rows[:, 2] >= 1
    elif cohort != 'all':
        raise ValueError('Unknown cohort')
    selected = torch.from_numpy(rows[mask])
    meta, x = selected[:, :HEADER].long(), selected[:, HEADER:].contiguous()
    if not len(meta) or not torch.isfinite(x).all():
        raise ValueError('Empty or nonfinite data')
    mons = x[:, :-GLOBAL].reshape(-1, 12, ROW)
    switch = meta[:, 6] == 2
    if not (torch.all((mons[:, :, 0] >= 1) & (mons[:, :, 0] < SPECIES))
            and torch.all((mons[:, :, 1:6] >= 0) & (mons[:, :, 1:6] < MOVES))
            and torch.all((meta[:, 6] >= 0) & (meta[:, 6] <= 2))
            and torch.all((meta[:, 7] > 0) == ~switch) and torch.all(meta[:, 7] < MOVES)
            and torch.all((meta[:, 8] > 0) == switch) and torch.all(meta[:, 8] <= 5)
            and torch.all((meta[:, 9] > 0) == ~switch) and torch.all(meta[:, 9] < FAMILIES)
            and torch.all(mons[torch.arange(len(x)), meta[:, 8], 7] == 1)
            and torch.all(x[meta[:, 6] == 1, -GLOBAL+10] == 0)):
        raise ValueError('Inconsistent public tokens, Tera or switch targets')
    return meta, x


def species_prior(species, target, width, smoothing=24):
    count = torch.bincount(species * width + target,
                           minlength=SPECIES * width).reshape(SPECIES, width).float()
    backoff = count.sum(0) + 0.05
    count += smoothing * (backoff / backoff.sum())
    return (count / count.sum(1, keepdim=True)).log()


class Expert(nn.Module):
    """Shared member encoder and permutation-equivariant switch selector."""

    def __init__(self, tactical=False, mechanics=False):
        super().__init__()
        self.sp = nn.Embedding(SPECIES, 16, padding_idx=0)
        self.mv = nn.Embedding(MOVES, 12, padding_idx=0)
        self.member = nn.Linear(ROW-6+16+24, 64)
        self.context = nn.Linear(64*4 + GLOBAL, 128)
        self.refine = nn.Linear(128, 96)
        self.kind = nn.Linear(96, 3)
        self.move_head = nn.Linear(96, MOVES)
        self.family = nn.Linear(96, FAMILIES)
        self.query = nn.Linear(96, 32)
        self.key = nn.Linear(64, 32)
        self.destination = nn.Linear(32, 1)
        self.drop = nn.Dropout(0.15)
        if mechanics:
            self.effects = nn.Linear(96, 24)
            self.register_buffer('qualities', torch.zeros(MOVES, 24))
        if tactical or mechanics:
            self.factors = nn.Linear(96, 8)
            # Fixed vocabulary metadata, separate from trainable tensors.
            self.register_buffer('chart', torch.zeros(18, 18))
            self.register_buffer('tags', torch.zeros(MOVES, 2, dtype=torch.long))
        self.register_buffer('prior', torch.zeros(SPECIES, MOVES))

    @torch.no_grad()
    def initialize(self, meta, x):
        mons = x[:, :-GLOBAL].reshape(-1, 12, ROW)
        known = meta[:, 6] != 2
        self.prior.copy_(species_prior(x[known, 0].long(), meta[known, 7], MOVES, 16))
        for table, tokens in [(self.sp, mons[:, :, 0]), (self.mv, mons[:, :, 1:6])]:
            counts = torch.bincount(tokens.long().flatten(), minlength=table.num_embeddings)
            table.weight[counts == 0] = 0

    def vocabulary(self, path):
        vocab = json.loads(path.read_text())
        if vocab['revision'] != PIN:
            raise ValueError('Wrong type chart')
        table = torch.tensor(vocab['chart'])
        self.chart.copy_(table.clamp_min(1/32).log2())
        if hasattr(self, 'effects'):
            self.qualities.copy_(torch.tensor(vocab['qualities']))
        self.tags.copy_(torch.tensor(vocab['tags'], dtype=torch.long))

    def adjustment(self, board, z, family):
        # One set of coefficients per position. Reuse them across related
        # attacks and rare species. Unseen moves remain possible.
        coef = self.factors(z)
        enemy = board[:, 6:]
        chart = enemy[:, :, 17:35] @ self.chart.T
        active = chart[:, 0]
        alive = enemy[:, 1:, 7:8]
        cover = torch.stack(((active <= -3).float(), (-active).clamp(0,2),
                             active.clamp(0,2), board[:, 0, 17:35],
                             ((chart[:, 1:] < 0)*alive).sum(1)/5,
                             ((chart[:, 1:] > 0)*alive).sum(1)/5), dim=1)
        types = (cover * coef[:, :6, None]).sum(1)
        extras = F.pad(types, (0,1))[:, self.tags[:, 1]] + family[:, self.tags[:, 0]]*0.35
        moves = board[:, 0, 1:6].long()
        reveal = torch.cat((coef[:, 6:7].expand(-1,4), coef[:, 7:8]), dim=1)
        # The same token may occur in the four seen moves and the last move.
        # Never add anything for missing token zero.
        if hasattr(self, 'effects'):
            extras = extras + self.effects(z) @ self.qualities.T
            # Once revealed, an uncommon move's presence on this user is
            # no longer unlikely. Reserve some mass for unexpected moves.
            known = moves[:, :4]
            prior = self.prior[board[:, 0, 0].long()].gather(1, known)
            scarcity = (1 - (known != 0).float().sum(1, keepdim=True)*0.25).clamp_min(1/128).log()
            known_offset = -0.8 * (prior+2.) - scarcity
            reveal = reveal + F.pad(known_offset,(0,1))
        return extras.scatter_add(1, moves, reveal*(moves!=0))

    def forward(self, x):
        m = x[:, :-GLOBAL].reshape(-1, 12, ROW)
        g = x[:, -GLOBAL:]
        sp = m[:, :, 0].long()
        revealed = self.mv(m[:, :, 1:6].long())
        encoded = torch.cat((self.sp(sp), revealed[:, :, :4].sum(2)*0.5,
                             revealed[:, :, 4], m[:, :, 6:]), dim=2)
        h = self.drop(F.relu(self.member(encoded)))
        pool = (h * m[:, :, 7:8]).reshape(-1, 2, 6, 64).sum(2) / 6
        board = torch.cat((h[:, 0], h[:, 6], pool.flatten(1), g), dim=1)
        z = self.drop(F.relu(self.context(board)))
        z = self.drop(F.relu(self.refine(z)))
        switch = self.destination(F.relu(self.query(z)[:, None] + self.key(h[:, 1:6]))).squeeze(-1)
        switch = switch.masked_fill(m[:, 1:6, 7] < 0.5, -100.)
        invalid = torch.stack((g[:, 10] < -1, g[:, 10] > 0.5, g[:, 14] > 0.5), dim=1)
        kind = self.kind(z).masked_fill(invalid, -100.)
        move = self.move_head(z) + self.prior[sp[:, 0]]
        family = self.family(z)
        if hasattr(self, 'factors'):
            move = move + self.adjustment(m, z, family)
        return kind, move, switch, family


def losses(logits, meta):
    kind, move, dest, family = logits
    k, m, d, f = meta[:, 6:10].unbind(1)
    def ce(pred, target):
        return F.cross_entropy(pred, target, reduction='none')
    move_loss = ce(move, m) * (k != 2)
    dest_loss = ce(dest, (d-1).clamp_min(0)) * (k == 2)
    family_loss = ce(family, f) * (k != 2)
    return ce(kind, k), move_loss, dest_loss, family_loss


@torch.no_grad()
def forecast(model, x, batch=1024):
    model.eval()
    device = next(model.parameters()).device
    return tuple(torch.cat(blocks).cpu() for blocks in zip(*(model(chunk.to(device)) for chunk in x.split(batch))))


def evaluate(logits, meta):
    k, m, d, f = meta[:, 6:10].unbind(1)
    kind, move, dest, family = logits
    l = losses(logits, meta)
    ordinary = k != 2
    p = kind.softmax(-1)
    return dict(n=len(k), games=int(meta[:, 0].unique().numel()),
                joint=float(sum(l[:3]).mean()), kind=float(l[0].mean()),
                brier=float((p - F.one_hot(k, 3)).square().sum(1).mean()),
                switch_brier=float((p[:, 2] - (~ordinary).float()).square().mean()),
                tera_brier=float((p[:, 1] - (k == 1).float()).square().mean()),
                kind_acc=float((p.argmax(1) == k).float().mean()),
                move=float(l[1][ordinary].mean()), dest=float(l[2][~ordinary].mean()),
                move_acc=float((move.argmax(1) == m)[ordinary].float().mean()),
                dest_acc=float((dest.argmax(1) == d-1)[~ordinary].float().mean()),
                family_acc=float((family.argmax(1) == f)[ordinary].float().mean()))


def train(args):
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    start = time.monotonic()
    verify(args.rows)
    args.out.mkdir(exist_ok=False, parents=True)
    meta, x = dataset(args.rows, 0, args.cohort)
    valid, vx = dataset(args.rows, 1)
    if args.mechanics and not args.vocabulary:
        raise ValueError('Mechanics need the pinned move vocabulary')
    model = Expert(tactical=bool(args.vocabulary), mechanics=args.mechanics)
    if args.vocabulary:
        model.vocabulary(args.vocabulary)
    model.initialize(meta, x)
    device = torch.device(args.device)
    model.to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=0.003, weight_decay=0.03)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs, eta_min=0.0003)
    # Reduce domination by long stalls. Keep pregame skill as a small
    # sample weight, never as a model feature. Both seats can teach.
    count = torch.bincount(meta[:, 0])[meta[:, 0]]
    w = (48/count.float()).sqrt().clamp(0.5, 2.) * (1 + 0.15*meta[:, 2])
    w /= w.mean()
    records = []
    best, saved = float('inf'), None
    tx, ty, tw = x.to(device), meta.to(device), w.to(device)
    print(args.cohort, len(x), 'choices', len(meta[:, 0].unique()), 'games', device, flush=True)
    for epoch in range(args.epochs):
        model.train()
        for idx in torch.randperm(len(x)).to(device).split(args.batch):
            loss = losses(model(tx[idx]), ty[idx])
            total = ((loss[0] + 0.6*loss[1] + loss[2] + 0.25*loss[3])*tw[idx]).mean()
            opt.zero_grad(set_to_none=True)
            total.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.)
            opt.step()
        schedule.step()
        metrics = evaluate(forecast(model, vx), valid)
        records.append(dict(epoch=epoch+1, **metrics))
        if metrics['joint'] < best:
            best, best_epoch = metrics['joint'], epoch+1
            saved = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        print(epoch+1, *(round(metrics[k], 5) for k in ('joint','brier','move_acc','dest_acc')),
              round(time.monotonic()-start, 2), flush=True)
    if saved is None or not all(torch.isfinite(t).all() for t in saved.values()):
        raise ValueError('Training failed')
    filename = args.out / 'expert.safetensors'
    arch = MECHANICS if args.mechanics else TACTICAL if args.vocabulary else ARCH
    save_file(saved, filename, metadata=dict(revision=PIN, architecture=arch, format='gen9ou'))
    with filename.open('rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    result = dict(validation=records, best_epoch=best_epoch, sha256=digest,
                  cohort=args.cohort, train_rows=len(x), train_games=len(meta[:, 0].unique()),
                  batch=args.batch, seed=args.seed, device=str(device), torch=str(torch.__version__),
                  parameters=sum(p.numel() for p in model.parameters()))
    (args.out/'validation.json').write_text(json.dumps(result, indent=2)+'\n')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('rows', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--mechanics', action='store_true')
    p.add_argument('--vocabulary', type=Path)
    p.add_argument('--seed', type=int, default=271231)
    p.add_argument('--threads', type=int, default=4)
    p.add_argument('--batch', type=int, default=768)
    p.add_argument('--epochs', type=int, default=24)
    p.add_argument('--device', choices=('mps','cpu'), default='cpu')
    p.add_argument('--cohort', choices=('all','knockout','1900'), default='all')
    train(p.parse_args())
