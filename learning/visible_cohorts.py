"""Offline opponent frequencies for reviewed, sanitized Gen 9 OU labels.

Supply the SHA-256 of the approved JSONL export from independent review.
The first line contains HEADER plus 'source', the digest of the local
provenance and permission record. Subsequent lines have exactly FIELDS.
See test_visible_cohorts.py for synthetic examples. Upstream must ensure

* game and events are stable digests of replay ID and canonical public event
  stream respectively. Both seats use the same ordering throughout.
* players and teams are stable opaque 64-hex tokens for both players and
  both order-independent public preview lineups, never private team sets.
* day is the UTC game date. ratings are public pregame ratings or null.
  tournament requires verified event metadata.
* One label per seat and normal turn is reconstructed from public evidence.
  'move' excludes Tera, 'tera' means a move spending Tera and 'switch'
  means a voluntary switch. Mark uncertain labels, pivots, replacements,
  forced turns and unreliable metadata explicitly. No features or logs.

A digest binds the reviewed bytes. It cannot certify permission, canonical
identities, visibility or reliable source metadata. Uploads and the removal
of returning players or teams can bias estimates. Frequencies are weighted
by decision, not game. These are diagnostic opponent forecasts only. No
playing policy, value model, training ledger or network access is involved.
"""

import argparse
from collections import Counter
from datetime import date
import hashlib
import json
import math
from pathlib import Path
import re


HEADER = dict(schema="visible-decisions-v1", format="gen9ou",
              permission="approved-local-opponent-analysis", visibility="public-only")
FIELDS = {"game", "events", "day", "players", "teams", "ratings", "tournament",
          "seat", "turn", "choice", "quality"}
CLASSES = ("move", "tera", "switch")
STRATA = ("below 1200", "1200–1499", "1500–1799", "1800–1999", "2000+", "tournament")
SPLITS = ("train", "calibration", "test")


def _token(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value) is not None


def _object(pairs):
    row = dict(pairs)
    if len(row) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return row


def _day(value):
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected an ISO calendar day")
    return value


def _validate(row):
    if not isinstance(row, dict) or row.keys() != FIELDS:
        raise ValueError("Only sanitized decision fields are allowed")
    if not all(_token(row[k]) for k in ("game", "events")):
        raise ValueError("Invalid replay or event token")
    for key in ("players", "teams"):
        pair = row[key]
        if not isinstance(pair, list) or len(pair) != 2 or not all(map(_token, pair)):
            raise ValueError("Need two opaque grouping tokens")
    ratings = row["ratings"]
    if (not isinstance(ratings, list) or len(ratings) != 2
            or any(r is not None and (type(r) is not int or not 0 < r < 10000) for r in ratings)
            or type(row["tournament"]) is not bool):
        raise ValueError("Invalid cohort metadata")
    if (type(row["turn"]) is not int or not 1 <= row["turn"] <= 1000
            or type(row["seat"]) is not int or row["seat"] not in (1, 2)
            or row["choice"] not in (*CLASSES, None)
            or row["quality"] not in ("verified", "ambiguous", "forced", "unreliable")):
        raise ValueError("Invalid decision label")
    return (_day(row["day"]), tuple(row["players"]), tuple(row["teams"]),
            tuple(ratings), row["tournament"])


def _games(lines, excluded):
    # Deduplicate across aliases before splitting. Conflicting replay mappings
    # or metadata invalidate every affected game, independent of input order.
    ids, games, conflicts = {}, {}, set()
    for line in lines:
        row = json.loads(line, object_pairs_hook=_object)
        metadata = _validate(row)
        key = row["events"]
        previous = ids.setdefault(row["game"], key)
        canonical, decisions = games.setdefault(key, (metadata, {}))
        if key != previous or canonical != metadata:
            conflicts.update((previous, key))
        decision = row["turn"], row["seat"]
        label = row["choice"] if row["quality"] == "verified" else None
        if decision in decisions:
            excluded["duplicateRows"] += 1
            if decisions[decision] != label:
                label = None
        decisions[decision] = label

    for key, (metadata, decisions) in games.items():
        if key in conflicts:
            excluded["conflictingGame"] += len(decisions)
        else:
            yield metadata, decisions


def _cohort(rating, tournament):
    if tournament:
        return STRATA[-1]
    if rating is not None:
        return STRATA[sum(rating >= cutoff for cutoff in (1200, 1500, 1800, 2000))]


def _counts(lines, boundaries, excluded):
    totals = {s: {group: Counter() for group in STRATA} for s in SPLITS}
    retained = Counter()
    owners = {}
    # Earlier cohorts take precedence. Later labels never move a game into
    # training. Drop both seats together if either player or lineup overlaps.
    for (day, players, teams, ratings, tournament), decisions in sorted(
            _games(lines, excluded), key=lambda pair: pair[0][0]):
        split = SPLITS[sum(day >= boundary for boundary in boundaries)]
        keys = [("player", p) for p in players] + [("team", t) for t in teams]
        if players[0] == players[1]:
            excluded["unreliableIdentity"] += len(decisions)
            continue
        if any(owners.get(key, split) != split for key in keys):
            excluded["overlap"] += len(decisions)
            continue
        kept = False
        for (_, seat), label in decisions.items():
            group = _cohort(ratings[seat - 1], tournament)
            if label is None or group is None:
                excluded["unusableDecision"] += 1
                continue
            totals[split][group][label] += 1
            kept = True
        if kept:
            retained[split] += 1
            owners.update(dict.fromkeys(keys, split))
    if any(not retained[s] for s in SPLITS):
        raise ValueError("Need eligible games in all three disjoint splits")
    return totals, retained


def _score(groups, forecasts):
    log_loss = brier = n = 0
    for group, counts in groups.items():
        probs = forecasts[group]
        for label, count in counts.items():
            log_loss -= count * math.log(probs[label])
            brier += count * sum((probs[k] - (label == k)) ** 2 for k in CLASSES)
            n += count
    return dict(logLoss=log_loss / n, brier=brier / n)


def report(raw, approved_sha256, calibration_from, test_from, strength=32):
    """Return aggregates only. Split dates are inclusive UTC start days."""
    if not _token(approved_sha256) or hashlib.sha256(raw).hexdigest() != approved_sha256:
        raise ValueError("Input differs from the independently approved export")
    if _day(calibration_from) >= _day(test_from):
        raise ValueError("Calibration must precede test")
    if type(strength) is not int or not 1 <= strength <= 1_000_000:
        raise ValueError("Invalid prior strength")
    lines = iter(raw.decode("utf-8").splitlines())
    header = json.loads(next(lines, ""), object_pairs_hook=_object)
    if (not isinstance(header, dict) or not _token(header.pop("source", None))
            or header != HEADER):
        raise ValueError("Missing approved provenance or public-only permission")
    excluded = Counter()
    counts, retained = _counts(lines, (calibration_from, test_from), excluded)
    # Add-one pooled prior. The common pseudo-count is an experimental
    # shrinkage setting fixed before seeing either held-out split.
    train = counts["train"]
    pooled = sum(train.values(), Counter())
    prior = {k: (pooled[k] + 1) / (sum(pooled.values()) + len(CLASSES)) for k in CLASSES}
    forecasts = {group: {k: (c[k] + strength * prior[k]) / (sum(c.values()) + strength)
                         for k in CLASSES} for group, c in train.items()}
    scores = {s: dict(cohorts=_score(counts[s], forecasts),
                      pooled=_score(counts[s], dict.fromkeys(STRATA, prior)))
              for s in ("calibration", "test")}
    return dict(schema="opponent-cohorts-v1", calibrationFrom=calibration_from,
                testFrom=test_from, strength=strength, games=dict(retained),
                decisions={s: {g: sum(c.values()) for g, c in groups.items()}
                           for s, groups in counts.items()},
                excluded=dict(excluded), pooled=prior, forecasts=forecasts, scores=scores)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path)
    parser.add_argument("--approved-sha256", required=True)
    parser.add_argument("--calibration-from", required=True)
    parser.add_argument("--test-from", required=True)
    args = parser.parse_args()
    try:
        result = report(args.export.read_bytes(), args.approved_sha256,
                        args.calibration_from, args.test_from)
    except (OSError, ValueError, RecursionError):
        # Never echo raw input, private paths, or accidental identifiers.
        parser.error("Check approval pin, sanitized schema and disjoint split support")
    print(json.dumps(result, indent=2, allow_nan=False))
