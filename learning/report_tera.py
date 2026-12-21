"""Check an exported Tera model on disjoint, matched test interventions."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch

import train_tera as timing


def interval(gain, rng):
    # Each record already represents both outcomes at one decision point.
    # A bootstrap of whole records can sample counts of each distinct
    # difference, avoiding a (10000, number_of_records) array.
    values, counts = np.unique(gain.astype(np.float64), return_counts=True)
    n = len(gain)
    draws = rng.multinomial(n, counts / n, size=10000)
    return np.quantile(draws @ values / n, [.025, .975]).tolist()


def describe(ordinary, tera, score, rng):
    if not len(score):
        return None
    pick = score >= .04
    chosen = np.where(pick, tera, ordinary)
    gain = chosen - ordinary
    return dict(pairs=len(pick), spend=int(pick.sum()), predict=float(score.mean()),
                observed=float((tera-ordinary).mean()), hold_score=float(ordinary.mean()),
                spend_score=float(tera.mean()), selected_score=float(chosen.mean()),
                helped=int((gain > 0).sum()), hurt=int((gain < 0).sum()),
                gain=float(gain.mean()), gain95=interval(gain, rng))


@torch.inference_mode()
def report(data, weights):
    model = json.loads(weights.read_bytes())
    with data.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if model['data_sha256'] != digest or model['revision'] != timing.REVISION:
        raise ValueError('Training data or revision differs')
    header, x, y = timing.read_pairs(data)
    train, valid, test = timing.split(len(x), model['seed'])
    if (header['seed'] != model['data_seed'] or model['format'] != 'gen9ou'
            or model['architecture'] != 'ou-tera-v1' or model['pairs'] != len(x)
            or len(train) != model['train_pairs'] or len(valid) != model['validation']['n']
            or len(test) != model['test']['n']):
        raise ValueError('Mismatched Tera model or split')
    net = timing.net().eval()
    net.load_state_dict({'0.weight': torch.tensor(model['hidden']).view(timing.HIDDEN, timing.DIM),
                         '0.bias': torch.tensor(model['bias']),
                         '2.weight': torch.tensor([model['out']]),
                         '2.bias': torch.tensor([model['intercept']])})
    checks = model['checks']
    torch.testing.assert_close(x[train[:8]], torch.tensor(checks['input']), rtol=0, atol=0)
    torch.testing.assert_close(net(x[train[:8]])[:, 0], torch.tensor(checks['output']))
    metrics = timing.evaluate(net, x, y, test, y[train].mean())
    for key, actual in metrics.items():
        expected = model['test'][key]
        if actual != expected and (actual is None or expected is None or
                                   not np.isclose(actual, expected, atol=1e-7, rtol=1e-6)):
            raise ValueError('Test result differs for '+key)
    # Turn, seat and scores are used here only after the predictions.
    pred = net(x[test])[:, 0].numpy()
    with data.open('rb') as f:
        f.readline()
        rows = np.memmap(data, dtype='<f4', offset=f.tell(), mode='r').reshape(-1, timing.DIM + 6)
    subset = rows[test.numpy(), :6].astype(np.float64)
    turn, seat, normal, tera = subset[:, 1], subset[:, 2], subset[:, 4], subset[:, 5]
    assert np.array_equal(tera - normal, y[test].numpy())
    rng = np.random.default_rng(94615425)
    slices = {'all': turn > 0, 'p1': seat == 0, 'p2': seat == 1,
              'turns1to5': turn <= 5, 'turns6to12': (turn > 5) & (turn <= 12),
              'turns13to20': (turn > 12) & (turn <= 20), 'turns21plus': turn > 20}
    return dict(sha256=hashlib.sha256(weights.read_bytes()).hexdigest(),
                schema='ou-tera-test-v1', criterion=.04, seed=94615425, draws=10000,
                split={name: describe(normal[use], tera[use], pred[use], rng)
                       for name, use in slices.items()})


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('data', type=Path)
    p.add_argument('weights', type=Path)
    args = p.parse_args()
    torch.set_num_threads(1)
    print(json.dumps(report(args.data, args.weights), indent=2, allow_nan=False))
