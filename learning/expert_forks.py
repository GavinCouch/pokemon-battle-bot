"""Game-clustered estimates for the opening pilot. No model or training output."""

from collections import Counter, defaultdict
import json
from pathlib import Path
import argparse
import hashlib
import os

import numpy as np


def require(x, why):
    if not x:
        raise ValueError(why)


def interval(rows):
    if not rows:
        return dict(clusters=0, comparisons=0)
    by_game = defaultdict(list)
    for game, a, b in rows:
        by_game[game].append((a, b))
    game_means = np.array([np.mean(x, axis=0) for x in by_game.values()])
    diffs = game_means[:, 0] - game_means[:, 1]
    random = np.random.default_rng(202612272301)
    samples = np.concatenate([
        diffs[random.integers(0, len(diffs), size=(100, len(diffs)))].mean(1)
        for _ in range(100)
    ])
    return dict(
        clusters=len(diffs), comparisons=len(rows),
        means=game_means.mean(axis=0).tolist(), change=float(diffs.mean()),
        paired95=np.quantile(samples, [0.025, 0.975]).tolist() if len(diffs) > 1 else None,
        benefit=int((diffs > 0).sum()), cost=int((diffs < 0).sum()), equal=int((diffs == 0).sum()),
    )


def score(outcomes, k, actor, rival):
    joint = (actor, rival) if k == 0 else (rival, actor)
    by_draw = [outcomes[draw, joint] for draw in (0, 1)]
    return float(np.mean([0.5 if x == "tie" else float(x == "p" + str(k + 1)) for x in by_draw]))


def analyze(mapped, audited):
    rows = mapped["rows"]
    forks = {r["seed"]: r["outcomes"] for r in audited["rows"]}
    require(len(forks) == len(audited["rows"]), "Repeated seed")
    require(len(rows) == len({r["seed"] for r in rows}), "Duplicate worlds")
    require(len(rows) == len({(r["index"],r["world"]) for r in rows}), "Duplicate slot")
    counts = Counter(worlds=len(rows))
    panels = defaultdict(list)
    coverage = defaultdict(Counter)
    sources = defaultdict(set)
    credit = 0
    for row in rows:
        g = row["index"]
        observed = row["observed"]
        proposed = [p["action"] for p in row["proposals"]]
        fallback = any(p["fallback"] for p in row["proposals"])
        future = forks.pop(row["seed"], [])
        expected = {(d, tuple(a)) for d in (0, 1) for a in row["orderPairs"]}
        table = {(r["draw"], tuple(r["actions"])): r["winner"] for r in future}
        require(len(table) == len(future) and set(table) == expected, "Incomplete joint intervention")
        bad = any(r["unavailable"] or r["fallbacks"] for r in future)
        counts["quarantined"] += int(bad)
        counts["fallback"] += int(fallback)
        counts["branched"] += int(bool(future))
        counts["games"] += len(future)
        for r in future:
            require(r["winner"] in ("p1", "p2", "tie") and r["orders"] == r["later"] + 4, "Invalid game")
            for field in ("turns", "searched", "forced", "later", "orders", "events", "fallbacks", "unavailable"):
                counts[field] += r[field]
            counts["ties"] += r["winner"] == "tie"
        for k, action in enumerate(observed):
            categories = ["all", "validation" if row["fold"] else "training",
                          "p" + str(k + 1)]
            if row["knockout"]:
                categories.append("knockout")
            if row["high"]:
                categories.append("both1900")
            for c in categories:
                coverage[c]["opportunities"] += 1
                coverage[c]["supported"] += action is not None
                sources[c, "opportunities"].add(g)
                if action is not None:
                    sources[c, "supported"].add(g)
            if action is None or fallback:
                continue
            categories.append("switch" if action.startswith("switch ") else "move")
            changed = action != proposed[k]
            for c in categories:
                coverage[c]["proposed"] += 1
                coverage[c]["changed"] += changed
                if changed:
                    sources[c, "changed"].add(g)
            if not changed:
                if not bad:
                    # Invariant difference only. No fabricated winner for agreements.
                    panels["includingAgreements"].append((g,0,0))
                continue
            if bad:
                panels["adverse"].append((g,0,1))
                panels["favorable"].append((g,1,0))
                continue
            def compare(reply):
                return score(table,k,action,reply), score(table,k,proposed[k],reply)
            human, bot = compare(proposed[1-k])
            for name in categories + ["adverse", "favorable", "includingAgreements"]:
                panels[name].append((g,human,bot))
            if observed[1-k] is not None:
                other, other_bot = compare(observed[1-k])
                panels["observedReply"].append((g,other,other_bot))
                panels["sameSubsetBotReply"].append((g,human,bot))
                panels["interaction"].append((g,other-other_bot,human-bot))
                if observed[1-k] != proposed[1-k]:
                    panels["changedReplyInteraction"].append((g,other-other_bot,human-bot))
    require(not forks and counts["games"] == mapped["stats"]["branches"], "Missing or extra branches")
    require(counts["searched"] + counts["forced"] + counts["fallbacks"] == counts["later"], "Missing checks")
    for (c, name), items in sources.items():
        coverage[c][name + "Games"] = len(items)
    results = {k: interval(rows) for k, rows in panels.items()}
    if "includingAgreements" in results:
        del results["includingAgreements"]["means"]
    return dict(counts=counts, coverage=dict(coverage), results=results, credit=credit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    def load(name):
        return json.loads((args.path / (name + ".json")).read_text())
    def sha(name):
        return hashlib.sha256((args.path / (name + ".json")).read_bytes()).hexdigest()
    practice, mapped, audited = (load(k) for k in ("practice","mapped","audited"))
    require(practice["key"] == mapped["key"] == audited["key"], "Study changed")
    report = analyze(mapped, audited)
    report.update(key=practice["key"], enrollment=load("receipt")["folds"],
                  draws=practice["stats"], mapping=mapped["stats"], verified=sha("audited"))
    text = json.dumps(report, indent=2, allow_nan=False) + "\n"
    if args.output.exists():
        require(args.output.read_text() == text, "Report changed")
    else:
        with args.output.open("x") as f:
            f.write(text)
    print(json.dumps(report["counts"]))
    print(json.dumps(report["results"].get("all")))


if __name__ == "__main__":
    main()
