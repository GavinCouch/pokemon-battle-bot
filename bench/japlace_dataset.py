"""Convert completed offline self-play records to the fork's training schema."""
import base64
from collections import Counter
import gzip
import io
import json
from pathlib import Path
import sys
import zlib

import numpy as np

revision = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text())["showdown"]["revision"]
source, destination, first, count = sys.argv[1:5]
out = Path(destination)
out.mkdir(parents=True, exist_ok=True)
if not int(count) > 0 or list(out.glob("chunk_*.npz")):
    raise ValueError("Select a positive count and an empty output directory")
stats = Counter()
cmd = None
for start in range(0, int(count), 25):
    rows = []
    for i in range(start, min(start + 25, int(count))):
        seed = int(first) + i
        with gzip.open(Path(source) / f"{seed}.json.gz", "rt") as file:
            result = json.load(file)
        log, trace = result["log"], result["trace"]
        if not cmd:
            cmd = result["cmd"]
        if cmd != result["cmd"] or cmd[-1] != "collect":
            raise ValueError("Mixed teacher configurations")
        if (log["seed"] != seed or log["revision"] != revision or log["format"] != "gen9randombattle"
                or len(log["inputs"]) != len(trace)):
            raise ValueError(f"Inconsistent record {seed}")
        stats["games"] += 1
        if log["winner"] == "tie":
            stats["ties"] += 1
            continue
        for side in ("p1", "p2"):
            turns = [t["decision"] for t in trace if t["side"] == side]
            revealed = {}
            for turn in turns:
                revealed.update(turn.get("observed", {}))
            for turn in turns:
                example = turn.get("example")
                if not example:
                    continue
                data = zlib.decompress(base64.b64decode(example["input"], validate=True))
                with np.load(io.BytesIO(data), allow_pickle=False) as npz:
                    x = dict(npz)
                if set(x) != {"board", "hist", "afeat", "mask", "target"}:
                    raise ValueError("Unexpected teacher features")
                if not all(np.isfinite(v).all() for v in x.values()):
                    raise ValueError("Non-finite teacher input")
                if abs(float(x["target"].sum()) - 1.) > 0.002 or x["target"][~x["mask"]].any():
                    raise ValueError("Unnormalized or unavailable target")
                labels = np.array([revealed.get(name, [-1] * 3) for name in example["species"]], np.int8)
                assert labels.shape == (6,3)
                for j, key in enumerate(("item_t", "ability_t", "tera_t")):
                    x[key] = labels[:, j]
                    stats[key] += int((labels[:,j] >= 0).sum())
                # Group both seats together so neither appears in training
                # when the other seat of the same game is held out.
                x["g"] = np.int32(i - start)
                x["value"] = np.float16(side == log["winner"])
                rows.append(x)
    if rows:
        stats["positions"] += len(rows)
        np.savez_compressed(out / f"chunk_{start:05d}.npz",
                            **{key: np.stack([x[key] for x in rows]) for key in rows[0]})
print(json.dumps(dict(stats), sort_keys=True))
