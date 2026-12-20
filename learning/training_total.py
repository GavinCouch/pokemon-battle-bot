"""Audit one chain of local training segments. Never sum cumulative counters."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

from safetensors import safe_open


def require(valid, message):
    if not valid:
        raise ValueError(message)


def audit(paths):
    previous = None
    signature = None
    checkpoints = []
    for raw in paths:
        folder = Path(raw)
        schedule = json.loads((folder / "schedule.json").read_text())
        parent = schedule.pop("continuation", None)
        digest = schedule.pop("sha256")
        require(digest == sha256(json.dumps(schedule, sort_keys=True).encode()).hexdigest(),
                "Edited manifest")
        require(parent == previous, "Missing, repeated or out-of-order segment")
        require(signature in (None, digest), "Changed training run")
        signature = digest
        opts = schedule["settings"]
        span = opts["segment"]
        require(span > 0, "Missing segment length")
        path = folder / "resume.safetensors"
        with safe_open(path, framework="pt", device="cpu") as f:
            metadata = f.metadata()
        require(metadata["signature"] == digest, "Checkpoint from another run")
        counters = json.loads(metadata["counters"])
        previous = {**counters, "file": sha256(path.read_bytes()).hexdigest()}
        start = 0 if parent is None else parent["update"]
        end = counters["update"]
        require(start < end <= opts["updates"], "Bad update order")
        require(end % span == 0 or end == opts["updates"], "Incomplete segment")
        frozen = round(2 * opts["batch"] * opts["old_fraction"]) // 2
        expected = (2 * opts["batch"] - frozen) * opts["horizon"] * end
        require(counters["samples"] == expected, "Wrong number of samples")
        before = {k: parent[k] if parent else 0 for k in counters}
        require(all(isinstance(x, int) and x >= before[k] for k, x in counters.items()), "Bad totals")
        require(counters["cuts"] <= counters["games"], "More cuts than games")
        require(counters["games"] <= end * opts["horizon"] * opts["batch"], "Impossible game count")
        log = folder / "training.jsonl"
        with log.open() as history:
            for line in history:
                row = json.loads(line)
                if row["update"] == end:
                    break
            else:
                raise ValueError("No training report for the saved boundary")
        require({k: row[k] for k in counters} == counters, "Checkpoint disagrees with training log")
        complete = counters["games"] - counters["cuts"]
        new_games = complete - (before["games"] - before["cuts"])
        require(new_games >= 0, "Completed count decreased")
        checkpoints.append(dict(start=start, end=end, new_completed=new_games, file=previous["file"]))
    require(previous is not None, "No training segments")
    require(sum(c["new_completed"] for c in checkpoints) == complete, "Overlapping segments")
    return dict(schedule=signature, revision=schedule["revision"], completed=complete,
                **counters, checkpoints=checkpoints)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+")
    print(json.dumps(audit(parser.parse_args().paths), indent=2))
