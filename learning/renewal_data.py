"""Join audited OU trajectories without joining paired counterfactuals into one dataset."""

from dataclasses import asdict
import base64
import gzip
import json
import numpy as np
from safetensors import safe_open

from quality_confirmation import validate_choices
from quality_data import SEEDS, digest, join, load_json, recognized, sources, subset
from quality_fit import Recipe
from teacher import require, sha

NEW = ("baseline", "renewed", "broad", "emphasis", "permuted")
PANELS = ("oldcheck", "newcheck")
CONTRASTS = (
    ("broad", "anchor"),
    ("renewed", "baseline"),
    ("baseline", "anchor"),
    ("broad", "renewed"),
    ("emphasis", "broad"),
    ("emphasis", "permuted"),
    ("permuted", "broad"),
)


def ordered(rows):
    return [r for r in rows if not r.get("rejected")]


def paired_indices(left, right):
    require(len(left) == len(right) > 0, "Incomplete source pair")
    selected = [[], []]
    accepted = [0, 0]
    for a, b in zip(left, right, strict=True):
        require(a["id"] == b["id"] and a["rosters"] == b["rosters"], "Different initial matchup")
        if not (a.get("rejected") or b.get("rejected")):
            for indices, k in zip(selected, accepted, strict=True):
                indices.append(k)
        accepted[0] += int(not a.get("rejected"))
        accepted[1] += int(not b.get("rejected"))
    require(20 * len(selected[0]) >= 19 * len(left), "Excessive paired exclusions")
    return selected


def validate_binding(a, b, evaluator):
    # Both sides see the same revision of the actor, executable and referee.
    for key in (
        "source",
        "revision",
        "format",
        "nodes",
        "worlds",
        "script",
        "observer",
        "identities",
        "review",
        "binding",
        "control",
    ):
        require(a[key] == b[key], "Changed teacher configuration")
    require(a["inputs"]["referee"] == b["inputs"]["referee"], "Changed game engine")
    require("evaluator" not in a and b.get("evaluator") == evaluator, "Unexpected teacher lineage")
    for player in ("a", "b"):
        x, y = a["inputs"][player]["files"], b["inputs"][player]["files"]
        require(
            a["inputs"][player]["commandSHA256"] == a["control"] != b["inputs"][player]["commandSHA256"],
            "Unexplained change in teacher command",
        )
        require(len(x) == len(y) == 3 and x[:2] == y[:2], "Changed executable or actor")
        require(x[2] != y[2] and y[2] == {"index": 5, "sha256": evaluator["sha256"]}, "Changed value model")


def anchors(args, cohort):
    prior = load_json(args.fits / "recipe.json")
    require(
        prior["cohort"] == cohort
        and prior["schedule"] == asdict(Recipe())
        and prior["base"] == sha(args.base.read_bytes())
        and prior["native"] == sha(args.native.read_bytes()),
        "Prior fit is not the referenced experiment",
    )
    models = validate_choices(args.fits, prior, load_json(args.fits / "selections.json"))
    files = {seed: models["pooled", seed] for seed in SEEDS}
    require(sha(files[SEEDS[0]].read_bytes()) == args.teacher_sha, "Bad teacher value")
    with safe_open(files[SEEDS[0]], framework="pt") as f:
        header = f.metadata()
    require(
        header["architecture"] == "value-v2"
        and header["format"] == "gen9ou"
        and header["source"] == "local-guided-teacher"
        and header["teacher"] == cohort["sources"]["pooled"]["digest"]
        and header["fit"] == digest([prior, "pooled", SEEDS[0]])
        and header["parent"] == prior["base"],
        "Teacher metadata mismatch",
    )
    return files, dict(
        sha256=args.teacher_sha, training=header["teacher"], fit=header["fit"], parent=header["parent"]
    )


def disjoint(*groups):
    seen = set()
    for group in groups:
        keys = set()
        for r in group:
            row = {("id", r["id"]), *(("team", x) for x in r["rosters"])}
            require(len(row) == 3 and keys.isdisjoint(row), "Repeated roster in one group")
            keys.update(row)
        require(seen.isdisjoint(keys), "Overlap between splits")
        seen.update(keys)


_OFFLINE_CORE = (
    "benchmark",
    "battle",
    "competitor",
    "formats",
    "players",
    "tactics/lead",
    "tactics/rank",
)


def offline_referees(earlier, current, builds=None):
    """Validate the teacher's historical archive against two complete compiled builds.

    The aggregate in benchmarkInputs includes the paired-match CLI. That
    entry point is not used by the teacher. This exception is only for
    the reference archive, never between arms of the new experiment.
    """
    for value in (earlier, current):
        require(
            isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value),
            "Invalid referee digest",
        )
    if builds is None:
        require(earlier == current, "Need both original offline referee builds")
        return {"same": earlier}
    require(len(builds) == 2, "Need the old and new compiled builds")
    sections = []
    for folder, expected_hash in zip(builds, (earlier, current), strict=True):
        files = [(folder / (name + ".js")).read_bytes() for name in _OFFLINE_CORE]
        require(all(files) and sha(b"".join(files)) == expected_hash, "Mismatched referee manifest")
        sections.append(files)
    require(sections[0][1:] == sections[1][1:], "Teacher game code changed")
    return {
        "earlier": earlier,
        "current": current,
        "cli": [sha(files[0]) for files in sections],
        "shared": {k: sha(v) for k, v in zip(_OFFLINE_CORE[1:], sections[0][1:], strict=True)},
    }


def read_split(args):
    original, validation, prior = sources(args.depth, args.previous)
    parent = original["pooled"]
    del original
    require(len(parent.games) == 8188, "Expected the earlier combined corpus")
    files, info = anchors(args, prior)
    base, base_rows = recognized(args.runs / "baseline", 4096, 6144, True)
    updated, update_rows = recognized(args.runs / "renewed", 4096, 6144, True)
    extra, extra_rows = recognized(args.runs / "extra", 8192, 6144, True)
    validate_binding(base.settings, updated.settings, info)
    require(updated.settings == extra.settings, "Secondary teacher changed")
    previous = load_json(args.previous / "train/run.json")
    require(
        base.settings["inputs"]["a"]["files"] == previous["inputs"]["a"]["files"]
        and base.settings["observer"] == previous["observer"],
        "Teacher control mismatch",
    )
    archive = offline_referees(
        previous["inputs"]["referee"], base.settings["inputs"]["referee"], args.offline_builds
    )
    left, right = paired_indices(base_rows, update_rows)
    a = subset(base, base_rows, left)
    b = subset(updated, update_rows, right)
    add = subset(extra, extra_rows, list(range(len(ordered(extra_rows)))))
    val_rows = load_json(args.previous / "val/sealed.json")["rows"]
    # Include rejected sources too. All paired IDs were checked together above.
    reserved = [
        load_json(path / "sealed.json")["rows"]
        for path in (args.previous / "train", args.depth / "ordinary")
    ]
    disjoint(*reserved, base_rows, extra_rows, val_rows)
    broad = join(parent, b, add)
    arms = dict(
        baseline=join(parent, a), renewed=join(parent, b), broad=broad, emphasis=broad, permuted=broad
    )
    plan = dict(
        parent=parent.describe(),
        archive=archive,
        selection=validation.digest,
        training={name: data.describe() for name, data in arms.items()},
        inputs={
            name: sha((args.runs / name / "sealed.json").read_bytes())
            for name in ("baseline", "renewed", "extra")
        },
        models={str(s): sha(files[s].read_bytes()) for s in SEEDS},
        aligned=len(left),
        extra=len(add.games),
        evaluator=info,
        agreement=sum(x["won"] == y["won"] for x, y in zip(a.games, b.games, strict=True)) / len(left),
    )
    return (
        arms,
        validation,
        files,
        plan,
        (base.settings, updated.settings),
        reserved + [base_rows, extra_rows, val_rows],
    )


def assess_split(args, settings, prior_rows):
    panels = {}
    groups = list(prior_rows)
    for k, reference in zip(PANELS, settings, strict=True):
        corpus, rows = recognized(args.runs / k, 1024, 6144, True)
        require(corpus.settings == reference, "Unexpected assessment player")
        groups.append(rows)
        panels[k] = subset(corpus, rows, list(range(len(ordered(rows)))))
    disjoint(*groups)
    return panels


def forecasts(sample, folders):
    """Extract contemporaneous estimates only. Never use backed_up as a raw estimate."""
    paths = {}
    for folder in folders:
        for r in ordered(load_json(folder / "sealed.json")["rows"]):
            key = r["sha256"]
            require(key not in paths, "Duplicate source receipt")
            paths[key] = folder / (str(r["id"]) + ".json.gz")
    estimates = np.empty(len(sample.ids), np.float32)
    votes = np.zeros(len(sample.ids), np.int8)
    offset = 0
    for k, g in enumerate(sample.games):
        raw = paths[g["game"]].read_bytes()
        require(sha(raw) == g["game"], "Forecast source changed")
        record = json.loads(gzip.decompress(raw))
        require(
            record["id"] == g["id"] and record["rosters"] == g["rosters"] and not record.get("rejected"),
            "Unexpected source game",
        )
        states = base64.b64decode(record["data"], validate=True)
        require(sha(states) == record["digest"], "Forecast array changed")
        a = np.frombuffer(states, dtype="<f4").reshape(-1, 388)
        stop = offset + len(a)
        block = slice(offset, stop)
        require(
            len(a) > 0
            and np.all(sample.ids[block] == k)
            and np.array_equal(sample.board[block], a[:, 4:].reshape(-1, 2, 192))
            and np.isin(a[:, 2], [0, 1, 2]).all()
            and np.isfinite(a[:, 1]).all()
            and np.all(np.abs(a[:, 1]) <= 1),
            "Invalid alignment with teacher decisions",
        )
        estimates[block] = 0.5 * (a[:, 1] + 1)
        votes[block] = a[:, 2]
        offset = stop
    require(offset == len(sample.ids), "Missing search records")
    return estimates, votes


def factors(ids, votes, search, anchor, seed):
    """A capped gradient emphasis and an exchangeable within-game control."""
    n = len(ids)
    require(
        n > 0
        and ids.shape == votes.shape == anchor.shape == search.shape == (n,)
        and np.issubdtype(ids.dtype, np.integer)
        and ids[0] == 0
        and np.isin(np.diff(ids), [0, 1]).all()
        and np.isin(votes, [0, 1, 2]).all(),
        "Invalid decision groups",
    )
    for p in (anchor, search):
        require(np.isfinite(p).all() and np.all(p >= 0) and np.all(p <= 1), "Invalid teacher probability")
    eligible = votes > 0
    d = np.abs(search.astype(np.float64) - anchor.astype(np.float64))
    raw = 1.0 + 4.0 * d
    counts = np.bincount(ids[eligible], minlength=int(ids[-1]) + 1)
    masses = np.bincount(ids[eligible], weights=raw[eligible], minlength=len(counts))
    # With no votes NumPy returns integer counts even for weighted bincount.
    scale = np.divide(counts, masses, out=np.ones(len(masses), dtype=np.float64), where=masses > 0)
    weights = np.where(eligible, raw * scale[ids], 1.0).astype(np.float32)
    placebo = weights.copy()
    rng = np.random.default_rng([seed, 192, 6144])
    edges = np.r_[0, np.flatnonzero(np.diff(ids)) + 1, n]
    for start, stop in zip(edges[:-1], edges[1:], strict=True):
        idx = start + np.flatnonzero(eligible[start:stop])
        placebo[idx] = weights[rng.permutation(idx)]
    return {"emphasis": weights, "permuted": placebo}
