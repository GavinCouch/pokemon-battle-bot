"""Build an offline, public-only OU decision corpus. No network or name export.

Start with the pinned local Metamon shards from the earlier imitation study.
Keep only high-rated singles with complete previews, a verified winner and
a meaningful sequence of play. Never use the winner in choice supervision.
See the companion document for the selection bias of uploads and finishes.
"""
import argparse
import gzip
import hashlib
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path


SOURCE = 'https://huggingface.co/datasets/jakegrigsby/metamon-raw-replays'
VERSION = '792a86b5cdbcab9696032e947483b218453a0d4f'
PIN = 'fffbaec21d70695badea6bdf6b6c2d2747c56954'
SPLITS = ('train', 'validation', 'test')
# The original study also held March through May 2026 out of training.
BOUNDARIES = ('2025-09', '2026-01')
STATUS = {'brn', 'par', 'frz', 'tox', 'psn', 'slp'}
BOOST = {'atk', 'def', 'spa', 'spd', 'spe', 'evasion', 'accuracy'}
TYPES = set('Normal Fire Water Grass Electric Ice Fighting Ground Flying Poison Psychic Bug Rock Ghost Dragon Dark Steel Fairy Stellar'.split())
HAZARDS = {'Stealth Rock', 'Spikes', 'Toxic Spikes', 'Sticky Web', 'Reflect', 'Light Screen', 'Aurora Veil', 'Tailwind'}
VOLATILES = {'confusion', 'Encore', 'Taunt', 'Substitute', 'Disable', 'Leech Seed', 'Salt Cure',
             'perish1', 'perish2', 'perish3', 'partiallytrapped', 'mustrecharge', 'lockedmove'}
ITEMS = {'Heavy-Duty Boots', 'Leftovers', 'Choice Scarf', 'Choice Specs', 'Choice Band', 'Life Orb',
         'Air Balloon', 'Booster Energy', 'Rocky Helmet', 'Focus Sash', 'Assault Vest'}
NOTICE = {'faint', 'cant', '-clearboost', '-clearnegativeboost', '-clearpositiveboost', '-curestatus',
          '-enditem', '-mustrecharge', '-prepare', '-singleturn', '-activate', '-miss', '-fail', '-immune'}
HEALTH = re.compile(r'(?:0|(?:[1-9]\d?|100)/100)(?: (?:slp|brn|tox|par|psn|frz|fnt))?')
ACTOR = re.compile(r'p[12]a?(?::.*)?')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def token(value):
    return hashlib.sha256(value.encode()).digest()


def key(text):
    return re.sub('[^a-z0-9]', '', text.lower())


class Reject(ValueError):
    pass


def species(value, dex):
    # A masked preview form remains its base species until a public reveal.
    name = value.split(',')[0]
    entry = dex['species'].get(key(name))
    if not entry or entry[1] in {'zoroark', 'ditto', 'zorua'}:
        raise Reject('unsupportedPreviewOrForm')
    return entry


def clean(line, dex):
    """Only a closed alphabet is allowed to leave the raw reader."""
    cols = (line + '||||||').split('|')
    if cols[0]:
        return
    kind, who, arg, value = cols[1:5]
    if kind in {'-clearallboost', '-swapsideconditions', 'upkeep', 'start', 'teampreview'}:
        return '|' + kind
    if kind == 'turn' and re.fullmatch('[1-9][0-9]{0,2}', who):
        return '|turn|' + who
    if kind == '-weather' and who in {'RainDance', 'SunnyDay', 'Sandstorm', 'Snow', 'none'}:
        return '|-weather|' + who
    if kind in ('-fieldstart', '-fieldend') and who in {'move: Trick Room', 'move: Electric Terrain', 'move: Psychic Terrain', 'move: Grassy Terrain', 'move: Misty Terrain'}:
        return '|' + kind + '|' + who
    if not ACTOR.fullmatch(who):
        return
    side = who[:2]
    prefix = '|' + kind + '|' + side
    if kind in NOTICE:
        return prefix
    if kind == 'poke':
        return prefix + '|' + species(arg, dex)[0]
    if kind in ('switch', 'drag'):
        if not HEALTH.fullmatch(value):
            raise Reject('unrecognizedHealth')
        suffix = '|[from]' if any(c.startswith('[from]') for c in cols[5:]) else ''
        return prefix + '|' + species(arg, dex)[0] + '|' + value + suffix
    if kind in ('replace', '-transform', '-revive') or kind == 'move' and arg in ('Transform', 'Revival Blessing'):
        raise Reject('ambiguousIdentity')
    if kind == 'move':
        move = dex['moves'].get(key(arg))
        if not move or move in ('Struggle', 'Recharge') or any(c.startswith('[from]') for c in cols[5:]):
            return '|indirect|' + side
        return prefix + '|' + move
    if kind == '-heal' and (who.startswith(('p1:', 'p2:')) or
                            '[from] move: Revival Blessing' in cols[4:]):
        # A reserve recipient cannot be reconstructed after anonymization.
        raise Reject('ambiguousIdentity')
    if kind in ('-damage', '-heal', '-sethp'):
        if not HEALTH.fullmatch(arg):
            raise Reject('unrecognizedHealth')
        # Do not attribute Rocky Helmet damage to the item of the target.
        markers = {'[from] item: Leftovers', '[from] item: Life Orb'}
        owner = next((c for c in cols[4:] if c in markers), '')
        if any(c.startswith('[of]') for c in cols[4:]):
            owner = ''
        return prefix + '|' + arg + ('|' + owner if owner else '')
    if kind == '-terastallize':
        if arg not in TYPES:
            raise Reject('invalidType')
        return prefix + '|' + arg
    if kind == '-status' and arg in STATUS:
        return prefix + '|' + arg
    if kind in ('-sidestart', '-sideend') and arg.removeprefix('move: ') in HAZARDS:
        return prefix + '|' + arg.removeprefix('move: ')
    if kind in ('-boost', '-unboost', '-setboost') and arg in BOOST and re.fullmatch('-?[0-6]', value):
        return prefix + '|' + arg + '|' + value
    if kind in ('-start', '-end') and arg.removeprefix('move: ') in VOLATILES:
        return prefix + '|' + arg.removeprefix('move: ')
    if kind == '-item':
        return prefix + '|' + (arg if arg in ITEMS else 'other')


def extract(row, dex):
    # The training cohort never uses the adjacent evaluation band.
    return _extract_game(row, dex, evaluation_band=False)


def extract_transfer_check(row, dex):
    return _extract_game(row, dex, evaluation_band=True)


def extract_switch_check(row, dex):
    """A second evaluation window, disjoint from the 2026 replay checks."""
    return _extract_game(row, dex, evaluation_band=True, window=("2025-09", "2025-12"))


def _extract_game(row, dex, *, evaluation_band, window=("2026-01", "2026-05")):
    if row['formatid'] != 'gen9ou' or not re.fullmatch(r'gen9ou-[1-9][0-9]{1,15}', row['id']):
        raise Reject('wrongFormat')
    month = datetime.fromtimestamp(row['uploadtime'], timezone.utc).strftime('%Y-%m')
    if not '2024-01' <= month <= '2026-05':
        raise Reject('outsideEra')
    lines = row['log'].splitlines()
    header = lines[:lines.index('|start')] if '|start' in lines else []
    if not {'|rated|', '|gametype|singles', '|tier|[Gen 9] OU', '|gen|9', '|teamsize|p1|6',
            '|teamsize|p2|6', '|teampreview'}.issubset(header):
        raise Reject('unverifiedHeader')
    players = {}
    for line in header:
        if line.startswith('|player|'):
            cols = line.split('|')
            if len(cols) != 6 or not cols[5].isdigit() or not key(cols[3]) or cols[2] in players:
                raise Reject('invalidPregame')
            players[cols[2]] = (key(cols[3]), int(cols[5]))
    if set(players) != {'p1', 'p2'}:
        raise Reject('invalidPregame')
    names, ratings = zip(players['p1'], players['p2'])
    if evaluation_band:
        if not (window[0] <= month <= window[1] and 1700 <= min(ratings) < 1800 and max(ratings) < 3000):
            raise Reject('outsideEvaluationBand')
    elif min(ratings) < 1800 or max(ratings) >= 3000:
        raise Reject('rating')
    if (names[0] == names[1] or list(names) != [key(n) for n in row['players']]
            or any(x.startswith(('|inactive|', '|tie|', '|request|', '|split|')) for x in lines)):
        raise Reject('unreliable')
    winners = [key(l[5:]) for l in lines if l.startswith('|win|')]
    if len(winners) != 1 or winners[0] not in names:
        raise Reject('winner')
    winner = names.index(winners[0])
    timestamps = [int(l[6:]) for l in lines if re.fullmatch(r'\|turn\|\d{1,3}', l)]
    if len(timestamps) < 8 or timestamps != list(range(1, len(timestamps) + 1)):
        raise Reject('shortOrInterrupted')
    if len(timestamps) > 250:
        raise Reject('tooLong')
    raw = lines[:next(i for i, v in enumerate(lines) if v.startswith('|win|'))]
    events = [e for l in raw if (e := clean(l, dex))]
    teams = [[], []]
    for e in events:
        if e.startswith('|poke|'):
            _, _, seat, pokemon = e.split('|')
            teams[int(seat[1])-1].append(species(pokemon, dex)[1])
    if any(len(team) != 6 or len(set(team)) != 6 for team in teams):
        raise Reject('unverifiedPreview')
    faints = [events.count('|faint|p1'), events.count('|faint|p2')]
    if max(faints) > 6 or faints[winner] == 6 or sum(faints) < 4:
        raise Reject('insufficientPlay')
    finished = faints[1-winner] == 6
    # Both perspectives are inseparable. Fingerprints never leave memory.
    fingerprints = [token('|'.join(sorted(t))) for t in teams]
    identity = tuple(token(n) for n in names)
    actions = '\n'.join(e for e in events if e.startswith(('|switch|', '|turn|', '|move|', '|-terastallize|')))
    return dict(month=month, number=int(row['id'].split('-')[-1]), people=identity, teams=tuple(fingerprints),
                events=events, winner=winner, finished=finished, ratings=ratings, signature=token(actions))


def partition(records, counts):
    """Reserve recent players and preview rosters first. Remove cross-split repeats."""
    owners, seen = {}, set()
    ids, streams, conflicts = {}, {}, set()
    for g in records:
        sig = g['signature']
        prior = ids.setdefault(g['number'], sig)
        info = (g['people'], g['teams'], g['ratings'], g['winner'], g['finished'])
        if sig != prior or streams.setdefault(sig, info) != info:
            conflicts.update([sig, prior])
    floor = [float('inf')] * 3
    for g in sorted(records, key=lambda a: (a['month'], a['number']), reverse=True):
        sig = g['signature']
        if sig in conflicts or sig in seen:
            counts['duplicateOrConflict'] += 1
            continue
        seen.add(sig)
        fold = sum(g['month'] >= cutoff for cutoff in BOUNDARIES)
        if any(g['number'] >= n for n in floor[fold + 1:]):
            counts['timeOverlap'] += 1
            continue
        keys = [('person', p) for p in g['people']] + [('team', t) for t in g['teams']]
        if any(owners.get(k, fold) != fold for k in keys):
            counts['playerOrTeamOverlap'] += 1
            continue
        floor[fold] = min(floor[fold], g['number'])
        owners.update(dict.fromkeys(keys, fold))
        yield fold, g


def build(source, output, dexfile):
    import pyarrow.parquet as pq
    dex = json.loads(dexfile.read_text())
    if dex['revision'] != PIN:
        raise ValueError('Wrong simulator')
    pins = json.loads(Path(__file__).with_name('expert_shards.json').read_text())
    if pins['dataset'] != SOURCE or pins['revision'] != VERSION:
        raise ValueError('Unrecognized source')
    records, counts = [], Counter()
    for name, sha in pins['files'].items():
        f = source / name
        if digest(f) != sha:
            raise ValueError('Unexpected local file ' + name)
        for batch in pq.ParquetFile(f).iter_batches(columns=['id','players','formatid','log','uploadtime'],
                                                 batch_size=512, use_threads=False):
            for row in batch.to_pylist():
                counts['read'] += 1
                try:
                    records.append(extract(row, dex))
                except Reject as e:
                    counts[str(e)] += 1
    output.mkdir()
    stats = {k: Counter() for k in SPLITS}
    groups = defaultdict(set)
    with (output/'decisions.gz').open('xb') as stream, gzip.GzipFile(
            filename='', mode='wb', fileobj=stream, mtime=0, compresslevel=3) as z:
        for fold, g in partition(records, counts):
            stats[SPLITS[fold]]['games'] += 1
            stats[SPLITS[fold]]['fullKO'] += int(g['finished'])
            for threshold in (1800, 1900, 2000):
                stats[SPLITS[fold]]['both'+str(threshold)] += int(min(g['ratings']) >= threshold)
                stats[SPLITS[fold]]['one'+str(threshold)] += int(max(g['ratings']) >= threshold)
            for role in ['people', 'teams']:
                groups[(fold, role)].update(g[role])
            tier = [min((rating-1800)//100, 2) for rating in g['ratings']]
            z.write((json.dumps([fold, tier, g['finished'], g['winner'], g['events']], separators=(',', ':'))+'\n').encode())
    for i, name in enumerate(SPLITS):
        for role in ['people', 'teams']:
            stats[name][role] = len(groups[i,role])
            for j in range(i):
                if groups[i,role].intersection(groups[j,role]):
                    raise ValueError('Overlap in ' + role)
        if not stats[name]['games']:
            raise ValueError('Empty split ' + name)
    result = dict(splits=stats, counts=counts, data=digest(output/'decisions.gz'), rules=digest(dexfile),
                  revision=VERSION, boundaries=BOUNDARIES)
    (output/'audit.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result))


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('source', type=Path)
    p.add_argument('dex', type=Path)
    p.add_argument('out', type=Path)
    args=p.parse_args()
    build(args.source, args.out, args.dex)
