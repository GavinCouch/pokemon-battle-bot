"""Can a causal recurrent forecast improve upon the calibrated expert?"""
import argparse
from pathlib import Path
import time

import numpy as np
import torch
from safetensors.torch import load_file, save_file

import battle_memory as memory
from expert_controls import SEEDS, examples, interval, average_by_game, require, write
from expert_model import forecast
from expert_replays import digest
from forecast_folds import grouped
from response_calibration import TASKS, Task, tasks, distributions, sigmoid, logit
from score_responses import read_model, crossfit, load


def collect(args, m, x):
    calibration = crossfit(args, m, x)
    require(calibration == load(args.calibration/"model.json"),"Calibration changed")
    bank = {}
    attributes = None
    for i,(use,hold) in enumerate(grouped(m,x,load(args.bases))):
        model = read_model(args.cross/f"fold-{i}",SEEDS[0],int(use.sum()))
        props = model.qualities.numpy()
        require(attributes is None or np.array_equal(props,attributes),"Vocabulary mismatch")
        attributes = props
        for name, task in tasks(x[hold], *forecast(model,x[hold])[:2]).items():
            if name not in bank:
                bank[name] = Task(np.full(len(m),np.nan),np.zeros(len(m),bool),
                                  np.full((len(m),task.context.shape[1]),np.nan))
            dest = bank[name]
            index = hold.numpy()
            require(np.isnan(dest.probability[index]).all(),"Observation used twice")
            dest.probability[index] = task.probability
            dest.context[index] = task.context
            dest.eligible[index] = task.eligible
    return memory.examples(m,x,bank,calibration,attributes)


def train(args, m, x):
    data = collect(args,m,x)
    models = {}
    for seed in SEEDS:
        for arm in memory.ARMS:
            path = args.out / f"{arm}-{seed}.safetensors"
            start = time.perf_counter()
            model,curve = memory.fit(data,arm,seed)
            if path.exists():
                old = load_file(path)
                require(set(old) == set(model.state_dict()) and
                        all(torch.equal(v,old[k]) for k,v in model.state_dict().items()),
                        "Different trained weights")
            else:
                save_file(model.state_dict(),path,metadata=dict(arm=arm,seed=str(seed),usage="research-only"))
            models[path.name] = dict(weights=digest(path),training=curve)
            print(arm,seed,"seconds",round(time.perf_counter()-start,2),
                  "first",round(curve[0],7),"last",round(curve[-1],7),flush=True)
    write(args.out/"fit.json",dict(models=models,plan=digest(args.out/"plan.json"),credit=0))


def metrics(m,x,logits,data,p):
    classes,moves,dest = distributions(x,logits,{key:p[:,i] for i,key in enumerate(TASKS)})
    y, mv, target = m[:,6:9].T
    r = torch.arange(len(m))
    prob = classes[r,y]*torch.where(y==2,dest[r,(target-1).clamp_min(0)],moves[r,mv])
    norm = classes[:,:2].square().sum(1)*moves.square().sum(1) + classes[:,2].square()*dest.square().sum(1)
    require((prob>0).all().item(),"Observed order impossible")
    losses = (-prob.log().numpy(), (1+norm-2*prob).numpy())
    result = {}
    def add(label,subset,nll,brier):
        idx = np.unique(data.game[subset],return_inverse=True)[1]
        require(len(idx)>0,"Empty panel")
        result[label+"Nll"] = average_by_game(nll[subset],idx)
        result[label+"Brier"] = average_by_game(brier[subset],idx)
    add("all",data.turn>0,*losses)
    add("early",data.turn<=5,*losses)
    add("late",data.turn>=25,*losses)
    add("high",m[:,2].numpy()>=1,*losses)
    add("finished",m[:,3].numpy()==1,*losses)
    for i,key in enumerate(TASKS):
        obs = data.mask[:,i].numpy().astype(bool)
        pred = p[:,i].clip(1e-14,1-1e-14)
        label = data.label[:,i].numpy().astype(float)
        add(key,obs,-np.log(np.where(label,pred,1-pred)),(pred-label)**2)
    return result


@torch.no_grad()
def score(args,seed,m,x,models):
    forecast_model = read_model(args.controls/f"pool-{seed}",seed,78769)
    logits = forecast(forecast_model,x)
    bank = tasks(x,*logits[:2])
    data = memory.examples(m,x,bank,load(args.calibration/"model.json"),forecast_model.qualities.numpy())
    layout = memory.timeline(data.seat,data.turn)
    results = {"calibrated":metrics(m,x,logits,data,data.baseline)}
    diagnostics = {}
    for arm in memory.ARMS:
        name = f"{arm}-{seed}.safetensors"
        path = args.out/name
        require(models[name]["weights"]==digest(path),"Changed memory weights")
        model = memory.Reader(data.current.shape[1],data.completed.shape[1])
        model.load_state_dict(load_file(path))
        model.eval()
        def delta(a,swap=False):
            return model(data.current,data.completed,layout,a,swap)
        adjustments = {arm:delta(arm)}
        chronological = model.chronological(data.current,data.completed,data.seat,data.turn,arm)
        error = float(torch.max(torch.abs(adjustments[arm]-chronological)))
        require(error<2e-5,"Chronological score mismatch")
        diagnostics[arm] = dict(maxChronologicalError=error, n=len(m))
        if arm=="recurrent":
            adjustments["swap"] = delta(arm,True)
            adjustments["reset"] = delta("context")
        for key,d in adjustments.items():
            p = data.baseline.copy()
            p[data.eligible] = sigmoid(logit(p[data.eligible].clip(1e-12,1-1e-12)) + d.numpy()[data.eligible])
            results[key] = metrics(m,x,logits,data,p)
    return results, diagnostics


def compare(study,previous):
    def stack(name,key):
        return np.stack([s[name][key] for s,_ in study])
    for key in ("allNll","allBrier"):
        base = previous["scores"]["online-raw"][key]["trial"]
        require(abs(stack("calibrated",key).mean()-base)<1e-11,"Different validation forecast")
    contrasts = {}
    for a,b in (("recurrent","calibrated"),("recurrent","context"),("recurrent","previous"),
                ("recurrent","swap"),("recurrent","reset"),("previous","context"),("context","calibrated")):
        report = {}
        for metric in study[0][0]["calibrated"]:
            treatment = stack(a,metric)
            control = stack(b,metric)
            report[metric] = dict(games=treatment.shape[1],treatment=float(treatment.mean()),
                                  control=float(control.mean()),seeds=(treatment-control).mean(1).tolist(),
                                  **interval(treatment.mean(0),control.mean(0)))
        contrasts[a+"-"+b] = report
    def improved(reference):
        return all(contrasts["recurrent-"+reference]["all"+k]["paired95"][1]<0
                   for k in ("Nll","Brier"))
    no_regression = all(contrasts["recurrent-calibrated"][t+k]["paired95"][0]<=0
                        for t in TASKS for k in ("Nll","Brier"))
    primary = improved("calibrated") and improved("context") and no_regression
    return dict(contrasts=contrasts,diagnostics=[d for _,d in study],
                regressions=not no_regression,primary=bool(primary),long=bool(primary and improved("previous")))


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    m,x,v,vx = examples(args.rows,args.vocab)
    require(set(m[:,0].tolist()).isdisjoint(v[:,0].tolist()),"Game overlap")
    args.out.mkdir(mode=0o700,exist_ok=True)
    previous = load(args.calibration/"result.json")
    require(digest(args.calibration/"plan.json")==previous["plan"] and
            digest(args.calibration/"model.json")==previous["model"],"Previous study mismatch")
    src = Path(__file__)
    recipe = dict(credit=0, code=[digest(src),digest(src.with_name("battle_memory.py"))],
                  rows=digest(args.rows),cross=digest(args.cross/"ready.json"),
                  prior=digest(args.calibration/"result.json"),seeds=list(SEEDS),
                  bases=[digest(args.controls/f"pool-{s}"/"expert.safetensors") for s in SEEDS])
    require(recipe["bases"]==load(args.calibration/"plan.json")["controls"],"Changed controls")
    write(args.out/"plan.json",recipe)
    if args.operation=="fit":
        train(args,m,x)
        return
    frozen = load(args.out/"fit.json")
    require(frozen["plan"]==digest(args.out/"plan.json") and len(frozen["models"])==9,"Unsealed fit")
    study = [score(args,s,v,vx,frozen["models"]) for s in SEEDS]
    report = compare(study,previous)
    write(args.out/"report.json",dict(credit=0,fit=digest(args.out/"fit.json"),**report))
    for method in ("calibrated","context","previous"):
        print(method, *(report["contrasts"]["recurrent-"+method]["all"+k]
                        for k in ("Nll","Brier")),flush=True)
    print(report["primary"],report["long"],report["regressions"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation",choices=["fit","evaluate"])
    for arg in ("rows","vocab","bases","cross","controls","calibration","out"):
        parser.add_argument(arg,type=Path)
    main(parser.parse_args())
