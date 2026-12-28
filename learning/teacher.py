"""Verified high-budget synthetic OU trajectories. No network, league or player IDs."""
import base64
import gzip
import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass

import numpy as np

from train_value import REVISION


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def targets(rows, decay=0.78):
    """Future teacher estimates only. Back up the real result through the
    entire game. Skip forced turns without a continuation estimate.
    """
    require(len(rows) and 0 <= decay <= 1, 'Invalid backup')
    y = np.empty(len(rows), dtype=np.float32)
    value = float(rows[-1, 0])
    for i in range(len(rows)-1, -1, -1):
        y[i] = value
        if rows[i, 2]:
            # Discount one-sided targets at pivots and replacement steps.
            amount = (1-decay)*rows[i, 2]/2
            value += amount * (float(rows[i, 1])-value)
    return y


def read_game(record, run, entry):
    """Independently check labels and their alignment with sealed orders."""
    log, batches = record['log'], record['decisions']
    i = entry['id']
    require(run['seed'] <= i < run['seed'] + run['games'], 'Unexpected battle seed')
    fixture = run['fixtureIds'][i - run['seed']] if 'fixtureIds' in run else i
    require(record.get('rejected') is None and log['seed']==i and log['format']=='gen9ou'
            and log['revision']==REVISION and not log['unavailable'] and 8<=log['turns']<=200
            and log['players']=={'p1':'search','p2':'search-reference'}
            and log['fixture']==[2_000_000_000+2*fixture, 2_000_000_001+2*fixture]
            and log['winner'] in ('p1','p2') and entry['turns']==log['turns']
            and entry['events']==len(log['events']) and entry['decisions']>0, 'Wrong teacher provenance')
    loser = 'p2' if log['winner']=='p1' else 'p1'
    require(sum(e.startswith('|faint|'+loser+'a:') for e in log['events'])==6, 'Missing terminal KO')
    raw = base64.b64decode(record['data'], validate=True)
    require(sha(raw)==record['digest'] and len(batches)-1==entry['states']==record['states']
            and len(raw)==entry['states']*388*4 and entry['states']>0, 'Invalid observation bytes')
    a = np.frombuffer(raw,dtype='<f4').reshape(-1,388)
    require(np.isfinite(a).all() and np.all(a[:,0]==(1 if log['winner']=='p1' else -1))
            and np.all(np.abs(a[:,1])<=1) and np.isin(a[:,2],[0,1,2]).all()
            and np.all(np.isin(np.diff(a[:,3]),[0,1])) and a[0,3]==1 and a[-1,3]==log['turns'],
            'Invalid targets or timeline')
    actions = []
    cycle = 0
    for j, batch in enumerate(batches):
        require(1<=len(batch)<=2 and len({d['side'] for d in batch})==len(batch), 'Inconsistent batch')
        cycle = cycle+1 if len(batch)==2 and all(d['action'].startswith('switch ') for d in batch) else 0
        require(cycle<8,'Unproductive switch cycle')
        votes = []
        for d in batch:
            require(d['fallback'] is False and d['side'] in ('p1','p2')
                    and isinstance(d['search'],bool) and d['action'].startswith('team ')==(j==0), 'Missing search order')
            actions.append([d['side'],d['action']])
            if not d['search']:
                require(all(k not in d for k in ('simulations','probability','worlds')), 'Unattributed estimate')
            if d['search']:
                require(j>0 and type(d['simulations']) is int and type(d['worlds']) is int
                        and d['simulations']==run['nodes'] and d['worlds']==run['worlds']
                        and type(d['probability']) in (int,float) and 0<=d['probability']<=1,
                        'Unverified search budget')
                votes.append(d['probability'] if d['side']=='p1' else 1-d['probability'])
        if j:
            label = 2*sum(votes)/len(votes)-1 if votes else 0
            require(len(votes)==a[j-1,2] and abs(a[j-1,1]-label)<1e-6,'Mismatched teacher label')
    require(actions==log['inputs'] and sum(a[:,2])==entry['decisions'], 'Order mismatch')
    return a


@dataclass
class Corpus:
    seed: int
    count: int
    run: str
    digest: str
    settings: dict
    rosters: set
    ids: np.ndarray
    board: np.ndarray
    outcome: np.ndarray
    backed_up: np.ndarray
    turns: np.ndarray


def provenance(run):
    inputs = run['inputs']
    a,b = inputs['a'],inputs['b']
    require(a['name']=='search' and b['name']=='search-reference'
            and a['files']==b['files'] and a['commandSHA256']==b['commandSHA256']
            and [f['index'] for f in a['files']]==[0,3,5], 'Unexpected players or input models')
    hashes = [run['script'],run['observer'],inputs['referee'],a['commandSHA256']]
    if 'binding' in run or 'control' in run or 'evaluator' in run:
        require('binding' in run and 'control' in run and
                (run['control'] != a['commandSHA256']) == ('evaluator' in run),
                'Unexpected teacher command')
    if 'evaluator' in run:
        value = run['evaluator']
        require(isinstance(value, dict) and 'binding' in run and 'fixtureIds' in run
                and set(value) == {'sha256', 'training', 'fit', 'parent'}
                and value['sha256'] == a['files'][2]['sha256'], 'Wrong teacher value')
        hashes.extend(value.values())
    for key in ('review', 'identities', 'binding', 'control'):
        if key in run:
            hashes.append(run[key])
    hashes.extend(f['sha256'] for f in a['files'])
    require(all(isinstance(s, str) and re.fullmatch('[0-9a-f]{64}',s) for s in hashes), 'Missing input digest')
    require(all(type(run[k]) is int for k in ('seed','games','nodes','worlds'))
            and 0<=run['seed'] and 1<=run['games']<=50000 and run['seed']+run['games']<=100000000
            and 1024<=run['nodes']<=200000 and 2<=run['worlds']<=64
            and run['nodes']>=run['worlds']*100, 'Invalid training plan')
    if 'fixtureIds' in run:
        ids = run['fixtureIds']
        require(isinstance(ids, list) and len(ids) == run['games']
                and all(type(n) is int and 0 <= n < 100_000_000 for n in ids)
                and all(a < b for a, b in zip(ids, ids[1:])), 'Invalid sorted teacher schedule')


def read(directory):
    run = json.loads((directory/'run.json').read_text())
    provenance(run)
    data = (directory/'sealed.json').read_bytes()
    seal = json.loads(data)
    fingerprint = sha(json.dumps(run,separators=(',',':')).encode())
    require(run['revision']==REVISION and run['source']=='teacher-v1' and run['format']=='gen9ou'
            and len(seal['rows'])==run['games']==seal['seen'] and seal['run']==fingerprint,
            'Wrong teacher configuration or partial batch')
    games, rejected, rosters = [], Counter(), set()
    for i, entry in enumerate(seal['rows'],run['seed']):
        raw = (directory/f'{i}.json.gz').read_bytes()
        require(entry['id']==i and sha(raw)==entry['sha256'], 'Bad recording or record digest')
        record = json.loads(gzip.decompress(raw))
        require(record['id']==i and record['run']==fingerprint and len(record['rosters'])==2
                and all(re.fullmatch('[0-9a-f]{64}',s) for s in record['rosters'])
                and record['rosters']==entry['rosters'] and record.get('rejected')==entry.get('rejected'),
                'Wrong game identity')
        rosters.update(record['rosters'])
        if entry.get('rejected'):
            require(not record.get('data') and not entry['states'], 'Rejected trajectory has labels')
            rejected[entry['rejected']] += 1
            continue
        games.append(read_game(record,run,entry))
    require(len(games)>=2 and len(games)==seal['eligible'] and len(rosters)==run['games']*2
            and rejected==Counter(seal['rejected']) and run['games']-rejected['cut']==seal['completed']
            and sum(len(a) for a in games)==seal['states'], 'Repeated team or inconsistent totals')
    for field in ('events','decisions'):
        require(sum(r[field] for r in seal['rows'] if not r.get('rejected'))==seal[field],
                'Incorrect accepted counts')
    rows = np.concatenate(games)
    settings = {k:v for k,v in run.items() if k not in ('seed','games','fixtureIds')}
    return Corpus(run['seed'],run['games'],fingerprint,sha(data),settings,rosters,
                  np.repeat(np.arange(len(games)),list(map(len,games))),
                  rows[:,4:].reshape(-1,2,192),rows[:,0],np.concatenate(list(map(targets,games))),rows[:,3])


def separate(*corpora):
    for i, a in enumerate(corpora):
        for b in corpora[:i]:
            require(a.settings==b.settings, 'Teacher or generation rules changed')
            require(a.seed+a.count<=b.seed or b.seed+b.count<=a.seed, 'Overlapping teacher games')
            require(a.rosters.isdisjoint(b.rosters), 'Training and evaluation share a roster')
