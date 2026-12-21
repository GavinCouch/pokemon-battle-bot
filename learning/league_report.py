"""Verify a sequence of local league checkpoints and count each completed game once."""
import argparse
import json
import math
from pathlib import Path
from league import verify, digest

COLUMNS = {'games', 'turns', 'cuts', 'decisions', 'rejected',
           'self_play', 'archive', 'rolling', 'archive_points', 'rolling_points'}


def check_delta(earlier, later):
    if set(later) != COLUMNS or any(type(v) is not int or v < 0 for v in later.values()):
        raise ValueError("Unexpected league counters")
    delta = {k: later[k] - earlier.get(k, 0) for k in COLUMNS}
    if any(v < 0 for v in delta.values()) or not delta['games']:
        raise ValueError("Repeated games or decreasing counters")
    completed = delta['games'] - delta['cuts']
    if completed != delta['self_play'] + delta['archive'] + delta['rolling']:
        raise ValueError("Inconsistent completed counts")
    for k in ('archive', 'rolling'):
        if delta[k+'_points'] > 2 * delta[k]:
            raise ValueError("Inconsistent match points")
    return {**delta, 'completed': completed}


def report(paths):
    if not paths:
        raise ValueError("Supply at least one saved checkpoint")
    segments, timeline = [], []
    previous = {}
    update = 0
    parent = signature = goal = None
    for file in paths:
        manifest, final = verify(file)
        if parent != manifest['resume_sha256']:
            raise ValueError("Missing or mismatched preceding checkpoint")
        if signature is None:
            signature, goal = manifest['signature'], manifest['goal']
        if signature != manifest['signature'] or goal != manifest['goal']:
            raise ValueError("League or training goal changed")
        batch = manifest['sources']['batch']
        total = previous
        elapsed = 0.
        for line in (file.parent / "training.jsonl").read_text().splitlines():
            row = json.loads(line)
            t = row['totals']
            check_delta(total, t)
            if (not update < row['update'] <= final['update']
                    or row['update'] * batch != t['games']
                    or row['completed'] != t['games'] - t['cuts']
                    or not math.isfinite(row['seconds']) or row['seconds'] <= elapsed):
                raise ValueError("Inconsistent progress record")
            elapsed, update, total = row['seconds'], row['update'], t
            if row['saved']:
                timeline.append(dict(update=update, completed=row['completed'], cuts=t['cuts'],
                                     decisions=t['decisions'], digest=row['sha256']))
            if update == final['update']:
                if not row['saved'] or total != final['totals'] or row['sha256'] != digest(file):
                    raise ValueError("Inconsistent final checkpoint")
                break
        else:
            raise ValueError("No final checkpoint")
        increment = check_delta(previous, total)
        parent = digest(file)
        segments.append(dict(threads=manifest['threads'], seconds=elapsed, through=update,
                             checkpoint=parent, resume=manifest['resume_sha256'],
                             increment=increment))
        previous = total
    cumulative = check_delta({}, previous)
    if sum(s['increment']['completed'] for s in segments) != cumulative['completed']:
        raise ValueError("Double counting across trainer restarts")
    return dict(schema="ou-league-counts-v1", signature=signature, inputs=manifest["sources"],
                target=goal, remaining=max(0, goal-cumulative['completed']), totals=cumulative,
                segments=segments, saves=timeline)


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('checkpoints', nargs='+', type=Path,
                     help="Last checkpoint of each successive segment, earliest first")
    print(json.dumps(report(cli.parse_args().checkpoints), indent=2, sort_keys=True, allow_nan=False))
