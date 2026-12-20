"""Train OU action-ranking layers in local CPU games and export a standard policy."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess

REVISION = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text())["showdown"]["revision"]
WIDTH = 128
FULL = WIDTH + WIDTH * (2 * WIDTH + 1)


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def identity(x):
    return sha256(json.dumps(x, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def state(path, expected=None):
    if path.stat().st_size > 8_000_000:
        raise ValueError("Oversized optimizer checkpoint")
    saved = json.loads(path.read_bytes())
    if saved["schema"] != "ou-league-v1" or expected and saved["signature"] != expected:
        raise ValueError("Different league inputs")
    t = saved["totals"]
    if (not all(type(n) is int and n >= 0 for n in t.values()) or t["decisions"] == 0 or
            t["games"] != t["cuts"] + t["self_play"] + t["rolling"] + t["archive"] or
            t["archive_points"] > 2 * t["archive"] or t["rolling_points"] > 2 * t["rolling"]):
        raise ValueError("Invalid league totals")
    return saved


def config(args):
    archive = [digest(p) for p in args.archive]
    if len(set(archive)) != len(archive) or digest(args.initial) in archive:
        raise ValueError("Use distinct archived rivals and a separate initial policy")
    if not 2 <= len(archive) <= 12:
        raise ValueError("Use two to twelve archived policies")
    recipe = dict(revision=REVISION, seed=args.seed, batch=args.batch, lr=args.lr,
                  refresh=args.refresh, entropy=args.entropy, updates=args.updates)
    sources = dict(**recipe, initial=digest(args.initial), pool=digest(args.pool),
                   archive=archive, binary=digest(args.binary), driver=digest(__file__))
    signature = identity(sources)
    if args.resume:
        manifest, previous = verify(args.resume)
        if manifest["signature"] != signature:
            raise ValueError("Different league inputs")
        if previous["totals"]["games"] != previous["update"] * args.batch:
            raise ValueError("Mismatched update and game counts")
    job = dict(**recipe, initial=str(args.initial.resolve()), pool=str(args.pool.resolve()),
               archive=[str(p.resolve()) for p in args.archive], output=str(args.out.resolve()),
               resume=str(args.resume.resolve()) if args.resume else None, signature=signature,
               report=args.report, save=args.save, threads=args.threads, goal=args.goal, stop=args.stop)
    manifest = dict(sources=sources, signature=signature, threads=args.threads, goal=args.goal,
                    resume_sha256=digest(args.resume) if args.resume else None)
    return job, manifest


def train(args):
    job, manifest = config(args)
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    task = args.out / "job.json"
    task.write_text(json.dumps(job, indent=2)+"\n")
    with (args.out / "training.jsonl").open("x") as log, subprocess.Popen(
            [str(args.binary.resolve()), "--league", str(task.resolve())], stdout=subprocess.PIPE,
            text=True) as proc:
        try:
            for line in proc.stdout:
                row = json.loads(line)
                t = row["totals"]
                if t["games"] != row["update"] * args.batch or row["completed"] != t["games"] - t["cuts"]:
                    raise ValueError("Invalid training count")
                if row["saved"]:
                    path = args.out / f"update-{row['update']}.json"
                    if state(path, job["signature"])["totals"] != t:
                        raise ValueError("Counts differ from saved state")
                    row["sha256"] = digest(path)
                line = json.dumps(row, allow_nan=False)
                log.write(line + "\n")
                log.flush()
                print(line, flush=True)
        except BaseException:
            proc.terminate()
            raise
        if proc.wait():
            raise RuntimeError("League process failed")


def verify(path):
    manifest = json.loads((path.parent / "manifest.json").read_bytes())
    if identity(manifest["sources"]) != manifest["signature"] or manifest["sources"]["revision"] != REVISION:
        raise ValueError("Changed league manifest")
    check = state(path, manifest["signature"])
    update = check["update"]
    if check["totals"]["games"] != manifest["sources"]["batch"] * update:
        raise ValueError("Unexpected sample count")
    for line in (path.parent / "training.jsonl").read_text().splitlines():
        entry = json.loads(line)
        if entry["update"] == update and entry["saved"]:
            if entry["sha256"] != digest(path) or check["totals"] != entry["totals"]:
                raise ValueError("Checkpoint differs from training report")
            return manifest, check
    raise ValueError("Unreported checkpoint")


def export(args):
    import numpy as np
    from safetensors import safe_open
    from safetensors.numpy import load_file, save
    manifest, data = verify(args.state)
    if digest(args.initial) != manifest["sources"]["initial"]:
        raise ValueError("Wrong parent policy")
    with safe_open(args.initial, framework="numpy") as f:
        meta = f.metadata()
    if (meta["revision"], meta["format"], meta["architecture"], meta["width"]) != (
            REVISION, "gen9ou", "shared-v2", str(WIDTH)):
        raise ValueError("Expected a matching shared OU policy")
    params = load_file(args.initial)
    values = np.array(data["weights"], dtype="<u4").view("<f4")
    if values.shape != (FULL,) or not np.isfinite(values).all():
        raise ValueError("Invalid rank weights")
    rows = values[WIDTH:].reshape(WIDTH, 1 + 2*WIDTH)
    changes = {"actor.weight": values[:WIDTH][None], "rank.bias": rows[:, 0],
               "rank.weight": rows[:, 1:1+WIDTH], "context.weight": rows[:, 1+WIDTH:]}
    for k, v in changes.items():
        if params[k].shape != v.shape or np.max(np.abs(params[k] - v)) > .121:
            raise ValueError("Invalid parameter displacement")
        params[k] = v.copy()
    totals = data["totals"]
    meta.update(games=str(totals["games"]), samples=str(totals["decisions"]),
                cuts=str(totals["cuts"]), parent_sha256=digest(args.initial),
                seed=str(manifest["sources"]["seed"]), league_step=str(data["update"]),
                league_signature=data["signature"])
    with args.out.open("xb") as output:
        output.write(save(params, metadata=meta))
    print(json.dumps(dict(sha256=digest(args.out), update=data["update"], totals=totals,
                          completed=totals["games"] - totals["cuts"])))


def parser():
    cli = argparse.ArgumentParser()
    modes = cli.add_subparsers(required=True)
    p = modes.add_parser("train")
    p.set_defaults(func=train)
    for name in ["binary", "initial", "pool", "out"]:
        p.add_argument("--"+name, required=True, type=Path)
    p.add_argument("--archive", nargs="+", type=Path, required=True)
    p.add_argument("--resume", type=Path)
    for name, value in dict(seed=68150314, threads=4, batch=512, updates=200000, report=32,
                            save=512, refresh=256, stop=0, goal=100000000, lr=.00022, entropy=.008).items():
        p.add_argument("--"+name, default=value, type=type(value))
    p = modes.add_parser("export")
    p.set_defaults(func=export)
    p.add_argument("state", type=Path)
    p.add_argument("initial", type=Path)
    p.add_argument("out", type=Path)
    return cli


if __name__ == "__main__":
    args = parser().parse_args()
    args.func(args)
