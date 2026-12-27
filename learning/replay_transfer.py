"""A one-use check across time, players, team previews and rating bands.

Save scrubbed decision inputs locally. Never include the original player names
or upload identifiers in a model, output record or report.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess

import numpy as np

from expert_corpus import check_rows, COLUMNS, SCHEMA
from expert_replays import (
    digest,
    token,
    key,
    clean,
    species,
    extract_transfer_check,
    extract_switch_check,
    Reject,
    SOURCE,
    VERSION,
    PIN,
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def header(prefix, dex):
    """Rating, account and preview fingerprints, with no action history."""
    if not prefix:
        return None
    people, teams = {}, {"p1": [], "p2": []}
    for line in prefix.splitlines():
        if line == "|start":
            break
        if line.startswith("|player|"):
            fields = line.split("|")
            if (
                len(fields) != 6
                or not fields[5].isdigit()
                or fields[2] in people
                or not key(fields[3])
            ):
                return None
            people[fields[2]] = (token(key(fields[3])), int(fields[5]))
        if line.startswith("|poke|"):
            try:
                view = clean(line, dex)
                if view:
                    _, _, seat, name = view.split("|")
                    teams[seat].append(species(name, dex)[1])
            except (Reject, KeyError):
                continue
    if set(people) != {"p1", "p2"}:
        return None
    users, ratings = zip(people["p1"], people["p2"])
    squads = tuple(token("|".join(sorted(s))) for s in teams.values() if len(s) == 6)
    return users, squads, ratings


def independent(records, latest, accounts, previews, reserved, report):
    ids = Counter(r["number"] for r in records)
    signatures = Counter(r["signature"] for r in records)
    people, teams = set(), set()
    ordered = sorted(records, key=lambda g: (g["month"], g["number"]), reverse=True)
    for r in ordered:
        if r["number"] <= latest:
            report["time"] += 1
        elif r["number"] in reserved or ids[r["number"]] > 1 or signatures[r["signature"]] > 1:
            report["duplicate"] += 1
        elif len(set(r["people"])) < 2 or len(set(r["teams"])) < 2:
            report["mirror"] += 1
        elif accounts.intersection(r["people"]) or previews.intersection(r["teams"]):
            report["previous"] += 1
        elif people.intersection(r["people"]) or teams.intersection(r["teams"]):
            report["reused"] += 1
        else:
            people.update(r["people"])
            teams.update(r["teams"])
            yield r


def switch_header(month, ratings):
    """Decide access using the header alone, before reading any actions."""
    if min(ratings) >= 1800 or (month >= "2026-01" and min(ratings) >= 1700):
        return "protected"
    if "2025-09" <= month <= "2025-12" and min(ratings) >= 1700 and max(ratings) < 3000:
        return "candidate"
    return "outside"


def public_window(source, dex, counts, *, switches=False):
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    pins = json.loads(Path(__file__).with_name("expert_shards.json").read_text())
    require(pins["dataset"] == SOURCE and pins["revision"] == VERSION, "Unexpected replay revision")
    latest = 0
    accounts, previews, reserved = set(), set(), set()
    possible = []
    for name, expected in pins["files"].items():
        path = source / name
        require(digest(path) == expected, "Different local shard")
        for group in pq.ParquetFile(path).iter_batches(
            batch_size=512,
            use_threads=False,
            columns=["id", "players", "formatid", "log", "uploadtime"],
        ):
            rows = group.filter(pc.equal(group["formatid"], "gen9ou"))
            prefixes = pc.list_element(
                pc.split_pattern_regex(rows["log"], pattern=r"(?m)^\|start\r?$", max_splits=1), 0
            )
            for i, (rid, seconds, prefix) in enumerate(
                zip(rows["id"].to_pylist(), rows["uploadtime"].to_pylist(), prefixes.to_pylist())
            ):
                counts["ou"] += 1
                if not re.fullmatch("gen9ou-[1-9][0-9]{1,15}", rid):
                    continue
                number = int(rid.split("-")[1])
                month = datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m")
                if not "2024-01" <= month <= "2026-05":
                    continue
                if month < ("2025-09" if switches else "2026-01"):
                    latest = max(latest, number)
                info = header(prefix, dex)
                if not info:
                    continue
                users, squads, ratings = info
                cohort = switch_header(month, ratings) if switches else None
                if cohort == "outside":
                    continue
                if min(ratings) >= 1800 or cohort == "protected":
                    accounts.update(users)
                    previews.update(squads)
                    reserved.add(number)
                    counts["protected"] += 1
                    continue
                if not switches and (month < "2026-01" or min(ratings) < 1700 or max(ratings) >= 3000):
                    continue
                # Read the rest only after ruling out any member of the
                # original population by the two pregame ratings.
                counts["candidates"] += 1
                try:
                    extractor = extract_switch_check if switches else extract_transfer_check
                    game = extractor(rows.slice(i, 1).to_pylist()[0], dex)
                except Reject as err:
                    counts[str(err)] += 1
                    continue
                require(
                    (game["people"], game["teams"], game["ratings"]) == info,
                    "Header and scrubber disagree",
                )
                possible.append(game)
        print("processed", counts["ou"], "headers", flush=True)
    require(
        counts["ou"] == 466408 and counts["protected"] >= 1939 and latest > 0, "Incomplete scan"
    )
    counts["qualified"] = len(possible)
    return list(independent(possible, latest, accounts, previews, reserved, counts))


def encode(args, *, switches=False):
    require(
        digest(args.dex) == "2e6407429c5c5281efab89746ee3d91345bae7df102ff114103690e38b8e0ba0",
        "Different replay vocabulary",
    )
    dex = json.loads(args.dex.read_text())
    require(dex["revision"] == PIN, "Unexpected simulator")
    args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
    counts = Counter()
    cases = public_window(args.source, dex, counts, switches=switches)
    n = len(cases)
    require(
        n >= 2
        and len({p for g in cases for p in g["people"]}) == 2 * n
        and len({s for g in cases for s in g["teams"]}) == 2 * n,
        "Missing independence",
    )
    sidecar = []
    lines = []
    for g in cases:
        # Two is an evaluation-only label. The numeric tier is not a feature.
        # Set its placeholder to zero because the training tiers start at 1800.
        sidecar.append(
            [2, 0, 0, int(g["finished"]), sum(e.startswith("|turn|") for e in g["events"])]
        )
        lines.append(
            json.dumps([2, [0, 0], g["finished"], g["winner"], g["events"]], separators=(",", ":"))
            + "\n"
        )
    stream = "".join(lines).encode()
    native = subprocess.run([args.encoder], input=stream, capture_output=True, check=True)
    stats = json.loads(native.stderr)
    require(
        stats["schema"] == SCHEMA
        and stats["discarded"] == 0
        and stats["width"] == COLUMNS
        and stats["counts"][2][5] == n,
        "Corrupt encoding",
    )
    rows = np.frombuffer(native.stdout, dtype="<f4").reshape(-1, COLUMNS)
    check_rows(rows, sidecar, stats)
    record = dict(
        version="switch-transfer-v1" if switches else "transfer-v1",
        scope="evaluation-only",
        counts=counts,
        stats=stats,
        games=n,
        finished=sum(s[3] for s in sidecar),
        bothBelow=sum(max(g["ratings"]) < 1800 for g in cases),
        scrubbed=hashlib.sha256(stream).hexdigest(),
        dex=digest(args.dex),
        encoder=digest(args.encoder),
        rows=hashlib.sha256(native.stdout).hexdigest(),
        league=0,
    )
    with (args.out / "observations.bin").open("xb") as f:
        f.write(native.stdout)
    with (args.out / "inputs.json").open("x") as f:
        json.dump(record, f, indent=2, allow_nan=False)
    print(n, "evaluation games", stats["rows"], "decisions", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for k in ("source", "dex", "encoder", "out"):
        p.add_argument(k, type=Path)
    p.add_argument("--switch-transfer", action="store_true")
    args = p.parse_args()
    encode(args, switches=args.switch_transfer)
