"""Extract public, rated Gen 9 OU decisions from fixed Metamon shards.

Read only a local copy. Drop account labels, chat, nicknames, timestamps,
winner, room ID, replays of other formats and any player below the cutoff.
"""
import argparse
from collections import Counter
from datetime import datetime, timezone
import gzip
import hashlib
import json
from pathlib import Path
import re

REVISION = "792a86b5cdbcab9696032e947483b218453a0d4f"
DATASET = "https://huggingface.co/datasets/jakegrigsby/metamon-raw-replays"
HASHES = (
    "8d63af71f07158e76a08d18980dc85eebe75765df6d7b4f3909d8f87aadd2448",
    "95a984b593e7bcc6847fc3a3c7aa96563c4b14a0bb8bade896e333d0572c84c5",
    "8c2e07d1800ea2b84ffd64a43f3fbe627ab27e7a860eb69cb42efe14bbcc97ea",
    "bf1ce2563ad24631524fbd78962252f398e7b649c49d06cba785fccf74e4480f",
    "1f9dba0578fd10fd96d93bb220a75ba096023784e8d710d461de5e82e01be96c",
    "f721d1ee3ee41251691f94ca5477c080a26f339bd7bfb8363b6a1cbdd62f0705",
    "2eede31d39b51341e7c8b142fc4fdd294af28b6d5e5b1921b589f00b1b37cde1",
    "b556e82e97377752688bedf59d1b3319fc7bc02ee0ab5f49146d40e193cbf4e4",
)
MINIMUM = 1700
NAME = re.compile(r"[A-Za-z0-9 .'\-:é♀♂]{1,55}")
HEALTH = re.compile(r"[0-9]{1,4}(?:/[0-9]{1,4})?(?: (?:slp|brn|tox|par|psn|frz|fnt))?")
STAT = {"atk", "spa", "def", "spd", "spe"}
SIMPLE = {"faint", "-clearboost", "-clearnegativeboost", "-enditem", "-curestatus",
          "-clearpositiveboost", "cant", "-mega"}
CHANGES = {"switch", "drag", "replace", "detailschange", "-formechange"}


def file_sha(file):
    with Path(file).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def clean(raw):
    """Project protocol events to a narrow alphabet without identity fields."""
    a = (raw + "||||||").split("|")
    if a[0]:
        return
    kind, actor, arg, value = a[1:5]
    if kind in ("turn",) and actor.isdigit():
        return "|turn|" + actor
    if kind in ("-clearallboost", "-swapsideconditions", "upkeep"):
        return "|" + kind
    if not re.fullmatch(r"p[12]a?(?::.*)?", actor):
        return
    who = actor[:2]
    pre = "|" + kind + "|" + who
    if kind in SIMPLE:
        return pre
    if kind in CHANGES:
        species = arg.split(",")[0]
        if not NAME.fullmatch(species):
            return "|unknown|" + who
        if kind in ("switch", "drag", "replace") and HEALTH.fullmatch(value):
            return pre + "|" + species + "|" + value
        return pre + "|" + species
    if kind == "move":
        if not NAME.fullmatch(arg) or any(x.startswith("[from]") for x in a[5:]):
            return "|indirect|" + who
        return pre + "|" + arg
    if kind in ("-damage", "-heal") and HEALTH.fullmatch(arg):
        return pre + "|" + arg
    if kind in ("-terastallize", "-status", "-sidestart", "-sideend") and NAME.fullmatch(arg):
        return pre + "|" + arg
    if kind in ("-boost", "-unboost", "-setboost") and arg in STAT and re.fullmatch(r"-?[0-6]", value):
        return pre + "|" + arg + "|" + value


def extract(log):
    lines = log.splitlines()
    if "|gametype|singles" not in lines or not any(x.startswith("|rated") for x in lines):
        return
    ratings = {}
    events = []
    for line in lines:
        if line.startswith("|player|"):
            fields = line.split("|")
            if len(fields) > 5 and fields[2] not in ratings:
                if not fields[5].isdigit():
                    return
                ratings[fields[2]] = int(fields[5])
        elif line.startswith("|turn|"):
            if set(ratings) != {"p1", "p2"} or min(ratings.values()) < MINIMUM:
                return
        event = clean(line)
        if event:
            events.append(event)
    if "|turn|1" in events and not any(x.startswith("|unknown|") for x in events):
        return events


def split(seconds):
    # Chronological partitions are fixed before training. Use only the
    # post-Indigo Disk period, with the newest months reserved for scoring.
    date = datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m")
    if date < "2024-01" or date > "2026-05":
        return None
    if date < "2026-01":
        return 0
    if date < "2026-03":
        return 1
    return 2


def convert(src, dest):
    import pyarrow as pa
    import pyarrow.parquet as pq
    counts = Counter()
    sources = {}
    seen = set()
    hashes = set()
    dest.mkdir()
    logs = dest / "public.gz"
    with gzip.GzipFile(filename="", mode="wb", fileobj=logs.open("wb"), compresslevel=2, mtime=0) as file:
        for index, sha in enumerate(HASHES):
            name = f"train-{index:05d}-of-00046.parquet"
            source = src / name
            if file_sha(source) != sha:
                raise ValueError("Unexpected source " + name)
            sources[name] = sha
            data = pq.ParquetFile(source)
            for rows in data.iter_batches(columns=["id", "formatid", "uploadtime", "log"], batch_size=256,
                                          use_threads=False):
                for game in rows.to_pylist():
                    counts["read"] += 1
                    if game["formatid"] != "gen9ou":
                        continue
                    fold = split(game["uploadtime"])
                    if fold is None:
                        continue
                    events = extract(game["log"])
                    if not events:
                        continue
                    key = hashlib.sha256(game["id"].encode()).digest()
                    digest = hashlib.sha256("\n".join(events).encode()).digest()
                    if key in seen or digest in hashes:
                        counts["duplicates"] += 1
                        continue
                    seen.add(key)
                    hashes.add(digest)
                    counts[["training", "validation", "test"][fold]] += 1
                    file.write((json.dumps([fold, events], separators=(",", ":")) + "\n").encode())
            print(index, counts, flush=True)
    stats = dict(dataset=DATASET, revision=REVISION, files=sources, pyarrow=pa.__version__,
                 counts=dict(counts), minBoth=MINIMUM, public=file_sha(logs))
    (dest / "sources.json").write_text(json.dumps(stats, indent=2) + "\n")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("source", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    convert(args.source, args.out)
