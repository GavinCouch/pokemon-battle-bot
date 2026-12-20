"""Compare the shipped CPU runtime to PyTorch on real Showdown turns."""

import json
from pathlib import Path
import subprocess
import sys
from safetensors import safe_open
from safetensors.torch import load_file
import torch
from network import Policy


def verify(binary, checkpoint, dynamics=None):
    torch.set_num_threads(2)
    with safe_open(checkpoint, framework="pt") as data:
        metadata = data.metadata()
    model = Policy(int(metadata["width"]), float(metadata["prior"]))
    model.load_state_dict(load_file(checkpoint))
    requests = subprocess.check_output(["node", "scripts/observations.mjs", "12", metadata["format"]])
    options = ["--ou"] if metadata["format"] == "gen9ou" else []
    if dynamics:
        from dynamics import Dynamics
        net = Dynamics().eval()
        net.load_state_dict(load_file(dynamics))
        options.extend(["--dynamics", dynamics])
    lines = subprocess.check_output([binary, checkpoint, "--inspect", *options], input=requests)
    responses = [json.loads(line) for line in lines.splitlines()]
    assert len(responses) == len(requests.splitlines())
    for response, raw in zip(responses, requests.splitlines()):
        request = json.loads(raw)
        assert response["id"] == request["id"] and "error" not in response, response
        if request["op"] == "decide":
            assert response["action"] in request["legal"]
        else:
            assert response["ready"]
    decisions = [x for x in responses if "inputs" in x]
    get = lambda key: torch.tensor([row[key] for row in decisions])
    with torch.no_grad():
        logits, value, opponent, context = model(get("inputs"), get("mask"), with_context=True)
        if dynamics:
            for start in range(0, len(logits), 32):
                part = slice(start, start + 32)
                logits[part] += net.plan(context[part], value[part], get("inputs")[part], get("mask")[part])
        for field, predictions in (("logits", logits), ("probability", (1 + value) / 2), ("opponent", opponent)):
            diff = (get(field) - predictions).abs().max().item()
            torch.testing.assert_close(get(field), predictions, atol=3e-4, rtol=1e-4)
            print(field, "max absolute difference", diff)
        assert (logits.argmax(1) == get("logits").argmax(1)).all()
        print("Verified", len(decisions), "Showdown decisions")


if __name__ == "__main__":
    verify(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), *sys.argv[3:])
