"""Offline forecast scoring, game-cluster intervals and native inference parity."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
from safetensors.torch import load_file
from expert_corpus import verify
from expert_replays import digest
import torch

from expert_model import (Expert, MOVES, FAMILIES, dataset, evaluate, forecast,
                          losses, species_prior, GLOBAL, ROW)


def backoff(meta, x, query):
    """Within-species frequencies, with global shrinkage for sparse actors."""
    sp, seen = x[:, 0].long(), query[:, 0].long()
    valid = meta[:, 6] != 2
    kind = species_prior(sp, meta[:, 6], 3)[seen]
    kind[query[:, -GLOBAL+10] == 1, 1] = -100
    kind[query[:, -GLOBAL+14] == 1, 2] = -100
    move = species_prior(sp[valid], meta[valid, 7], MOVES, 16)[seen]
    family = species_prior(sp[valid], meta[valid, 9], FAMILIES)[seen]
    alive = query[:, :-GLOBAL].reshape(-1, 12, ROW)[:, 1:6, 7]
    return kind, move, (alive-1)*100, family


def paired(logits, baseline, labels):
    """Resample games, keeping both seats and all turns together."""
    def measures(pred):
        p = pred[0].softmax(-1)
        k = labels[:, 6]
        one = torch.nn.functional.one_hot(k, 3)
        return torch.stack([sum(losses(pred, labels)[:3]), (p-one).square().sum(1),
                            (p[:, 2]-one[:, 2]).square(), (p[:, 1]-one[:, 1]).square()], dim=1)

    delta = (measures(logits)-measures(baseline)).numpy()
    ids, inv, n = np.unique(labels[:, 0].numpy(), return_inverse=True, return_counts=True)
    sums = np.zeros((len(ids), delta.shape[1]))
    np.add.at(sums, inv, delta)
    rng = np.random.default_rng(271239)
    boot = []
    for _ in range(100):
        sample = rng.integers(0, len(ids), (100, len(ids)))
        boot.append(sums[sample].sum(axis=1) / n[sample].sum(axis=1)[:, None])
    ci = np.quantile(np.concatenate(boot), [0.025, 0.975], axis=0)
    return {k: dict(delta=float(delta[:, i].mean()), interval=ci[:, i].tolist())
            for i, k in enumerate(['joint', 'brier', 'switch_brier', 'tera_brier'])}


def calibration(logits, labels):
    p = logits[0].softmax(-1)
    def report(i):
        bins = []
        for j in range(10):
            use = (p[:, i]*10).long().clamp_max(9) == j
            if use.any():
                bins.append(dict(bin=j, n=int(use.sum()), predicted=float(p[use, i].mean()),
                                 observed=float((labels[use, 6] == i).float().mean())))
        return bins
    return dict(switch=report(2), tera=report(1))


def parity(backend, path, x, pred):
    sample = torch.linspace(0, len(x)-1, min(len(x), 1024)).long()
    raw = subprocess.run([backend, path], input=x[sample].numpy().astype('<f4').tobytes(),
                         stdout=subprocess.PIPE, check=True).stdout
    actual = np.frombuffer(raw, dtype='<f4').reshape(len(sample), -1)
    expected = torch.cat([v[sample] for v in pred], dim=1).numpy()
    np.testing.assert_allclose(actual, expected, rtol=0, atol=0.0001)
    heads = np.cumsum([0]+[v.shape[1] for v in pred])
    for a, b in zip(heads, heads[1:]):
        np.testing.assert_array_equal(actual[:, a:b].argmax(1), expected[:, a:b].argmax(1))
    return dict(samples=len(sample), max_error=float(abs(actual-expected).max()))


def choose(results, rows):
    if not results or len({r['sha256'] for r in results})!=len(results):
        raise ValueError('Provide distinct validation candidates')
    if any(not np.isfinite(r['overall']['joint']) for r in results):
        raise ValueError('Nonfinite validation loss')
    best = min(results, key=lambda r: r['overall']['joint'])
    return dict(selection='minimum validation joint loss across variants',
                sha256=best['sha256'], rows=rows, gameBootstrap=10000, noRetuning=True)


def require_selection(selected, rows, models):
    if (selected.get('rows')!=rows or models!=[selected.get('sha256')]
            or selected.get('noRetuning') is not True or selected.get('gameBootstrap')!=10000
            or selected.get('selection')!='minimum validation joint loss across variants'):
        raise ValueError('Test requires one model with a matching validation selection and corpus')


def main(args):
    verify(args.rows)
    identities=[digest(path) for path in args.models]
    rows=digest(args.rows)
    selection = args.rows.parent/'selection.json'
    if args.test:
        # Verify before the test labels are read. Never rank candidates on test.
        require_selection(json.loads(selection.read_text()), rows, identities)
    elif args.select and selection.exists():
        raise ValueError('A selection already exists for this corpus')
    torch.set_num_threads(3)
    train, tx = dataset(args.rows, 0)
    labels, x = dataset(args.rows, 2 if args.test else 1)
    base = backoff(train, tx, x)
    result = dict(split='test' if args.test else 'validation', baseline=evaluate(base, labels), models=[])
    for path,sha in zip(args.models,identities):
        state = load_file(path)
        model = Expert(tactical='factors.weight' in state, mechanics='effects.weight' in state)
        model.load_state_dict(state)
        pred = forecast(model, x)
        if digest(path)!=sha:
            raise ValueError('Candidate changed during scoring')
        metrics = dict(sha256=sha, overall=evaluate(pred, labels), versus_baseline=paired(pred,base,labels),
                       parity=parity(args.native,path,x,pred), calibration=calibration(pred,labels))
        for name, mask in [('knockout', labels[:, 3] == 1), ('1900', labels[:, 2] >= 1),
                           ('late', x[:, -GLOBAL+8]+x[:, -GLOBAL+24] <= 0.7)]:
            if mask.any():
                metrics[name] = evaluate(tuple(log[mask] for log in pred),labels[mask])
        result['models'].append(metrics)
    if args.select:
        with selection.open('x') as out:
            json.dump(choose(result['models'], rows),out,indent=2)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('rows', type=Path)
    p.add_argument('native', type=Path)
    p.add_argument('models', type=Path, nargs='+')
    mode = p.add_mutually_exclusive_group()
    mode.add_argument('--select', action='store_true')
    mode.add_argument('--test', action='store_true')
    main(p.parse_args())
