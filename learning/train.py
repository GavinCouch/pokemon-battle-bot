"""Offline PPO for Gen 9 OU and Random Battle. See README for seeds and evaluation."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
import copy
import gzip
import hashlib
import json
import math
from pathlib import Path
import time

import numpy as np
import torch
from torch.nn import functional as F
from safetensors import safe_open
from safetensors.torch import load_file, save_file

from local_rollouts import Rollouts, WIDTH, local_rollouts
import segments
import lanes
from network import Policy, GLOBAL, ROW, expand
from population import Population

ROOT = Path(__file__).resolve().parents[1]
REVISION = json.loads((ROOT / "package.json").read_text())["showdown"]["revision"]


def ou_pool(path, split):
    if not path:
        return None
    raw = Path(path).read_bytes()
    data = json.loads(gzip.decompress(raw))
    if (data["format"], data["revision"], data["split"]) != ("gen9ou", REVISION, split):
        raise ValueError("Incompatible OU team pool or split")
    if not data["teams"] or not all(isinstance(team, str) and team for team in data["teams"]):
        raise ValueError("Empty or malformed OU teams")
    print("OU", split, len(data["teams"]), data["seed"], hashlib.sha256(raw).hexdigest(), flush=True)
    return data["teams"]


def tensor(x, device):
    return torch.from_numpy(x).to(device, non_blocking=True)


def unpack(batch):
    obs, mask, rewards, done, needs, winner = batch
    obs = obs.reshape(-1, WIDTH)
    valid = mask.reshape(-1, 15)[:, :14].copy()
    # A waiting side's dummy action is ignored by the environment. Mask it
    # out of the actor loss and keep its value for temporal differences.
    valid[~needs, 0] = True
    return obs, valid, rewards, done, needs, winner


def act(logits, rng, sample=True):
    scores = logits.detach().cpu().numpy()
    if sample:
        u = rng.random(scores.shape, dtype=np.float32)
        return (scores - np.log(-np.log(u.clip(1e-7, 1 - 1e-7)))).argmax(axis=1)
    return scores.argmax(axis=1)


def terminal_scores(winners):
    """Rollout scores from seat zero. Report turn cuts separately."""
    if not np.isin(winners, [-1, 0, 1, 2]).all():
        raise ValueError("Unknown rollout result")
    return np.where(winners == 0, 1., np.where(winners == 1, 0., 0.5))


@torch.no_grad()
def evaluation(policy, device, bots, seed, threads, count, n, rival=None, teams=None):
    # Use the same number of *started* battles on all runs. Freeze each
    # result the first time its vector slot terminates to avoid length bias.
    total = np.zeros(3, dtype=np.int64)
    maxsteps = cuts = 0
    for start in range(0, count, n):
        k = min(n, count - start)
        env = Rollouts(k, threads, bots, seed + start, 180, teams)
        obs, mask, *_ = unpack(env.reset(seed + start))
        playing = np.ones(k, dtype=bool)
        for step in range(512):
            inp = slice(None, None, 2)
            logits, _, _ = policy(tensor(obs[inp].copy(), device), tensor(mask[inp].copy(), device))
            moves = np.zeros(k * 2, dtype=np.int64)
            moves[::2] = act(logits, None, False)
            if rival is not None:
                rival_logits, _, _ = rival(tensor(obs[1::2].copy(), device), tensor(mask[1::2].copy(), device))
                moves[1::2] = act(rival_logits, None, False)
            obs, mask, _, done, _, winner = unpack(env.step(moves))
            finished = playing & (done != 0)
            scores = terminal_scores(winner[finished])
            cuts += int(np.count_nonzero(finished & (done == 4)))
            total += np.bincount((2 * scores).astype(np.int64), minlength=3)
            playing &= done == 0
            if not playing.any():
                break
        if playing.any():
            raise RuntimeError("Unresolved evaluation move")
        maxsteps = max(maxsteps, step + 1)
    losses, even, wins = map(int, total)
    return {"wins": wins, "losses": losses, "ties": even - cuts, "cuts": int(cuts),
            "score": round((wins + 0.5 * even) / count, 5), "longest": maxsteps}


def advantages(values, rewards, ends, gamma, decay):
    # These operations are tiny. They run on CPU to avoid a chain of GPU
    # dispatches for the time dimension.
    values = values.cpu().numpy()
    adv = np.zeros_like(rewards)
    running = 0.
    for i in reversed(range(len(rewards))):
        factor = gamma * (1.0 - ends[i])
        delta = rewards[i] + factor * values[i + 1] - values[i]
        running = adv[i] = delta + decay * factor * running
    return adv.astype(np.float32), (adv + values[:-1]).clip(-1., 1.)


def save(model, dst, games, steps, seed, fmt="gen9randombattle"):
    path = dst.with_suffix(".tmp")
    save_file({k: v.contiguous().cpu() for k, v in model.state_dict().items()}, path,
              metadata={"games": str(games), "samples": str(steps), "seed": str(seed),
                        "revision": REVISION, "format": fmt,
                        "architecture": "shared-v2", "width": str(model.width), "prior": str(model.prior)})
    path.replace(dst)


def aux_labels(observations):
    """Use the other seat only as a training label, after both players act.

    Own Tera type and eight item/ability indicators live at offsets 18
    and 39 in the active Pokémon's own features, starting at column 136.
    Ignore absent, fainted or waiting actives. These rows never enter a
    policy forward pass. The side swap works for every vectorized game.
    """
    y = np.concatenate((observations[:, 154:173], observations[:, 175:183]), axis=1)
    valid = (observations[:, 32] > 0) & (observations[:, 13] == 0)
    y[~valid] = 0
    return y.reshape(-1, 2, 27)[:, ::-1].reshape(-1, 27).copy()


def aux_loss(output, labels):
    tera, flags = labels[:, :19], labels[:, 19:]
    weight = tera.sum(dim=1)
    types = -(tera * F.log_softmax(output[:, :19], -1)).sum(1)
    items = F.binary_cross_entropy_with_logits(output[:, 19:], flags, reduction="none").mean(1)
    return ((types + 2 * items) * weight).sum() / weight.sum().clamp_min(1)


def legal_divergence(logp, valid):
    """KL(uniform legal actions || policy), including forced rows as zeros."""
    # Unlike the entropy bonus this keeps a gradient on very unlikely actions.
    counts = valid.sum(1).float().clamp_min(1)
    nll = -(logp * valid).sum(1) / counts
    return (nll - counts.log()).mean()


def run(args):
    previous = torch.get_deterministic_debug_mode()
    try:
        if args.reproducible:
            torch.use_deterministic_algorithms(True)
        lanes.validate(args)
        with (ThreadPoolExecutor(max_workers=1) if args.rollout == 'pipeline' else nullcontext()) as worker:
            train(args, worker)
    finally:
        torch.set_deterministic_debug_mode(previous)


def train(args, worker=None):
    segments.validate(args)
    if WIDTH != GLOBAL + 14 * ROW:
        raise RuntimeError('Rebuild local-rollouts after changing the feature layout')
    if not 0 <= args.old_fraction <= 1:
        raise ValueError('old-fraction must lie between zero and one')
    if not 0 <= args.legal_kl <= 1:
        raise ValueError('legal-kl must lie between zero and one')
    teams = ou_pool(args.ou_pool, "train")
    dev = ou_pool(args.ou_dev, "dev")
    fmt = "gen9ou" if teams else "gen9randombattle"
    if (dev and not teams) or (args.evaluate and teams and not dev):
        raise ValueError("OU evaluation needs separate training and development pools")
    if teams and dev and not set(teams).isdisjoint(dev):
        raise ValueError("An exact training team occurs in the development pool")
    device = args.device
    torch.manual_seed(args.seed)
    torch.set_num_threads(args.torch_threads)
    policy = Policy(args.width, args.prior)
    if args.init:
        with safe_open(args.init, framework="pt") as f:
            meta = f.metadata()
        if (meta["revision"] != REVISION or meta["format"] not in {fmt, "gen9randombattle"} or
                meta["architecture"] != "shared-v2" or float(meta["prior"]) != args.prior):
            raise ValueError("Incompatible initialization")
        expand(policy, load_file(args.init))
    policy = policy.to(device)
    frozen = copy.deepcopy(policy).eval()
    if args.population and (not teams or args.diverse):
        raise ValueError('Population uses OU team styles and separate frozen opponents')
    rivals = (Population(args.population, frozen, round(2 * args.batch * args.old_fraction) // 2,
                          device, REVISION) if args.population else None)
    # Extra supervision shapes the shared representation. Keep the deployed
    # policy compact by discarding this training-only head at export.
    extra = torch.nn.Linear(policy.width, 27).to(device) if args.aux else None
    params = list(policy.parameters()) + (list(extra.parameters()) if extra is not None else [])
    optimizer = torch.optim.AdamW(params, lr=args.lr, eps=1e-5, weight_decay=1e-4)
    span = args.segment
    trained = np.ones(2 * args.batch, dtype=bool)
    trained[1:round(2 * args.batch * args.old_fraction):2] = False
    models = {"learner": policy, "frozen": frozen, "extra": extra}
    start = games = samples = cuts = unfinished = 0
    if span:
        manifest = segments.fingerprint(args, REVISION, local_rollouts.__file__)
        signature = manifest["sha256"]
        if args.resume:
            counters = segments.restore(args.resume, signature, models, optimizer, args, int(trained.sum()))
            start, games, samples, cuts, unfinished = (counters[k] for k in
                ("update", "games", "samples", "cuts", "unfinished"))
            manifest["continuation"] = {**counters, "file": hashlib.sha256(Path(args.resume).read_bytes()).hexdigest()}
    out = Path(args.out)
    out.mkdir(exist_ok=False, parents=True)
    (out / "config.json").write_text(json.dumps(vars(args), indent=2) + "\n")
    if span:
        (out / "schedule.json").write_text(json.dumps(manifest, indent=2) + "\n")
    if rivals:
        (out / "rivals.json").write_text(json.dumps(rivals.lineup, indent=2) + "\n")
        print("rivals", rivals.lineup, flush=True)
    print("device", device, "parameters", sum(p.numel() for p in policy.parameters()), flush=True)

    n = args.batch
    width = 2 * n
    horizon = args.horizon
    env = lanes.Lanes(args, teams, unpack, worker)
    ends = np.empty((horizon, n), dtype=np.uint8)
    winners = np.empty((horizon, n), dtype=np.int8)
    actions = np.empty((horizon, width), dtype=np.int64)
    labels = np.empty((horizon, width), dtype=np.int64)
    rewards = np.empty((horizon, width), dtype=np.float32)
    dones = np.empty_like(rewards)
    xs = np.empty((horizon, width, WIDTH), dtype=np.float32)
    masks = np.empty((horizon, width, 14), dtype=bool)
    # Keep a fixed subset of battles against a previous checkpoint.
    # These slots have attacker gradients only for player zero.
    frozen_games = frozen_wins = 0
    started = report_start = time.perf_counter()
    prev_samples = samples
    rollout_time = update_time = 0.
    metrics = []
    for update in range(start + 1, args.updates + 1):
        if update == start + 1 or (span and (update - 1) % span == 0):
            # The same deterministic reset in uninterrupted and resumed runs.
            seed = segments.segment_seed(args.seed, update - 1)
            rng = np.random.default_rng(seed)
            env.reset(seed)
            train_idx = np.flatnonzero(np.tile(trained, horizon))
        if args.decay:
            ratio = max(0., (update - 1) / args.updates)
            optimizer.param_groups[0]["lr"] = args.lr * (0.1 + 0.9 * math.cos(ratio * math.pi / 2))
        t = time.perf_counter()
        with torch.no_grad():
            old_logits, vs = [], []
            for j, seats, x, mask in env.collect(actions, rewards, ends, winners):
                xs[j, seats] = x
                masks[j, seats] = mask
                obs_t = tensor(xs[j, seats], device)
                mask_t = tensor(masks[j, seats], device)
                logits, value, _ = policy(obs_t, mask_t)
                if seats.start == 0 and round(width * args.old_fraction) >= 2:
                    stop = round(width * args.old_fraction)
                    rival = slice(1, stop, 2)
                    alt = (rivals.logits(obs_t[rival], mask_t[rival]) if rivals else
                           frozen(obs_t[rival], mask_t[rival])[0])
                    if args.diverse:
                        # Frozen rivals include greedy, exploratory and
                        # tactical play. Only the learner receives gradients.
                        group = alt.shape[0] // 4
                        alt[:group] *= 4.
                        alt[group:group*2] *= 0.46
                        style = slice(1 + 6 * group, 1 + 8 * group, 2)
                        scores = 6. * obs_t[style, GLOBAL::ROW]
                        alt[group*3:group*4] = scores.masked_fill(~mask_t[style], -1e4)
                    logits[rival] = alt
                old_logits.append(logits)
                vs.append(value)
                chosen = act(logits, rng)
                actions[j, seats] = chosen
                rows = np.arange(len(chosen))
                if not mask[rows, chosen].all():
                    raise RuntimeError("Sample outside the visible action mask")
                labels[j, seats] = x[rows, GLOBAL + ROW * chosen + 95].astype(np.int64)
                labels[j, seats][mask.sum(axis=1) < 2] = -1
            end = ends[-1]
            dones[:] = (ends != 0).repeat(2, axis=1)
            games += np.count_nonzero(ends)
            cuts += np.count_nonzero(ends == 4)
            frozen_games += np.count_nonzero((ends != 0) & ~trained[1::2])
            frozen_wins += np.count_nonzero((winners == 0) & ~trained[1::2])
            for x, mask in env.current:
                vs.append(policy(tensor(x, device), tensor(mask, device))[1])
            old_logits = torch.cat(old_logits, dim=0)
            old_values = torch.cat(vs).reshape(horizon + 1, width)
            adv, target = advantages(old_values, rewards, dones, args.gamma, args.gae)
            flat_actions = tensor(actions.reshape(-1), device)
            old_lp = old_logits.log_softmax(-1).gather(1, flat_actions[:, None]).squeeze(1)
            targets = tensor(target.reshape(-1), device)
            adv = tensor(adv.reshape(-1), device)
            adv = (adv - adv.mean()) / (adv.std() + 1.e-6)
            opposing = labels.reshape(-1, 2)[:, ::-1].reshape(-1).copy()
            opposing_t = tensor(opposing, device)
            if extra is not None:
                aux_t = tensor(aux_labels(xs.reshape(-1, WIDTH)), device)
        rollout_time += time.perf_counter() - t
        t = time.perf_counter()
        samples += len(train_idx)
        for _ in range(args.epochs):
            rng.shuffle(train_idx)
            for begin in range(0, len(train_idx), args.minibatch):
                # MPS can still be consuming this slice when the next epoch shuffles.
                indices = train_idx[begin:begin + args.minibatch].copy()
                idx = tensor(indices, device)
                inputs = tensor(xs.reshape(-1, WIDTH)[indices], device)
                valid = tensor(masks.reshape(-1, 14)[indices], device)
                logits, value, pred, ctx = policy(inputs, valid, with_context=True)
                logp = logits.log_softmax(-1)
                lp = logp.gather(1, flat_actions[idx][:, None]).squeeze(1)
                delta = lp - old_lp[idx]
                ratio = delta.exp()
                a = adv[idx]
                pg = -torch.minimum(a * ratio, a * ratio.clamp(1 - args.clip, 1 + args.clip))
                entropy = -(logp.exp() * logp).sum(1)
                use = (valid.sum(1) > 1).float()
                pg = (pg * use).sum() / use.sum().clamp_min(1)
                vf = F.mse_loss(value, targets[idx])
                opp = F.cross_entropy(pred, opposing_t[idx], ignore_index=-1, reduction="sum") / len(indices)
                loss = pg + 0.65 * vf + 0.06 * opp - args.entropy * entropy.mean()
                if args.legal_kl:
                    loss = loss + args.legal_kl * legal_divergence(logp, valid)
                aux = torch.zeros((), device=device)
                if extra is not None:
                    aux = aux_loss(extra(ctx), aux_t[idx])
                    loss = loss + args.aux * aux
                optimizer.zero_grad(set_to_none=True)
                loss.backward()
                grad = torch.nn.utils.clip_grad_norm_(params, 1.)
                optimizer.step()
                with torch.no_grad():
                    metrics.append(torch.stack((pg, vf, opp, entropy.mean(), (ratio - 1 - delta).mean(), grad, aux)))
        update_time += time.perf_counter() - t
        if update % args.freeze == 0:
            frozen.load_state_dict(policy.state_dict())
        boundary = span and update % span == 0
        goal = args.game_goal and games - cuts >= args.game_goal
        final = update == args.updates or update == args.stop_after or (boundary and goal)
        if span and (boundary or final):
            # Count incomplete, already started games separately. Never count
            # a fresh auto-reset slot that has yet to make a single choice.
            unfinished += int(np.count_nonzero(end == 0))
        if update == 1 or final or update % args.report == 0:
            avg = torch.stack(metrics).mean(0).cpu().numpy()
            if avg[4] > 0.2:
                raise RuntimeError(f"PPO update changed too much (KL {avg[4]})")
            if not np.isfinite(avg).all():
                raise RuntimeError("Nonfinite training loss")
            now = time.perf_counter()
            data = dict(update=update, games=int(games), cuts=int(cuts), samples=samples,
                        samples_per_second=round((samples - prev_samples) / (now - report_start)),
                        roll_s=round(rollout_time, 2), learn_s=round(update_time, 2),
                        minutes=round((now - started) / 60, 3),
                        frozen_win=round(frozen_wins / max(1, frozen_games), 4),
                        **dict(zip(["pg", "vf", "opp", "entropy", "kl", "grad", "aux"], [round(float(v), 6) for v in avg])))
            if span:
                data.update(completed=int(games - cuts), unfinished=unfinished, segment_seed=seed)
            metrics.clear()
            print(json.dumps(data), flush=True)
            with (out / "training.jsonl").open("a") as f:
                f.write(json.dumps(data) + "\n")
            frozen_games = frozen_wins = 0
            prev_samples = samples
            rollout_time = update_time = 0.
            report_start = now
        if final or update % args.save == 0:
            save(policy, out / "latest.safetensors", games, samples, args.seed, fmt)
            if final or update % (args.save * 5) == 0:
                save(policy, out / f"step-{update}.safetensors", games, samples, args.seed, fmt)
        if span and (boundary or final):
            counters = dict(update=update, games=int(games), samples=int(samples),
                            cuts=int(cuts), unfinished=unfinished)
            segments.save_state(out / "resume.safetensors", signature, counters, models, optimizer)
        if args.evaluate and (final or update % args.evaluate == 0):
            t = time.perf_counter()
            result = evaluation(policy, device, "simple", 80_311_000, args.threads, 2048, 1024, teams=dev)
            result["update"] = update
            print("dev", result, flush=True)
            with (out / "development.jsonl").open("a") as f:
                f.write(json.dumps(result) + "\n")
            report_start += time.perf_counter() - t
        if final:
            break


def parser():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--init")
    p.add_argument("--reproducible", action="store_true", help="Require deterministic tensor operations")
    p.add_argument("--resume", help="Resume a previous segment in a new output directory")
    p.add_argument("--segment", type=int, default=0, help="Period between resumable rollout resets")
    p.add_argument("--game-goal", type=int, default=0, help="Check completed games at each boundary")
    p.add_argument("--stop-after", type=int, default=0, help="Pause at this update number")
    p.add_argument("--rollout", choices=("single", "split", "pipeline"), default="single")
    p.add_argument("--ou-pool")
    p.add_argument("--ou-dev")
    p.add_argument("--population", nargs="+", metavar="ARCHIVE")
    p.add_argument("--diverse", action="store_true")
    p.add_argument("--decay", action="store_true")
    p.add_argument("--device", default="mps" if torch.backends.mps.is_available() else
                   "cuda" if torch.cuda.is_available() else "cpu")
    for key, value in dict(batch=1024, horizon=32, minibatch=8192, threads=6, torch_threads=2,
                           epochs=2, width=96, updates=1000, seed=301, report=10, freeze=200,
                           save=50, evaluate=100).items():
        p.add_argument("--" + key.replace("_", "-"), type=int, default=value)
    for key, value in dict(lr=0.00055, clip=0.18, entropy=0.008, gamma=0.998, gae=0.93,
                           prior=3.5, old_fraction=0.125, aux=0.0, legal_kl=0.0).items():
        p.add_argument("--" + key.replace("_", "-"), type=float, default=value)
    return p


if __name__ == "__main__":
    run(parser().parse_args())
