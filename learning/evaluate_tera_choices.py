"""Cross-fitted Tera dependence study with the previous forecast held fixed."""
import argparse
from pathlib import Path

import numpy as np
import torch

from expert_controls import SEEDS, examples, interval, require, write, average_by_game
from expert_model import GLOBAL, PIN, forecast
from expert_replays import digest
from forecast_folds import grouped
from score_responses import crossfit, load, player, read_model
from response_calibration import TASKS, tasks, estimates, observed, distributions
from tera_choices import Attributes, BLAST, SIZE, project, solve


def masks():
    return {"full": np.ones(SIZE, dtype=bool),
            "withoutBlast": np.arange(SIZE) != BLAST,
            "onlyBlast": np.arange(SIZE) == BLAST}


def learn(args, m, x, blast):
    # Rebuild the previous calibrator and verify all training folds first.
    fit = crossfit(args, m, x)
    require(fit == load(args.calibration / "model.json"), "Different calibration")
    need = (m[:, 6] != 2) & (x[:, -GLOBAL+10] < .5)
    design = np.full((len(m), SIZE), np.nan)
    probability = np.full(len(m), np.nan)
    for i, (use, held) in enumerate(grouped(m, x, load(args.bases))):
        model = read_model(args.cross / f"fold-{i}", SEEDS[0], int(use.sum()))
        rules = Attributes(model, blast)
        which = torch.where(held & need)[0]
        require(np.isnan(design[which]).all(), "Fold repeated")
        for group in which.split(1024):
            k, mv = forecast(model, x[group])[:2]
            p = mv.double().softmax(1).numpy()
            probability[group.numpy()] = k[:, :2].double().softmax(1)[:, 1].numpy()
            design[group.numpy()] = rules.training(x[group].numpy(), p, m[group, 7].numpy())
    use = need.numpy()
    require(np.isnan(design[~use]).all() and np.isfinite(design[use]).all(), "Lost a training turn")
    target = (m[need, 6] == 1).numpy().astype(float)
    game = m[need, 0].numpy()
    coefs = {}
    for method, keep in masks().items():
        beta = np.zeros(SIZE)
        beta[keep] = solve(design[use][:, keep], probability[use], target, game)
        coefs[method] = beta.tolist()
    return dict(n=int(use.sum()), tera=int(target.sum()), games=len(np.unique(game)), coefficients=coefs)


def probabilities(model, m, x, calibration):
    # The original forecast precedes every within-battle posterior update.
    logits = forecast(model, x)
    bank = tasks(x, *logits[:2])
    changes = {}
    for key in TASKS:
        y, obs = observed(key, m, x)
        changes[key] = estimates(calibration[key], bank[key], y, obs, player(m), m[:,4].numpy())["online"]
    return [p.numpy() for p in distributions(x, logits, changes)]


def scores(m, kind, move, reserve, conditional):
    """Uncompressed simultaneous order likelihood and multiclass Brier loss."""
    idx = np.arange(len(m))
    k, mv, dest = m[:, 6:9].numpy().T
    regular = move * (1 - conditional) * kind[:, :2].sum(1, keepdims=True)
    tera = move * conditional * kind[:, :2].sum(1, keepdims=True)
    swaps = reserve * kind[:, 2:3]
    require(np.isfinite(regular).all() and np.isfinite(tera).all() and np.isfinite(swaps).all(),
            "Invalid joint distribution")
    np.testing.assert_allclose(regular+tera, move*kind[:, :2].sum(1, keepdims=True), atol=3e-12, rtol=0.)
    np.testing.assert_allclose(np.column_stack([t.sum(1) for t in [regular, tera, swaps]]), kind,
                               atol=3e-12, rtol=0.)
    prob = np.where(k == 2, swaps[idx, (dest-1).clip(0)], np.where(k == 1, tera[idx,mv], regular[idx,mv]))
    norm = sum(np.einsum("ij,ij->i", t, t) for t in [regular, tera, swaps])
    require(((prob > 0) & (prob <= 1+1e-10)).all(), "Missing support")
    return -np.log(prob), 1 + norm - 2*prob


def evaluate(args, m, x, training, blast, seed):
    model = read_model(args.controls / f"pool-{seed}", seed, 78769)
    kind, move, reserve = probabilities(model,m,x,load(args.calibration / "model.json"))
    attributes = Attributes(model, blast)
    rates = kind[:, 1] / kind[:, :2].sum(1)
    outcomes = {"independent":scores(m,kind,move,reserve,rates[:,None])}
    diagnostics = {}
    candidates = {key:np.asarray(val) for key,val in training["coefficients"].items()}
    candidates.update(half=.5*candidates["full"], reverse=-candidates["full"])
    for method, beta in candidates.items():
        joint = []
        for start in range(0,len(m),512):
            sl = slice(start,start+512)
            delta = attributes.score(x[sl].numpy(),beta)
            joint.append(project(move[sl],rates[sl],delta))
        q = np.vstack(joint)
        outcomes[method] = scores(m, kind, move, reserve, q)
        diagnostics[method] = dict(
            maxMarginalError=float(np.abs((move*q).sum(1)-rates).max()),
            meanRedistributed=float((np.abs(q-rates[:,None])*move).sum(1).mean()),
        )
    return outcomes, diagnostics


def report(m, x, blast, details, previous):
    games = m[:,0].numpy()
    high = m[:,2].numpy() >= 1
    both = np.isin(games, np.setdiff1d(np.unique(games), games[~high]))
    # Do not infer two high ratings from a game missing a seat.
    both &= np.isin(games, np.intersect1d(games[m[:,5].numpy()==0], games[m[:,5].numpy()==1]))
    turns, kind, moves = m[:,[4,6,7]].numpy().T
    used = x[:, -GLOBAL+10].numpy() > .5
    masks = dict(all=turns > 0, early=turns<=5, late=turns>=25, both1900=both, actor1900=high,
                 before=~used, after=used, ordinary=kind==0, tera=kind==1, knockout=m[:,3].numpy()==1,
                 exceptBlast=moves!=blast, blastTurn=moves==blast)
    panels = {}
    for category, mask in masks.items():
        if not mask.any():
            panels[category] = None
            continue
        ids = np.unique(games[mask], return_inverse=True)[1]
        reports = {}
        for index,name in enumerate(("nll","brier")):
            grouped_scores = {
                method: np.stack([average_by_game(out[method][index][mask], ids) for out, _ in details])
                for method in details[0][0]
            }
            control = grouped_scores.pop("independent")
            if category == "all":
                ref = previous["scores"]["online-raw"]["all" + name.title()]["trial"]
                require(abs(control.mean()-ref)<1e-11, "Prior study does not reconstruct")
            reports[name] = {
                "control":float(control.mean()),
                "tests": {k:dict(loss=float(v.mean()), seeds=(v-control).mean(1).tolist(),
                                 **interval(v.mean(0),control.mean(0))) for k,v in grouped_scores.items()},
            }
        panels[category] = dict(games=int(ids.max()+1), rows=int(mask.sum()), **reports)
    def ci(k, metric):
        return panels[k][metric]["tests"]["full"]["paired95"]
    primary = all(ci("all", name)[1] < 0 for name in ("nll","brier"))
    safe = all(ci(k,name)[0] <= 0 for k in ("early","late","actor1900","both1900") for name in ("nll","brier"))
    return dict(panels=panels, primary=bool(primary), secondary=bool(safe), forecast=bool(primary and safe))


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    m,x,v,vx = examples(args.rows,args.vocab)
    require(not set(m[:,0].tolist()) & set(v[:,0].tolist()), "Fold overlap")
    tokens = load(args.tokens)
    require(tokens["revision"] == PIN and tokens["moves"].count("Tera Blast")==1, "Missing move vocabulary")
    blast = 1 + tokens["moves"].index("Tera Blast")
    calibration = args.calibration
    previous = load(calibration / "result.json")
    require(digest(calibration / "plan.json")==previous["plan"] and
            digest(calibration / "model.json")==previous["model"], "Wrong calibration")
    args.out.mkdir(mode=0o700, exist_ok=True)
    script = Path(__file__)
    plan = dict(rows=digest(args.rows), vocabulary=digest(args.tokens), cross=digest(args.cross/"ready.json"),
                prior=digest(calibration/"result.json"), seeds=list(SEEDS), credit=0,
                controls=[digest(args.controls / f"pool-{s}" / "expert.safetensors") for s in SEEDS],
                code=[digest(script),digest(script.with_name("tera_choices.py"))])
    require(load(calibration/"plan.json")["controls"] == plan["controls"], "Different base forecasts")
    write(args.out/"plan.json",plan)
    if args.operation == "fit":
        fit = learn(args,m,x,blast)
        write(args.out/"fit.json",dict(fit, plan=digest(args.out/"plan.json")))
        print(fit["n"], fit["tera"], fit["games"], flush=True)
        return
    training = load(args.out/"fit.json")
    require(training["plan"] == digest(args.out/"plan.json"), "Different study")
    results = [evaluate(args,v,vx,training,blast,s) for s in SEEDS]
    out = report(v, vx, blast, results, previous)
    write(args.out/"report.json",dict(out, fit=digest(args.out/"fit.json"),credit=0,
                                      diagnostics=[d for _,d in results]))
    for key in ("nll","brier"):
        print(key, out["panels"]["all"][key]["tests"]["full"], flush=True)
    print("Forecast gate",out["forecast"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation",choices=["fit","evaluate"])
    for name in ("rows","vocab","bases","tokens","cross","controls","calibration","out"):
        parser.add_argument(name,type=Path)
    main(parser.parse_args())
