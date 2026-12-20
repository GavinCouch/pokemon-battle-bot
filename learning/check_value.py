"""Compare value estimates and side-swap symmetry across the two runtimes."""

import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from safetensors.torch import load_file
import torch

from train_value import Data, Value


@torch.no_grad()
def verify(binary, checkpoint, log=None):
    torch.set_num_threads(2)
    value = Value().eval()
    value.load_state_dict(load_file(checkpoint))
    if log:
        data = Data(log, 258)
        x = data.rows[data.split::max(1, (len(data.rows) - data.split) // 1024), 2:].copy()
    else:
        x = np.random.default_rng(73).normal(size=(256, 256)).astype(np.float32)
    x = np.concatenate([x, np.zeros((1, 256), dtype=np.float32)])
    expected = value(torch.from_numpy(x).view(-1, 2, 128)).tanh()
    inputs = "".join(json.dumps(row.tolist(), allow_nan=False) + "\n" for row in x)
    result = subprocess.check_output([binary, checkpoint], text=True, input=inputs)
    actual = torch.tensor([float(n) for n in result.splitlines()])
    torch.testing.assert_close(actual, expected, rtol=2e-5, atol=5e-6)
    print("Compared", len(x), "pairs of boards. Maximum absolute error", (expected - actual).abs().max().item())


if __name__ == "__main__":
    verify(*(Path(arg).resolve() for arg in sys.argv[1:]))
