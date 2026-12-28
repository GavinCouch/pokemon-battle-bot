"""Local tests with invented orders and arrays. No team or replay data."""
import base64
import gzip
import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import torch

from teacher import provenance, read, read_game, separate, sha, targets
from train_teacher import arrays, average_by_game, initial, interval
from train_value import REVISION


def settings(seed=100):
    player = dict(files=[dict(index=i, sha256=sha(bytes([i]))) for i in (0,3,5)],
                  commandSHA256='0'*64)
    return dict(seed=seed, games=2, revision=REVISION, source='teacher-v1', format='gen9ou',
                nodes=2048, worlds=8, observer='1'*64, script='2'*64, inputs=dict(
                    referee='3'*64, a=dict(name='search',**player), b=dict(name='search-reference',**player)))


def game(run, i):
    rows=np.zeros((8,388),dtype='<f4')
    outcome=1 if i%2 else -1
    rows[:,0],rows[:,1],rows[:,2],rows[:,3]=outcome,.5,2,np.arange(1,9)
    sides=('p1','p2')
    preview=[dict(side=s,action='team 1',search=False,fallback=False) for s in sides]
    decisions=[preview]+[[dict(side=s,action='move 1',search=True,fallback=False,
                               simulations=run['nodes'],worlds=run['worlds'],
                               probability=.75 if s=='p1' else .25) for s in sides] for _ in range(8)]
    loser='p2' if outcome==1 else 'p1'
    log=dict(seed=i,format='gen9ou',revision=REVISION,turns=8,unavailable=0,
             players=dict(p1='search',p2='search-reference'),
             fixture=[2_000_000_000+2*i,2_000_000_001+2*i],
             winner='p1' if outcome==1 else 'p2', events=['|faint|'+loser+'a: test']*6,
             inputs=[[d['side'],d['action']] for batch in decisions for d in batch])
    record=dict(run=sha(json.dumps(run,separators=(',',':')).encode()),id=i,
                rosters=[sha(str(x).encode()) for x in log['fixture']],log=log,decisions=decisions,
                data=base64.b64encode(rows.tobytes()).decode(),digest=sha(rows.tobytes()),states=8)
    entry=dict(id=i,rosters=record['rosters'],states=8,events=6,decisions=16,turns=8)
    return record,entry


def fake(directory):
    run=settings()
    (directory/'run.json').write_text(json.dumps(run))
    manifest=[]
    for i in range(run['seed'],run['seed']+run['games']):
        record,entry=game(run,i)
        compressed=gzip.compress(json.dumps(record).encode())
        (directory/f'{i}.json.gz').write_bytes(compressed)
        manifest.append(dict(sha256=sha(compressed),**entry))
    seal=dict(rows=manifest,seen=2,eligible=2,completed=2,events=12,states=16,decisions=32,
              rejected={},run=record['run'])
    (directory/'sealed.json').write_text(json.dumps(seal))


class Teacher(unittest.TestCase):
    def test_prescribed_teams_leave_game_seed_untouched(self):
        run = settings()
        record, entry = game(run, run['seed'] + 1)
        run['fixtureIds'] = [399, 402]
        provenance(run)
        with self.assertRaisesRegex(ValueError, 'provenance'):
            read_game(record, run, entry)
        record['log']['fixture'] = [2_000_000_804, 2_000_000_805]
        self.assertEqual(8, len(read_game(record, run, entry)))
        self.assertEqual(record['log']['seed'], run['seed'] + 1)

    def test_reject_ambiguous_teacher_schedules(self):
        for ids in (None, [], [1], [0, 0], [1, 0], [False, 3], ['1', 3],
                    [-1, 1], [2, 100_000_000], [0, 1, 2], [1.1, 2]):
            with self.subTest(ids=ids), self.assertRaisesRegex(ValueError, 'schedule'):
                provenance(dict(settings(), fixtureIds=ids))

    def test_menu_verifier_digest_and_exact_types(self):
        provenance(dict(settings(), review='a'*64))
        for bad in [None,'','00','g'*64]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'digest'):
                provenance(dict(settings(), review=bad))
        for key, wrong in [('fallback', 0), ('worlds', 8.0), ('probability', True)]:
            run = settings()
            record, entry = game(run, 101)
            record['decisions'][1][0][key] = wrong
            with self.subTest(key=key), self.assertRaises(ValueError):
                read_game(record, run, entry)

    def test_backup_is_strictly_future(self):
        a=np.array([[1,0,2],[1,-.25,2],[1,0,0],[1,0,1]],dtype='f4')
        y=targets(a,decay=.5)
        np.testing.assert_array_equal(y,[.25,.75,.75,1])
        for i in range(len(a)):
            b=a.copy()
            b[:i+1,1]=.85
            np.testing.assert_array_equal(targets(b,.5)[i:],y[i:])

    def test_bad_decisions(self):
        run=settings()
        for bad,value in [('worlds',7),('fallback',True),('probability',.4),('simulations',100),
                          ('action','switch 4'),('side','p2'),('search',False)]:
            with self.subTest(bad):
                record,entry=game(run,103)
                record['decisions'][1][0][bad]=value
                with self.assertRaises(ValueError):
                    read_game(record,run,entry)

    def test_seal_and_independence(self):
        with TemporaryDirectory() as tmp:
            d=Path(tmp)
            fake(d)
            data=read(d)
            others=replace(data,seed=102,rosters={'independent'})
            separate(data,others)
            for b in (replace(others,seed=101),replace(others,rosters=data.rosters),
                      replace(others,settings=dict(data.settings,nodes=8192))):
                with self.assertRaises(ValueError):
                    separate(data,b)
            broken=d/'100.json.gz'
            broken.write_bytes(broken.read_bytes()+b'extra')
            with self.assertRaisesRegex(ValueError,'digest'):
                read(d)
            fake(d)
            (d/'101.json.gz').unlink()
            with self.assertRaises(FileNotFoundError):
                read(d)
            fake(d)
            path=d/'sealed.json'
            seal=json.loads(path.read_text())
            seal['rows'].pop()
            path.write_text(json.dumps(seal))
            with self.assertRaisesRegex(ValueError,'partial'):
                read(d)

    def test_migration_and_equal_game_metrics(self):
        with TemporaryDirectory() as tmp:
            fake(Path(tmp))
            data=read(Path(tmp))
            _,y,_=arrays(data,192,0)
            self.assertEqual(y.tolist(),[0]*8+[1]*8)
        root=Path(__file__).resolve().parents[1]
        ref=root/'models/random/value.safetensors'
        compact,wide=initial(ref,128),initial(ref,192)
        x=torch.rand(16,2,192,generator=torch.Generator().manual_seed(123))
        torch.testing.assert_close(compact(x[:,:,:128]),wide(x))
        torch.testing.assert_close(wide(x),-wide(x.flip(1)))
        scores=average_by_game(np.array([0.,1.,1.,1.]),np.array([0,1,1,1]))
        self.assertEqual(scores.mean(),.5)
        self.assertEqual(interval(scores,scores)['paired95'],[0.,0.])


if __name__=='__main__':
    unittest.main()
