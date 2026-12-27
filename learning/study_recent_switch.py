"""Development experiment on two-sided public switch forecasting."""
import argparse
from pathlib import Path
from time import perf_counter

import numpy as np
import torch
from safetensors.torch import load_file

import battle_memory as memory
import recent_switch as recent
from expert_controls import SEEDS, examples, interval, require, write
from expert_model import forecast
from expert_replays import digest
from response_calibration import tasks, logit, sigmoid
from score_responses import read_model, load
from study_memory import collect, metrics


def one_step(data, args, seed):
    reader = memory.Reader(data.current.shape[1],data.completed.shape[1])
    path = args.history/f"previous-{seed}.safetensors"
    stored = load(args.history/"fit.json")
    require(stored["models"][path.name]["weights"]==digest(path),"Changed earlier model")
    reader.load_state_dict(load_file(path))
    reader.eval()
    dx = reader(data.current,data.completed,memory.timeline(data.seat,data.turn),"previous")
    y = data.baseline.copy()
    ok = data.eligible[:,0]
    y[ok,0] = sigmoid(logit(y[ok,0].clip(1e-12,1-1e-12))+dx.numpy()[ok,0])
    return y


@torch.no_grad()
def score(args,m,x,seed,frozen):
    model = read_model(args.controls/f"pool-{seed}",seed,78769)
    logits = forecast(model,x)
    data = memory.examples(m,x,tasks(x,*logits[:2]),load(args.calibration/"model.json"),model.qualities.numpy())
    now,history = recent.features(data,x)
    baseline = data.baseline
    preds = {"calibrated":baseline, "previous":one_step(data,args,seed)}
    for name in recent.ARMS:
        preds[name] = recent.corrected(baseline,data.eligible,recent.design(now,history,name),frozen[name])
    for name,h in [("exchanged",history[:,::-1]),("absent",np.zeros_like(history))]:
        preds[name] = recent.corrected(baseline,data.eligible,recent.design(now,h,"both"),frozen["both"])
    for reverse in [False,True]:
        order = recent.serial_rows(data.seat,data.turn,reverse)
        np.testing.assert_array_equal(order,recent.prior_rows(data.seat,data.turn))
        serial = recent.effects(x.numpy(),data.turn,data.seat,data.label.numpy(),
                                data.completed[:,-recent.DETAILS:].numpy(),order)
        np.testing.assert_array_equal(history,serial)
    result = {}
    for name,p in preds.items():
        np.testing.assert_array_equal(p[:,1:],baseline[:,1:])
        np.testing.assert_array_equal(p[~data.eligible[:,0]],baseline[~data.eligible[:,0]])
        result[name] = metrics(m,x,logits,data,p)
    # Offline batch overhead only. Exclude loading weights, base model, labels and scoring.
    elapsed = []
    for _ in range(11):
        start = perf_counter()
        n,h = recent.features(data,x)
        v = recent.corrected(baseline,data.eligible,recent.design(n,h,"both"),frozen["both"])
        elapsed.append(perf_counter()-start)
        np.testing.assert_array_equal(v,preds["both"])
    print("Batch seconds",seed,len(x),float(np.median(elapsed)),flush=True)
    audit = dict(rows=len(x),first=int((data.turn==1).sum()),switchable=int(data.eligible[:,0].sum()),
                 both=int((history[:,:,0]>0).all(1).sum()),neither=int((history[:,:,0]==0).all(1).sum()),
                 change=float(np.abs(preds["both"][:,0]-baseline[:,0]).mean()))
    return result, audit


def compare(study, prior):
    def data(method,key):
        return np.stack([results[method][key] for results,_ in study])
    for loss in ["allNll","allBrier"]:
        base = prior["scores"]["online-raw"][loss]["trial"]
        require(abs(data("calibrated",loss).mean()-base)<1e-11,"Inconsistent comparison")
    outcomes = {}
    for method in ["calibrated","context","orders","actor","rival","previous","exchanged","absent"]:
        results = {}
        for key in study[0][0][method]:
            right,left = data(method,key),data("both",key)
            results[key] = dict(games=left.shape[1],control=float(right.mean()),trial=float(left.mean()),
                                seeds=(left-right).mean(1).tolist(),**interval(left.mean(0),right.mean(0)))
        outcomes[method] = results
    primary = all(outcomes[k][metric+score]["paired95"][1]<0 for k in ["calibrated","context"]
                  for metric in ["all","switch"] for score in ["Nll","Brier"])
    safe = all(outcomes["calibrated"][metric+score]["paired95"][0]<=0
               for metric in ["early","late","high","finished"] for score in ["Nll","Brier"])
    return dict(results=outcomes,audits=[d for _,d in study],primary=bool(primary),safe=bool(safe),
                passed=bool(primary and safe))


def main(args):
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    source = Path(__file__)
    m,x,v,vx = examples(args.rows,args.vocab)
    require(set(m[:,0].tolist()).isdisjoint(v[:,0].tolist()),"Game overlap")
    require((len(m),len(v))==(78769,8448),"Changed development folds")
    parent = load(args.calibration/"result.json")
    require(parent["plan"]==digest(args.calibration/"plan.json") and
            parent["model"]==digest(args.calibration/"model.json"),"Changed prior")
    historical = load(args.history/"plan.json")
    hashes = dict(rows=digest(args.rows),cross=digest(args.cross/"ready.json"),
                  prior=digest(args.calibration/"result.json"),seeds=list(SEEDS),
                  bases=[digest(args.controls/f"pool-{s}"/"expert.safetensors") for s in SEEDS])
    require(all(historical[k]==v for k,v in hashes.items()),"Changed choice stream")
    require(digest(args.history/"plan.json")==load(args.history/"fit.json")["plan"],"Wrong previous study")
    recipe = dict(credit=0,code=[digest(source.with_name(f+".py")) for f in
                  ("recent_switch","study_recent_switch","battle_memory","study_memory","response_calibration")],
                  **hashes,history=digest(args.history/"fit.json"))
    args.out.mkdir(mode=0o700,exist_ok=True)
    write(args.out/"plan.json",recipe)
    if args.operation=="fit":
        data = collect(args,m,x)
        fits = recent.fit(data,x)
        write(args.out/"fit.json",dict(credit=0,plan=digest(args.out/"plan.json"),models=fits))
        print("Fitted",len(fits),"on",int(data.eligible[:,0].sum()),"eligible choices")
        return
    trained = load(args.out/"fit.json")
    require(trained["plan"]==digest(args.out/"plan.json") and set(trained["models"])==set(recent.ARMS),
            "Check model lock")
    report = compare([score(args,v,vx,s,trained["models"]) for s in SEEDS],parent)
    write(args.out/"report.json",dict(credit=0,fit=digest(args.out/"fit.json"),**report))
    for baseline in report["results"]:
        print(baseline,*(f"{report['results'][baseline][key]['change']:+.7f}"
                         for key in ["switchNll","switchBrier","allNll","allBrier"]))
    print("Full gate",report["primary"],"subgroup review",report["safe"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation",choices=["fit","evaluate"])
    for arg in ("rows","vocab","bases","cross","controls","calibration","history","out"):
        parser.add_argument(arg,type=Path)
    main(parser.parse_args())
