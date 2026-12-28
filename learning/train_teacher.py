"""Small symmetric value heads for verified, high-budget local OU games.

Keep this experiment separate from the player's policy, imitation models,
replay forecasts and the transferred league. Select by validation game Brier
and score the locked selection once against freshly generated opponents.
"""
import argparse
import json
from pathlib import Path
import subprocess
import time

import numpy as np
from safetensors import safe_open
from safetensors.torch import load_file, save_file
import torch
from torch.nn import functional as F

from teacher import read, require, separate, sha
from train_value import REVISION, Value


def initial(path, width):
    with safe_open(path, framework='pt') as source:
        m = source.metadata()
    require(m['format']=='gen9randombattle' and m['revision']==REVISION
            and m['architecture']=='value-v1', 'Unexpected starting weights')
    model = Value(width)
    weights = load_file(path)
    if width==192:
        weights['shared.weight'] = F.pad(weights['shared.weight'],(0,64))
    model.load_state_dict(weights)
    return model


def arrays(data, width, mix):
    # A very long, defensive game should not drown out shorter wins.
    counts = np.bincount(data.ids)[data.ids]
    weights = np.clip(np.sqrt(48/counts),0.5,2.)
    targets = (1-mix)*data.outcome + mix*data.backed_up
    return (torch.from_numpy(data.board[:,:,:width].copy()),
            torch.tensor(0.5*(targets+1),dtype=torch.float32),
            torch.tensor(weights/weights.mean(),dtype=torch.float32))


def average_by_game(scores, ids):
    return np.bincount(ids, weights=scores)/np.bincount(ids)


@torch.no_grad()
def evaluate(model, x, y, ids):
    model.eval()
    logits = torch.cat([2*model(b) for b in x.split(2048)]).cpu()
    y = y.cpu()
    p = logits.sigmoid()
    residual = (p-y).square().numpy()
    game = average_by_game(residual, ids)
    metrics = dict(log_loss=float(F.binary_cross_entropy_with_logits(logits,y)),
                   accuracy=float(((p>0.5)==(y>0.5)).float().mean()),
                   brier=float(residual.mean()), game_brier=float(game.mean()),
                   games=len(game), states=len(y))
    require(all(np.isfinite(v) for v in metrics.values()), 'Nonfinite evaluation')
    return metrics, game


def interval(a,b):
    delta = a-b
    rng = np.random.default_rng(2722027)
    draws = np.concatenate([delta[rng.integers(0,len(delta),(100,len(delta)))].mean(1) for _ in range(100)])
    return dict(change=float(delta.mean()), paired95=np.quantile(draws,[0.025,0.975]).tolist())


@torch.no_grad()
def check_native(executable, checkpoint, data, width):
    model = Value(width)
    model.load_state_dict(load_file(checkpoint))
    n = min(2048,len(data.ids))
    x = data.board[np.linspace(0,len(data.ids)-1,n,dtype=int),:,:width].copy()
    stream = ''.join(json.dumps(a.flatten().tolist(), separators=(',',':'))+'\n' for a in x)
    raw = subprocess.run([executable,checkpoint,'--ou'],text=True,input=stream,
                         stdout=subprocess.PIPE,check=True)
    got = np.array([float(v) for v in raw.stdout.splitlines()])
    want = model(torch.from_numpy(x)).tanh().numpy()
    np.testing.assert_allclose(got,want,atol=5e-6,rtol=0)
    return dict(rows=n,max_error=float(abs(got-want).max()))


def fit(args, training, validation, name, width, warm, mix):
    torch.manual_seed(args.seed)
    device = args.device
    model = initial(args.base,width) if warm else Value(width)
    model.to(device)
    x,y,w = (v.to(device) for v in arrays(training,width,mix))
    vx,vy,_ = arrays(validation,width,0)
    vx = vx.to(device)
    opt = torch.optim.AdamW(model.parameters(),lr=0.00065 if warm else 0.0015,weight_decay=0.003)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(opt,T_max=args.epochs,eta_min=0.00008)
    best = float('inf')
    records = []
    start = time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        for batch in torch.randperm(len(x)).to(device).split(1024):
            scores = 2*model(x[batch])
            loss = (w[batch]*F.binary_cross_entropy_with_logits(scores,y[batch],reduction='none')).mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
            opt.step()
        scheduler.step()
        metrics,_ = evaluate(model,vx,vy,validation.ids)
        records.append(dict(epoch=epoch+1,**metrics))
        if metrics['game_brier'] < best:
            best = metrics['game_brier']
            step = epoch+1
            saved = {k:v.detach().cpu().clone() for k,v in model.state_dict().items()}
    path = args.out/(name+'.safetensors')
    require(best < 1 and all(torch.isfinite(v).all() for v in saved.values()), 'Invalid value weights')
    save_file(saved,path,metadata=dict(architecture='value-v1' if width==128 else 'value-v2',
                                       revision=REVISION,format='gen9ou',
                                       source='local-guided-teacher',teacher=training.digest))
    native = check_native(args.native,path,validation,width)
    report = dict(id=name, mix=mix, width=width, warm=warm, best=step, selected=records[step-1],
                  validation=records, sha256=sha(path.read_bytes()),native=native,
                  seconds=time.monotonic()-start)
    print(name,'epoch',step,'game_brier',best,'last',metrics['game_brier'],flush=True)
    return report


def start(args,training,valid):
    args.out.mkdir(parents=True,exist_ok=False)
    tx,ty,_ = arrays(valid,128,0)
    base,_ = evaluate(initial(args.base,128),tx,ty,valid.ids)
    print('frozen control',base,flush=True)
    variants = [('outcome',128,True,0.),('future',128,True,0.8),('coverage',192,True,0.8),
                ('scratch',128,False,0.8)]
    models = [fit(args,training,valid,*v) for v in variants]
    winner = min(models,key=lambda r:r['selected']['game_brier'])
    report = dict(base=sha(args.base.read_bytes()),control=base,training=training.digest,
                  validation=valid.digest,train_states=len(training.ids),train_games=int(training.ids.max())+1,
                  models=models,best=winner['id'],seed=args.seed,torch=str(torch.__version__),
                  device=args.device,epochs=args.epochs)
    with (args.out/'selection.json').open('x') as f:
        json.dump(report,f,indent=2)


def confirm(args,training,valid):
    selection = json.loads((args.out/'selection.json').read_text())
    tag = selection['best']
    item = next(m for m in selection['models'] if m['id']==tag)
    checkpoint = args.out/(tag+'.safetensors')
    require(sha(checkpoint.read_bytes())==item['sha256'] and selection['training']==training.digest
            and selection['validation']==valid.digest and selection['base']==sha(args.base.read_bytes()),
            'Training inputs or model changed')
    data = read(args.test)
    separate(training,valid,data)
    width = item['width']
    model = Value(width)
    model.load_state_dict(load_file(checkpoint))
    x,y,_ = arrays(data,width,0)
    prior,b = evaluate(initial(args.base,128),x[:,:,:128],y,data.ids)
    primary,a = evaluate(model,x,y,data.ids)
    strata = {}
    for phase,mask in [('opening',data.turns<=8),('endgame',data.turns>=30)]:
        if mask.any():
            ids = np.unique(data.ids[mask],return_inverse=True)[1]
            base,old = evaluate(initial(args.base,128),x[mask,:,:128],y[mask],ids)
            learned,new = evaluate(model,x[mask],y[mask],ids)
            strata[phase]=dict(control=base,model=learned,paired=interval(new,old))
    report = dict(checkpoint=tag,sha256=item['sha256'],test=data.digest,control=prior,model=primary,
                  paired=interval(a,b),strata=strata,native=check_native(args.native,checkpoint,data,width))
    with (args.out/'confirmation.json').open('x') as f:
        json.dump(report,f,indent=2)
    print(json.dumps(report),flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for key in ('training','validation','base','native','out'):
        p.add_argument(key,type=Path)
    p.add_argument('--test',type=Path)
    p.add_argument('--seed',type=int,default=271227)
    p.add_argument('--epochs',type=int,default=24)
    p.add_argument('--device',choices=['cpu','mps'],default='cpu')
    args=p.parse_args()
    require(1<=args.epochs<=100,'Invalid epoch count')
    torch.set_num_threads(3)
    a,b=read(args.training),read(args.validation)
    separate(a,b)
    (confirm if args.test else start)(args,a,b)
