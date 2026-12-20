"""Compare the shipped CPU runtime to PyTorch on real Showdown turns."""

import json
from pathlib import Path
import subprocess
import sys
from safetensors import safe_open
from safetensors.torch import load_file
import torch
from network import Policy


def verify(binary, checkpoint):
    torch.set_num_threads(2)
    with safe_open(checkpoint, framework="pt") as data:
        metadata = data.metadata()
    model = Policy(int(metadata["width"]), float(metadata["prior"]),
                   attention=metadata["architecture"] == "ou-transformer-v1")
    model.load_state_dict(load_file(checkpoint))
    requests = subprocess.check_output(["node", "scripts/observations.mjs", "12", metadata["format"]])
    lines = subprocess.check_output([binary, checkpoint, "--inspect"] + (["--ou"] if metadata["format"] == "gen9ou" else []), input=requests)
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
        logits, value, opponent, ctx = model(get("inputs"), get("mask"), with_context=True)
        if model.attributes is not None:
            hidden = model.attributes(ctx)
            torch.testing.assert_close(get("attributes"), hidden, atol=3e-4, rtol=1e-4)
            print("attributes max absolute difference", (get("attributes") - hidden).abs().max().item())
        for field, predictions in (("logits", logits), ("probability", (1 + value) / 2), ("opponent", opponent)):
            diff = (get(field) - predictions).abs().max().item()
            torch.testing.assert_close(get(field), predictions, atol=3e-4, rtol=1e-4)
            print(field, "max absolute difference", diff)
        assert (logits.argmax(1) == get("logits").argmax(1)).all()
        print("Verified", len(decisions), "Showdown decisions")


if __name__ == "__main__":
    verify(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
