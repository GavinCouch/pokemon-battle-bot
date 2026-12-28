"""Construct depth and breadth arms from independently sealed teacher games.

A row is an observation. The unit of analysis and the sampling boundary are
whole games. A team or a seed shared by two depths is intentionally paired.
It must never be present twice in the same training arm.
"""

from dataclasses import dataclass
import json
from pathlib import Path
import numpy as np

from teacher import read, require, sha

ARMS = ("compact", "breadth", "deliberate", "hybrid", "historical", "pooled")
CONTRASTS = (
    ("deliberate", "breadth"),
    ("deliberate", "compact"),
    ("breadth", "compact"),
    ("hybrid", "breadth"),
    ("breadth", "historical"),
    ("pooled", "hybrid"),
    ("pooled", "historical"),
)
SEEDS = (271227, 271228, 271229)
IGNORED = {"cut", "tie", "length", "nonstandardFinish", "switchCycle"}


def load_json(path):
    return json.loads(Path(path).read_bytes())


def digest(record):
    return sha(json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False).encode())


def recognized(folder, expected, depth, scheduled):
    data = read(folder)
    run = load_json(folder / "run.json")
    info = load_json(folder / "sealed.json")
    require(
        run["games"] == expected
        and ("fixtureIds" in run) == scheduled
        and "practice" not in run
        and run["nodes"] == depth
        and run["worlds"] == 8,
        "Unexpected study or teacher budget",
    )
    require(
        set(info["rejected"]) <= IGNORED and 20 * info["eligible"] >= 19 * expected,
        "Technical failure or excessive exclusions",
    )
    if scheduled:
        summary = load_json(folder.with_suffix(".json"))
        require(
            summary["seal"] == data.digest
            and summary["run"] == sha((folder / "run.json").read_bytes())
            and summary["credit"] == 0
            and summary["eligible"] == info["eligible"]
            and summary["acceptedSimulations"] == depth * info["decisions"],
            "Missing independent verification",
        )
        file = folder.parent.parent / "full.json"
        full = load_json(file)
        cert = load_json(file.with_name("recheck.json"))
        require(cert["digest"] == sha(file.read_bytes()), "Training fixture plan changed")
        plan = next(r for r in full["sets"] if r["name"] == folder.name)
        indices = file.with_name(folder.name + ".json")
        require(
            sha(indices.read_bytes()) == plan["hash"]
            and load_json(indices) == run["fixtureIds"]
            and run["seed"] == plan["seed"],
            "Incorrect game or roster range",
        )
        builds = {r["seed"]: [a for a, _ in r["rosters"]] for r in full["teams"] if r["eligible"]}
        require(
            [builds[i] for i in run["fixtureIds"]] == [r["rosters"] for r in info["rows"]],
            "Roster changed relative to reservation",
        )
    return data, info["rows"]


def same_players(a, b):
    for key in ("format", "source", "worlds", "revision", "observer"):
        require(a.settings[key] == b.settings[key], "Different simulator or observer")
    for key in ("review", "identities"):
        require(a.settings.get(key) == b.settings.get(key), "Different teacher verifier")
    ai, bi = a.settings["inputs"], b.settings["inputs"]
    require(
        ai["referee"] == bi["referee"]
        and all(ai[s]["files"] == bi[s]["files"] for s in ("a", "b")),
        "Different executable, model or referee",
    )


def independent(a, b):
    same_players(a, b)
    require(
        a.rosters.isdisjoint(b.rosters)
        and (a.seed + a.count <= b.seed or b.seed + b.count <= a.seed),
        "Team or game overlap",
    )


def paired_rows(ordinary, deliberate):
    """Return compact IDs of valid games, aligned by attempt rather than success."""
    require(len(ordinary) == 2 * len(deliberate) > 0, "Unmatched arm sizes")
    base, more = [], []
    valid = [0, 0]
    for x, y in zip(ordinary, deliberate):
        require(
            x["id"] == y["id"] and x["rosters"] == y["rosters"],
            "Different roster or seed in depth pair",
        )
        kept = [not x.get("rejected"), not y.get("rejected")]
        if all(kept):
            base.append(valid[0])
            more.append(valid[1])
        for j in (0, 1):
            valid[j] += kept[j]
    tail = sum(not r.get("rejected") for r in ordinary[len(deliberate) :])
    require(
        20 * len(base) >= 19 * len(deliberate) and 20 * tail >= 19 * len(deliberate),
        "Too few aligned games",
    )
    return base, more, list(range(valid[0], valid[0] + tail))


@dataclass
class Sample:
    ids: np.ndarray
    board: np.ndarray
    outcome: np.ndarray
    backed_up: np.ndarray
    games: list
    digest: str
    visits: int

    def describe(self):
        return dict(
            digest=self.digest,
            games=len(self.games),
            positions=len(self.ids),
            simulations=self.visits,
            first_wins=sum(g["won"] for g in self.games),
        )


def subset(data, records, ids):
    rows = [r for r in records if not r.get("rejected")]
    require(
        ids and ids == sorted(set(ids)) and 0 <= ids[0] and ids[-1] < len(rows),
        "Expected nonempty ordered selection",
    )
    require(
        np.array_equal(np.bincount(data.ids), [r["states"] for r in rows]),
        "Position count mismatch",
    )
    games = []
    start = np.flatnonzero(np.r_[True, data.ids[1:] != data.ids[:-1]])
    require(np.array_equal(data.ids[start], np.arange(len(rows))), "Interleaved trajectories")
    for i in ids:
        r = rows[i]
        games.append(
            dict(
                id=r["id"],
                rosters=r["rosters"],
                game=r["sha256"],
                won=int(data.outcome[start[i]] > 0),
            )
        )
    # Some inputs can be excluded in only one arm. Rebuild contiguous
    # game IDs without letting the neighboring game inherit those states.
    table = np.full(len(rows), -1, dtype=np.int64)
    table[ids] = np.arange(len(ids))
    mapping = table[data.ids]
    use = mapping >= 0
    return Sample(
        mapping[use],
        data.board[use],
        data.outcome[use],
        data.backed_up[use],
        games,
        digest([data.digest, ids]),
        sum(rows[i]["decisions"] for i in ids) * data.settings["nodes"],
    )


def join(*parts):
    require(bool(parts), "No samples")
    games = [g for d in parts for g in d.games]
    n = len(games)
    require(
        len({g["id"] for g in games}) == n
        and len({b for g in games for b in g["rosters"]}) == 2 * n
        and len({g["game"] for g in games}) == n,
        "Duplicate game, seed or roster inside arm",
    )
    counts = np.concatenate([np.bincount(d.ids) for d in parts])
    require(len(counts) == n and counts.min() > 0, "Invalid source groups")
    return Sample(
        np.repeat(np.arange(n), counts),
        *(
            np.concatenate([getattr(d, k) for d in parts])
            for k in ("board", "outcome", "backed_up")
        ),
        games,
        digest([d.digest for d in parts]),
        sum(d.visits for d in parts),
    )


def sources(root, previous):
    ordinary, base = recognized(root / "ordinary", 4096, 6144, True)
    deeper, deep = recognized(root / "deliberate", 2048, 12288, True)
    original, old = recognized(previous / "train", 4096, 6144, False)
    selection, _ = recognized(previous / "val", 512, 6144, False)
    same_players(ordinary, deeper)
    require(ordinary.settings["script"] == deeper.settings["script"], "Teacher script changed")
    for part in (ordinary, deeper, original):
        independent(part, selection)
    for part in (ordinary, deeper):
        independent(part, original)
    compact, matched, extra = paired_rows(base, deep)
    small = subset(ordinary, base, compact)
    careful = subset(deeper, deep, matched)
    tail = subset(ordinary, base, extra)
    historical = subset(original, old, list(range(int(original.ids.max()) + 1)))
    hybrid = join(careful, tail)
    arms = dict(
        compact=small,
        breadth=join(small, tail),
        deliberate=careful,
        hybrid=hybrid,
        historical=historical,
        pooled=join(historical, hybrid),
    )
    require(tuple(arms) == ARMS, "Unexpected arm order")
    paired = list(zip(small.games, careful.games, strict=True))
    result = dict(
        validation=selection.digest,
        ordinary=ordinary.digest,
        deliberate=deeper.digest,
        prior=original.digest,
        aligned=len(paired),
        outcomeAgreement=sum(a["won"] == b["won"] for a, b in paired) / len(paired),
        sources={k: v.describe() for k, v in arms.items()},
        leagueCredit=0,
    )
    return arms, selection, result
