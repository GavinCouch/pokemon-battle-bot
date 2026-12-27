"""Create an integrity record only after a successful full public replay pass."""
import argparse
import gzip
import json
import os
from pathlib import Path
import subprocess
from tempfile import NamedTemporaryFile

import numpy as np

from expert_replays import BOUNDARIES, PIN, SPLITS, VERSION, digest

SCHEMA = 'ou-public-rows-v2'
COLUMNS = 1114
FILES = ('audit.json', 'decisions.gz', 'stats.json', 'rows.bin')


def metadata(directory):
    audit = json.loads((directory/'audit.json').read_text())
    stats = json.loads((directory/'stats.json').read_text())
    hashes = {file: digest(directory/file) for file in FILES}
    if (stats.get('schema') != SCHEMA or audit['revision'] != VERSION
            or tuple(audit['boundaries']) != BOUNDARIES
            or audit['data'] != hashes['decisions.gz'] or stats['width'] != COLUMNS
            or stats['discarded'] or stats['columns'] != ['move','tera','switch','ambiguous','missing','games']
            or len(stats['counts']) != 3 or (directory/'rows.bin').stat().st_size != stats['rows']*4*COLUMNS):
        raise ValueError('Mismatched or incomplete expert corpus')
    for name, counts in zip(SPLITS, stats['counts']):
        split = audit['splits'][name]
        if counts[4] or counts[5] != split['games'] or counts[5] != split['both1800']:
            raise ValueError('Invalid cohort')
    return dict(schema=SCHEMA, revision=PIN, hashes=hashes, rows=stats['rows'])


def check_rows(rows, sidecar, stats):
    if rows.shape != (stats['rows'], COLUMNS) or len(rows) == 0:
        raise ValueError('Truncated stream')
    headers = rows[:, :10]
    if (not np.isfinite(rows).all() or not np.equal(headers, np.floor(headers)).all()
            or np.any(headers < 0) or np.any(headers[:, 1:4] > [2,2,1])
            or np.any(headers[:, 4] < 1) or np.any(headers[:, 4:10] > [250,1,2,1023,5,27])):
        raise ValueError('Nonfinite features or invalid headers')
    h = headers.astype(np.int64)
    key = (h[:, 0]*251+h[:, 4])*2+h[:, 5]
    if np.any(key[1:] <= key[:-1]):
        raise ValueError('Repeated or out-of-order player turn')
    if not np.array_equal(np.unique(h[:, 0]), np.arange(len(sidecar))):
        raise ValueError('Missing or unknown source game')
    ref = np.asarray(sidecar, dtype=np.int64)[h[:, 0]]
    if not (np.all(h[:, 1] == ref[:, 0]) and np.all(h[:, 3] == ref[:, 3])
            and np.all(h[:, 2] == ref[np.arange(len(h)), 1+h[:, 5]])
            and np.all(h[:, 4] <= ref[:, 4])):
        raise ValueError('Game, seat, time or split mismatch')
    for index, counts in enumerate(stats['counts']):
        subset = h[h[:, 1] == index]
        if (np.bincount(subset[:, 6], minlength=3).tolist() != counts[:3]
                or len(subset)+counts[3] != 2*sum(r[4] for r in sidecar if r[0] == index)):
            raise ValueError('Inconsistent retained and excluded decisions')


def verify(path):
    directory = path.parent
    if path.name != 'rows.bin' or metadata(directory) != json.loads((directory/'sealed.json').read_text()):
        raise ValueError('Expert files changed since encoding')


def encode(directory, executable, dex):
    audit = json.loads((directory/'audit.json').read_text())
    if (audit['data'] != digest(directory/'decisions.gz') or audit['rules'] != digest(dex)
            or json.loads(dex.read_text())['revision'] != PIN):
        raise ValueError('Wrong public events or rules')
    sidecar = []
    with gzip.open(directory/'decisions.gz') as raw:
        for line in raw:
            split, tiers, full, winner, events = json.loads(line)
            if (split not in range(3) or len(tiers)!=2 or not all(t in range(3) for t in tiers)
                    or winner not in (0,1) or not isinstance(full,bool)):
                raise ValueError('Unexpected source metadata')
            sidecar.append([split,*tiers,int(full),sum(e.startswith('|turn|') for e in events)])
    with NamedTemporaryFile(dir=directory) as tmp:
        # A decompression subprocess feeds text, never a pathname or shell
        # command supplied by a replay.
        with (directory/'decisions.gz').open('rb') as source:
            with subprocess.Popen(['gzip','-dc'],stdin=source,stdout=subprocess.PIPE) as events:
                result = subprocess.run([executable],stdin=events.stdout,stdout=tmp,stderr=subprocess.PIPE)
                events.stdout.close()
                if events.wait() or result.returncode:
                    raise ValueError('Native row extraction failed')
        stats = json.loads(result.stderr)
        if stats.get('schema') != SCHEMA:
            raise ValueError('Rebuild the native label reader before encoding')
        rows = np.memmap(tmp.name, dtype='<f4', mode='r').reshape(-1,COLUMNS)
        check_rows(rows, sidecar, stats)
        dest = directory/'rows.bin'
        if dest.exists():
            if digest(dest) != digest(Path(tmp.name)):
                raise ValueError('Changed decision stream, use an independent directory')
        else:
            os.link(tmp.name, dest)
        path = directory/'stats.json'
        if path.exists():
            if json.loads(path.read_text()) != stats:
                raise ValueError('Changed statistics')
        else:
            with path.open('xb') as output:
                output.write(result.stderr)
    seal = metadata(directory)
    marker = directory/'sealed.json'
    if not marker.exists():
        with marker.open('x') as out:
            json.dump(seal,out,indent=2)
    verify(directory/'rows.bin')
    print(json.dumps(seal))


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('directory',type=Path)
    p.add_argument('expert_rows',type=Path)
    p.add_argument('dex',type=Path)
    args=p.parse_args()
    encode(args.directory,args.expert_rows,args.dex)
