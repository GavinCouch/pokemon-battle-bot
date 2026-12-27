"""Evaluate a frozen one-step switch adjustment on an isolated rating group."""
import argparse
from pathlib import Path

import numpy as np
from safetensors.torch import load_file
import torch

import battle_memory as memory
from expert_controls import SEEDS, average_by_game, interval, require, write
from expert_model import dataset, forecast
from expert_replays import digest
from response_calibration import TASKS, distributions, logit, sigmoid, tasks
from score_responses import load, read_model

MAIN = ("allNll","allBrier","switchNll","switchBrier")


def scores(meta,x,logits,data,p):
    kinds,moves,switches = distributions(x,logits,dict(zip(TASKS,p.T,strict=True)))
    y, move, dest = meta[:,6:9].T
    r = torch.arange(len(meta))
    prob = kinds[r,y]*torch.where(y==2,switches[r,(dest-1).clamp_min(0)],moves[r,move])
    square = (kinds[:,:2].square().sum(1)*moves.square().sum(1)
              + kinds[:,2].square()*switches.square().sum(1))
    require(bool((prob > 0).all()), "Unsupported order")
    a = -prob.log().numpy()
    b = (1+square-2*prob).numpy()
    result = {}
    def panel(name,use,log_loss,brier):
        if not use.any():
            return
        index = np.unique(data.game[use],return_inverse=True)[1]
        result[name+"Nll"] = average_by_game(log_loss[use],index)
        result[name+"Brier"] = average_by_game(brier[use],index)
    panel("all",data.turn>0,a,b)
    panel("early",data.turn<=5,a,b)
    panel("late",data.turn>=25,a,b)
    panel("finished",meta[:,3].numpy()==1,a,b)
    target = data.label[:,0].numpy().astype(float)
    pred = p[:,0].clip(1e-14,1-1e-14)
    panel("switch",data.mask[:,0].numpy().astype(bool),-np.log(np.where(target,pred,1-pred)),(pred-target)**2)
    return result


@torch.no_grad()
def compare(args,m,x,seed):
    pool = read_model(args.controls/f"pool-{seed}",seed,78769)
    logits = forecast(pool,x)
    inputs = memory.examples(m,x,tasks(x,*logits[:2]),load(args.calibration/"model.json"),pool.qualities.numpy())
    pack = memory.timeline(inputs.seat,inputs.turn)
    now,earlier = inputs.current,inputs.completed
    shifts = {}
    errors = {}
    for arm in ["context","previous"]:
        path = args.history/f"{arm}-{seed}.safetensors"
        ref = load(args.history/"fit.json")["models"][path.name]
        require(digest(path)==ref["weights"],"Model mismatch")
        model = memory.Reader(now.shape[1],earlier.shape[1])
        model.load_state_dict(load_file(path))
        model.eval()
        d = model(now,earlier,pack,arm)
        error = float((d-model.chronological(now,earlier,inputs.seat,inputs.turn,arm)).abs().max())
        require(error < 2e-5,"Timing of observations changed")
        errors[arm] = error
        shifts[arm] = d
        if arm=="previous":
            shifts["allHeads"] = d
            shifts["swapped"] = model(now,earlier,pack,arm,swap=True)
    z = inputs.baseline
    results = {"base":scores(m,x,logits,inputs,z)}
    for name,delta in shifts.items():
        use = inputs.eligible.copy()
        if name!="allHeads":
            use[:,1:] = False
        q = z.copy()
        q[use] = sigmoid(logit(z[use].clip(1e-12,1-1e-12))+delta.numpy()[use])
        if name!="allHeads":
            np.testing.assert_array_equal(q[:,1:],z[:,1:])
        results[name] = scores(m,x,logits,inputs,q)
    ok = inputs.mask[:,0].numpy().astype(bool)
    return results,dict(choices=len(m),eligible=int(ok.sum()),actual=int(inputs.label[ok,0].sum()),errors=errors)


def summarize(study):
    contrasts = {}
    for name in ["base","context","allHeads","swapped"]:
        values = {}
        for key in study[0][0][name]:
            a,b = (np.stack([s[method][key] for s,_ in study]) for method in ["previous",name])
            values[key] = dict(games=a.shape[1],trial=float(a.mean()),control=float(b.mean()),
                               seeds=(a-b).mean(1).tolist(),**interval(a.mean(0),b.mean(0)))
        contrasts[name] = values
    passes = all(contrasts[ref][k]["games"]>=20 and contrasts[ref][k]["paired95"][1]<0
                 for k in MAIN for ref in ["base","context"])
    return dict(credit=0,contrasts=contrasts,diagnostics=[s for _,s in study],passed=bool(passes))


def verify(args,m,x):
    info = load(args.history/"plan.json")
    require(info["seeds"] == list(SEEDS) and info["bases"] == [
            digest(args.controls/f"pool-{seed}"/"expert.safetensors") for seed in SEEDS],
            "Changed base forecasts")
    require(info["prior"]==digest(args.calibration/"result.json") and
            load(args.calibration/"result.json")["model"]==digest(args.calibration/"model.json") and
            digest(args.history/"plan.json")==load(args.history/"fit.json")["plan"],"Invalid calibration")
    return summarize([compare(args,m,x,s) for s in SEEDS])


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    if args.operation=="validate":
        require(digest(args.inputs)==load(args.history/"plan.json")["rows"],"Development rows changed")
        m,x = dataset(args.inputs,1)
        require(len(m)==8448,"Different validation set")
        report = verify(args,m,x)
    else:
        info = load(args.inputs/"inputs.json")
        data = args.inputs/"observations.bin"
        require(info["version"]=="switch-transfer-v1" and info["scope"]=="evaluation-only"
                and info["league"]==0 and info["rows"]==digest(data) and info["counts"]["ou"]==466408,
                "Unexpected replay source")
        m,x = dataset(data,2)
        require(len(m)==info["stats"]["rows"] and torch.unique(m[:,0]).numel()==info["games"] and
                data.stat().st_size==4*len(m)*(m.shape[1]+x.shape[1]),"Mixed or incomplete subset")
        report = verify(args,m,x)
    write(args.output,report)
    print("Evaluation pass",report["passed"],"rows",len(m))
    for ref in ["base","context"]:
        for k in MAIN:
            row = report["contrasts"][ref][k]
            print(ref,k,row["games"],row["change"],row["paired95"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation",choices=["validate","score"])
    for arg in ["inputs","controls","calibration","history","output"]:
        parser.add_argument(arg,type=Path)
    main(parser.parse_args())
