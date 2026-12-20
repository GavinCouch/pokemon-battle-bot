"""Compare serial and overlapped self-play with the same seeds and batch geometry."""
import argparse
import json
from pathlib import Path
import statistics

import torch
from safetensors.torch import load_file

from train import parser, run


def timing(path):
    rows = [json.loads(x) for x in (path / "training.jsonl").read_text().splitlines()]
    initial, final = rows[0], rows[-1]
    assert initial["update"] == 1 and final["update"] > 1
    timed = 60 * (final["minutes"] - initial["minutes"])
    assert timed > 0
    rate = (final["samples"] - initial["samples"]) / timed
    return dict(seconds=round(timed, 3), samples_per_second=round(rate),
                games_per_second=round((final["completed"] - initial["completed"]) / timed, 3),
                roll_seconds=sum(x["roll_s"] for x in rows[1:]),
                train_seconds=sum(x["learn_s"] for x in rows[1:]),
                **{k: final[k] for k in ("games", "completed", "samples", "cuts", "unfinished")})


def measure(args):
    if args.updates < 3 or args.repeats < 2 or args.repeats % 2 or args.batch % 4:
        raise ValueError("Use at least three updates, even repeats and batch divisible by four")
    out = args.out
    out.mkdir(parents=True, exist_ok=False)
    report = {"device":args.device, "updates":args.updates, "batch":args.batch,
              "horizon":args.horizon, "threads":args.threads, "measurements":[]}
    for i in range(args.repeats):
        seed = args.seed + i
        pair = {"seed":seed, "order":["split", "pipeline"][::1 if i % 2 == 0 else -1]}
        first = None
        for mode in pair["order"]:
            path = out / f"{i}-{mode}"
            flags = ["--out", path, "--ou-pool", args.pool, "--init", args.init,
                     "--rollout", mode, "--threads", args.threads, "--torch-threads", 1,
                     "--device", args.device, "--width", 128, "--minibatch", args.minibatch,
                     "--batch", args.batch, "--horizon", args.horizon, "--epochs", 2,
                     "--seed", seed, "--reproducible", "--old-fraction", .25, "--diverse",
                     "--report", 1, "--save", args.updates, "--segment", args.updates,
                     "--updates", args.updates, "--aux", .025, "--lr", .00012, "--evaluate", 0]
            run(parser().parse_args(list(map(str, flags))))
            pair[mode] = timing(path)
            state = load_file(path / "resume.safetensors")
            if first is None:
                first = state
            else:
                assert set(state) == set(first)
                for key in state:
                    torch.testing.assert_close(state[key], first[key], rtol=0, atol=0, msg=key)
                pair["matched_tensors"] = len(state)
        for k in ("games", "completed", "samples", "cuts", "unfinished"):
            assert pair["split"][k] == pair["pipeline"][k]
        pair["ratio"] = pair["split"]["seconds"] / pair["pipeline"]["seconds"]
        print("matched", json.dumps(pair), flush=True)
        report["measurements"].append(pair)
    report["median_ratio"] = statistics.median(x["ratio"] for x in report["measurements"])
    (out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print("median relative speed", report["median_ratio"])


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("pool", type=Path)
    p.add_argument("init", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--device", default="mps" if torch.backends.mps.is_available() else "cpu")
    p.add_argument("--repeats", type=int, default=2)
    p.add_argument("--threads", type=int, default=3)
    p.add_argument("--batch", type=int, default=512)
    p.add_argument("--minibatch", type=int, default=3584)
    p.add_argument("--horizon", type=int, default=16)
    p.add_argument("--updates", type=int, default=6)
    p.add_argument("--seed", type=int, default=68008915)
    measure(p.parse_args())
