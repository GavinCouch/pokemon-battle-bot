"""An equal-optimizer-work comparison of four paired and two history treatments.

Never load a test corpus during training. Commit one intact local epoch at a
time, including the moments and the training recipe identity. The optional
new value files are for offline comparisons only.
"""

import argparse
from dataclasses import asdict, dataclass
import json
import math
import os
from pathlib import Path
import tempfile
import time

import numpy as np
from safetensors.torch import load_file, save_file
import torch
from torch.nn import functional as F

from quality_data import ARMS, SEEDS, digest, load_json, sources
from teacher import require, sha
from train_teacher import arrays, average_by_game, check_native, evaluate, initial
from train_value import REVISION, Value


@dataclass(frozen=True)
class Recipe:
    epochs: int = 24
    steps: int = 200
    batch: int = 1024
    start: float = 0.00065
    end: float = 0.00008
    decay: float = 0.003
    clipping: float = 1.0

    def lr(self, epoch):
        require(0 <= epoch < self.epochs, "Invalid training phase")
        return (
            self.end + (self.start - self.end) * (1 + math.cos(math.pi * epoch / self.epochs)) / 2
        )


def batches(n, seed, epoch, recipe):
    """An epoch is a fixed amount of training, independent of game count."""
    require(n > 0 and seed > 0 and 0 <= epoch < recipe.epochs, "Bad sampler metadata")
    rng = np.random.default_rng([seed, epoch])
    total = recipe.steps * recipe.batch
    indices = np.empty(total, np.int64)
    for start in range(0, total, n):
        chunk = indices[start : start + n]
        chunk[:] = rng.permutation(n)[: len(chunk)]
    return indices.reshape(recipe.steps, recipe.batch)


def stable(path, obj):
    # Publish only complete files. Link avoids replacing a concurrently
    # produced result. Every caller verifies equal contents on reuse.
    data = json.dumps(obj, sort_keys=True, indent=2, allow_nan=False) + "\n"
    if path.exists():
        require(path.read_text() == data, "Existing output differs: " + path.name)
        return
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
        os.link(f.name, path)


def clone_cpu(model):
    return {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}


def check_moments(optimizer, steps):
    for group in optimizer.param_groups:
        for weight in group["params"]:
            m = optimizer.state[weight]
            require(
                m["step"].item() == steps
                and bool(torch.isfinite(weight).all())
                and bool((m["exp_avg_sq"] >= 0).all())
                and all(
                    v.shape == weight.shape and bool(torch.isfinite(v).all())
                    for v in (m["exp_avg"], m["exp_avg_sq"])
                ),
                "Incomplete optimizer state",
            )


def persist(folder, payload):
    """Commit weights, moments and the record in the same directory rename."""
    name = f"epoch-{payload['epoch']:03}"
    stage = Path(tempfile.mkdtemp(dir=folder, prefix=".saving-"))
    file = stage / "data.pt"
    with file.open("xb") as stream:
        torch.save(payload, stream)
        stream.flush()
        os.fsync(stream.fileno())
    meta = dict(run=payload["run"], epoch=payload["epoch"], data=sha(file.read_bytes()))
    stable(stage / "manifest.json", meta)
    stage.rename(folder / name)
    return meta["data"]


def recover(folder, run, recipe, model, optimizer, device, *, n, seed):
    dirs = sorted(folder.glob("epoch-*"))
    if not dirs:
        return [], None, None
    require(len(dirs) <= recipe.epochs, "Unplanned extra training")
    previous = None
    old_history, best, selected = [], math.inf, None
    for i, sub in enumerate(dirs, 1):
        require(sub.name == f"epoch-{i:03}", "Missing committed epoch")
        meta = load_json(sub / "manifest.json")
        checksum = sha((sub / "data.pt").read_bytes())
        require(meta == {"run": run, "epoch": i, "data": checksum}, "Wrong checkpoint or checksum")
        saved = torch.load(sub / "data.pt", weights_only=True, map_location="cpu")
        require(
            saved["run"] == run
            and saved["epoch"] == i
            and saved["parent"] == previous
            and len(saved["history"]) == i
            and saved["history"][-1]["epoch"] == i
            and saved["nextStep"] == i * recipe.steps
            and saved["examples"] == i * recipe.steps * recipe.batch,
            "Resume chain mismatch",
        )
        last = saved["history"][-1]
        require(
            saved["history"][:-1] == old_history
            and last["lr"] == recipe.lr(i - 1)
            and last["sample"] == sha(batches(n, seed, i - 1, recipe).tobytes())
            and math.isfinite(last["game_brier"]),
            "Changed history, sampler or schedule",
        )
        if last["game_brier"] < best:
            best = last["game_brier"]
            selected = saved["weights"]
        require(
            saved["best"].keys() == selected.keys()
            and all(torch.equal(saved["best"][k], t) for k, t in selected.items()),
            "Incorrect best weights",
        )
        state = saved["optimizer"]
        require(len(state["param_groups"]) == 1, "Unexpected optimizer groups")
        group = state["param_groups"][0]
        require(
            group["lr"] == last["lr"]
            and group["weight_decay"] == recipe.decay
            and all(
                group[k] == optimizer.param_groups[0][k]
                for k in ("eps", "betas", "amsgrad", "maximize")
            )
            and group["params"] == list(range(len(list(model.parameters()))))
            and set(state["state"]) == set(group["params"]),
            "Optimizer recipe changed",
        )
        old_history = saved["history"]
        previous = checksum
    model.load_state_dict(saved["weights"])
    model.to(device)
    optimizer.load_state_dict(saved["optimizer"])
    check_moments(optimizer, saved["nextStep"])
    return saved["history"], saved["best"], previous


@torch.no_grad()
def metrics(model, data):
    model.eval()
    x, y, _ = arrays(data, 192, 0.0)
    report, per_game = evaluate(model, x, y, data.ids)
    logits = torch.cat([2 * model(batch) for batch in x.split(2048)])
    p = logits.sigmoid().double().numpy()
    target = y.numpy()
    log_loss = F.binary_cross_entropy_with_logits(logits, y, reduction="none").double().numpy()
    acc = ((p > 0.5) == (target > 0.5)).astype(float)
    calibration = []
    mass = 1.0 / np.bincount(data.ids)[data.ids]
    mass /= mass.sum()
    ece = 0.0
    for bucket in range(10):
        use = np.minimum(9, (10 * p).astype(int)) == bucket
        amount = mass[use].sum()
        if amount == 0:
            calibration.append(None)
            continue
        forecast, actual = [np.average(v[use], weights=mass[use]) for v in (p, target)]
        ece += amount * abs(forecast - actual)
        calibration.append(
            dict(
                rows=int(use.sum()),
                weight=float(amount),
                forecast=float(forecast),
                actual=float(actual),
            )
        )
    vectors = dict(
        brier=per_game,
        loss=average_by_game(log_loss, data.ids),
        accuracy=average_by_game(acc, data.ids),
    )
    require(all(np.isfinite(v).all() for v in vectors.values()), "Nonfinite estimate")
    report.update(
        game_log_loss=float(vectors["loss"].mean()),
        game_accuracy=float(vectors["accuracy"].mean()),
        ece=float(ece),
        calibration=calibration,
    )
    return report, vectors


def weighted_run(run, ids, factors):
    """Keep the legacy run ID for an ordinary fit. Bind an optional weight vector."""
    if factors is None:
        return run
    factors = np.asarray(factors)
    require(
        factors.dtype == np.float32
        and factors.shape == ids.shape
        and len(ids) > 0
        and np.isfinite(factors).all()
        and factors.min() >= 0.2
        and factors.max() <= 5.0,
        "Invalid training emphasis",
    )
    counts = np.bincount(ids)
    require(
        counts.min() > 0 and np.allclose(np.bincount(ids, weights=factors), counts, rtol=1e-6, atol=1e-6),
        "Changed game weight",
    )
    return digest([run, "value-emphasis-v1", sha(factors.tobytes())])


def fit(folder, run, data, validation, seed, recipe, device, model, through=None, *, factors=None):
    run = weighted_run(run, data.ids, factors)
    folder.mkdir(exist_ok=True, parents=True, mode=0o700)
    model.to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=recipe.start, weight_decay=recipe.decay)
    history, selected, parent = recover(
        folder, run, recipe, model, opt, device, n=len(data.ids), seed=seed
    )
    target = recipe.epochs if through is None else through
    require(0 < target <= recipe.epochs and len(history) <= target, "Invalid restart point")
    x, y, w = (v.to(device) for v in arrays(data, 192, 0.0))
    if factors is not None:
        w = w * torch.from_numpy(factors).to(device)
    vx, vy, _ = arrays(validation, 192, 0.0)
    vx = vx.to(device)
    best = min((h["game_brier"] for h in history), default=math.inf)
    for epoch in range(len(history), target):
        model.train()
        for group in opt.param_groups:
            group["lr"] = recipe.lr(epoch)
        indices = batches(len(x), seed, epoch, recipe)
        for batch in torch.from_numpy(indices).to(device).unbind(0):
            prediction = 2 * model(x[batch])
            loss = (
                w[batch]
                * F.binary_cross_entropy_with_logits(prediction, y[batch], reduction="none")
            ).mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), recipe.clipping)
            opt.step()
        check_moments(opt, (epoch + 1) * recipe.steps)
        report, _ = evaluate(model, vx, vy, validation.ids)
        require(math.isfinite(report["game_brier"]), "Nonfinite validation loss")
        history.append(
            dict(epoch=epoch + 1, lr=recipe.lr(epoch), sample=sha(indices.tobytes()), **report)
        )
        weights = clone_cpu(model)
        if report["game_brier"] < best:
            best = report["game_brier"]
            selected = weights
        payload = dict(
            run=run,
            epoch=epoch + 1,
            parent=parent,
            weights=weights,
            optimizer=opt.state_dict(),
            history=history,
            best=selected,
            nextStep=(epoch + 1) * recipe.steps,
            examples=(epoch + 1) * recipe.steps * recipe.batch,
        )
        parent = persist(folder, payload)
    return history, selected, parent


def export(folder, run, weights, sample, base):
    file = folder / "value.safetensors"
    if not file.exists():
        header = dict(
            architecture="value-v2",
            revision=REVISION,
            format="gen9ou",
            source="local-guided-teacher",
            teacher=sample.digest,
            fit=run,
            parent=base,
        )
        with tempfile.NamedTemporaryFile(dir=folder) as tmp:
            save_file(weights, tmp.name, metadata=header)
            os.link(tmp.name, file)
    checked = load_file(file)
    require(
        checked.keys() == weights.keys()
        and all(torch.equal(v, checked[k]) for k, v in weights.items()),
        "Restored weights changed",
    )
    return file


def study(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True, warn_only=True)
    args.out.mkdir(exist_ok=True, parents=True, mode=0o700)
    recipe = Recipe()
    arms, selection, cohort = sources(args.inputs, args.previous)
    fingerprint = {
        name: sha(Path(__file__).with_name(name).read_bytes())
        for name in (
            "teacher.py",
            "quality_data.py",
            "quality_fit.py",
            "train_value.py",
            "train_teacher.py",
        )
    }
    plan = dict(
        schema="ou-quality-depth-1",
        device=args.device,
        torch=str(torch.__version__),
        numpy=np.__version__,
        cohort=cohort,
        code=fingerprint,
        schedule=asdict(recipe),
        seeds=SEEDS,
        arms=ARMS,
        base=sha(args.base.read_bytes()),
        native=sha(args.native.read_bytes()),
        credit=0,
    )
    stable(args.out / "recipe.json", plan)
    reports = []
    for seed in SEEDS:
        for name, data in arms.items():
            folder = args.out / str(seed) / name
            identity = digest([plan, name, seed])
            start = time.perf_counter()
            torch.manual_seed(seed)
            model = initial(args.base, 192)
            history, best, latest = fit(
                folder, identity, data, selection, seed, recipe, args.device, model
            )
            file = export(folder, identity, best, data, plan["base"])
            model = Value(192)
            model.load_state_dict(best)
            validation, _ = metrics(model, selection)
            training, _ = metrics(model, data)
            chosen = min(history, key=lambda h: h["game_brier"])
            require(
                abs(validation["game_brier"] - chosen["game_brier"]) < 1e-6,
                "Selected checkpoint mismatch",
            )
            report = dict(
                run=identity,
                arm=name,
                seed=seed,
                selected=chosen["epoch"],
                epochs=history,
                nextStep=recipe.epochs * recipe.steps,
                validation=validation,
                training=training,
                gap=validation["game_brier"] - training["game_brier"],
                lateChange=history[-1]["game_brier"] - chosen["game_brier"],
                maxDeterioration=max(x["game_brier"] for x in history[chosen["epoch"] - 1 :])
                - chosen["game_brier"],
                sha256=sha(file.read_bytes()),
                last=latest,
                native=check_native(args.native, file, selection, 192),
            )
            stable(folder / "fit.json", report)
            reports.append(dict(arm=name, seed=seed, report=digest(report), model=report["sha256"]))
            print(
                seed,
                name,
                report["selected"],
                validation["game_brier"],
                report["gap"],
                round(time.perf_counter() - start, 2),
                flush=True,
            )
    stable(args.out / "selections.json", dict(plan=digest(plan), reports=reports, credit=0))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for f in ("inputs", "previous", "base", "native", "out"):
        p.add_argument(f, type=Path)
    p.add_argument("--device", choices=["mps", "cpu"], default="cpu")
    study(p.parse_args())
