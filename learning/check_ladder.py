"""Check independent Rust logits against the selected PyTorch actor."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
import torch
from torch import nn

from train_ladder import DTYPE, WIDTH, HIDDEN, OUTPUT
from ladder_logs import file_sha


def check(executable, src, fitted):
    torch.set_num_threads(1)
    info = json.loads((fitted / "report.json").read_text())
    assert file_sha(fitted / "public.json") == info["sha256"]
    net = nn.Sequential(nn.Linear(WIDTH,HIDDEN),nn.ReLU(),nn.Dropout(.12),nn.Linear(HIDDEN,OUTPUT))
    saved = torch.load(fitted / "latest.pt", map_location="cpu", weights_only=True)
    assert (saved["key"],saved["best"]) == (info["key"],info["selected"])
    net.load_state_dict(saved["chosen"])
    net.eval()
    data = np.memmap(src / "decisions.bin",dtype=DTYPE,mode="r")
    idx = np.random.default_rng(16244223).choice(np.flatnonzero(data["fold"] == 2), size=1024, replace=False)
    x = data[idx]["x"].copy()
    with torch.no_grad():
        expected = net(torch.from_numpy(x)).numpy()
    result = subprocess.run([executable, fitted / "public.json"],
        input="".join(json.dumps(v)+"\n" for v in x.tolist()),text=True,check=True,capture_output=True)
    actual = np.asarray([json.loads(v) for v in result.stdout.splitlines()])
    assert actual.shape==expected.shape
    error = float(np.abs(actual-expected).max())
    assert error < 0.0001
    flips = [int((np.argmax(expected[:,s],1)!=np.argmax(actual[:,s],1)).sum())
             for s in [slice(3),slice(3,None)]]
    return dict(observations=len(x),logits=int(x.size // WIDTH * OUTPUT),
                maxError=error,groupDisagreements=flips[0],familyDisagreements=flips[1],
                model=info["sha256"],binary=file_sha(executable))


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("binary",type=Path)
    p.add_argument("data",type=Path)
    p.add_argument("model",type=Path)
    args=p.parse_args()
    print(json.dumps(check(args.binary,args.data,args.model),indent=2))
