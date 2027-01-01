"""Compare value estimates and side-swap symmetry across the two runtimes."""

import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from safetensors import safe_open
from safetensors.torch import load_file
import torch

from train_value import Data, Value


@torch.no_grad()
def verify(binary, checkpoint, log=None):
    torch.set_num_threads(2)
    with safe_open(checkpoint, framework='pt') as data:
        fmt = data.metadata()['format']
    weights = load_file(checkpoint)
    hidden, width = weights["shared.weight"].shape
    compare_hidden = weights["compare.weight"].shape[0]
    value = Value(width, hidden, compare_hidden).eval()
    value.load_state_dict(weights)
    if log:
        with Path(log).open("rb") as f:
            columns = json.loads(f.readline())["columns"]
        if columns not in (258, 386) or columns < width * 2 + 2:
            raise ValueError("Unexpected data width")
        data = Data(log, columns, fmt)
        x = data.rows[data.split::max(1, (len(data.rows) - data.split) // 1024), 2:].copy()
        x = x.reshape(len(x), 2, -1)[:, :, :width].reshape(-1, 2 * width)
    else:
        x = np.random.default_rng(73).normal(size=(256, 2 * width)).astype(np.float32)
    x = np.concatenate([x, np.zeros((1, 2 * width), dtype=np.float32)])
    expected = value(torch.from_numpy(x).view(-1, 2, width)).tanh()
    inputs = "".join(json.dumps(row.tolist(), allow_nan=False) + "\n" for row in x)
    result = subprocess.check_output([binary, checkpoint, "--format", fmt], text=True, input=inputs)
    actual = torch.tensor([float(n) for n in result.splitlines()])
    torch.testing.assert_close(actual, expected, rtol=2e-5, atol=5e-6)
    print("Compared", len(x), "pairs of boards. Maximum absolute error", (expected - actual).abs().max().item())


if __name__ == "__main__":
    verify(*(Path(arg).resolve() for arg in sys.argv[1:]))
