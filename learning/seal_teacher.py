"""Certify a complete second replay against the independently reserved roster plan."""
import argparse
import json
from pathlib import Path

import numpy as np

from quality_data import IGNORED, load_json
from teacher import read, require, sha


def certify(folder, restore):
    spec = load_json(folder / "run.json")
    report = load_json(folder / "sealed.json")
    root = folder.parent.parent
    plan_file = root / "full.json"
    plan = load_json(plan_file)
    proof = load_json(root / "recheck.json")
    require(proof["digest"] == sha(plan_file.read_bytes()), "Unaudited plan")
    group, = [r for r in plan["sets"] if r["name"] == folder.name]
    indices = root / (folder.name + ".json")
    require(
        spec["fixtureIds"] == load_json(indices)
        and sha(indices.read_bytes()) == group["hash"]
        and (spec["games"], spec["seed"], spec["nodes"], spec["worlds"])
        == (group["n"], group["seed"], group["nodes"], group["worlds"]),
        "Teacher options do not match the reservation",
    )
    builds = {t["seed"]: [a for a, _ in t["rosters"]] for t in plan["teams"] if t["eligible"]}
    require(
        [builds[k] for k in spec["fixtureIds"]] == [r["rosters"] for r in report["rows"]],
        "Unexpected teacher teams",
    )
    last = json.loads(restore.read_bytes().splitlines()[-1])
    require(
        last["restored"] == last["seen"] == report["seen"] == spec["games"]
        and all(last[k] == report[k] for k in ("eligible", "states", "events", "decisions", "rejected")),
        "Run a second pass over every stored game",
    )
    require(
        set(report["rejected"]) <= IGNORED and report["eligible"] * 20 >= 19 * spec["games"],
        "Technical failure or excessive exclusions",
    )
    data = read(folder)
    games = data.outcome[np.unique(data.ids, return_index=True)[1]]
    require(len(games) == report["eligible"], "Inconsistent accepted count")
    return dict(
        fold=folder.name,
        run=sha((folder / "run.json").read_bytes()),
        seal=data.digest,
        attempts=spec["games"],
        completed=report["completed"],
        eligible=report["eligible"],
        excluded=report["rejected"],
        states=len(data.ids),
        searches=report["decisions"],
        acceptedSimulations=report["decisions"] * spec["nodes"],
        bySeatWins=[int(np.sum(games == q)) for q in (1, -1)],
        credit=0,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("folder", type=Path)
    p.add_argument("restore", type=Path)
    args = p.parse_args()
    summary = certify(args.folder, args.restore)
    dest = args.folder.with_suffix(".json")
    if dest.exists():
        require(summary == load_json(dest), "Certificate changed")
    else:
        with dest.open("x") as f:
            json.dump(summary, f, indent=1)
    print(json.dumps(summary))
