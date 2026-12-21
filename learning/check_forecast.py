"""Compare Rust's per-hypothesis calibration against the learning equations.

Run from the repository root after building the simulator and hybrid worker.
"""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np

from forecast import scores


def verify(binary, path):
    params = np.array(json.loads(path.read_text())["weights"])
    messages = subprocess.check_output(["node", "scripts/observations.mjs", "12", "gen9ou"])
    settings = [binary, "--ou-transfer", "--ou-policy", "models/ou/policy.safetensors",
                "--value", "models/random/value.safetensors", "--stratified",
                "--reply-weight", "0.72", "--worlds", "8", "--nodes", "8", "--inspect"]

    def worker(*extra):
        result = subprocess.check_output(settings + list(extra), input=messages)
        return [json.loads(line) for line in result.splitlines()]

    ordinary = worker()
    corrected = worker("--ou-calibration", path)
    checked, decisions, hypotheses, max_error = 0, 0, 0, 0.
    keys = lambda actions: [(a["choice"], a["name"]) for a in actions]
    for line, first, second in zip(messages.splitlines(), ordinary, corrected, strict=True):
        request = json.loads(line)
        assert first["id"] == second["id"] == request["id"]
        if request["op"] == "start":
            assert first["ready"] and second["ready"]
            continue
        decisions += 1
        for output in (first, second):
            assert output["action"] in request["legal"] and not output.get("fallback")
        for before, after in zip(first.get("samples", []), second.get("samples", []), strict=True):
            own, rival = before["sides"]
            ours, theirs = after["sides"]
            for old, new in zip(before["sides"], after["sides"], strict=True):
                assert {k: v for k, v in old.items() if k != "actions"} == {
                    k: v for k, v in new.items() if k != "actions"}
                assert keys(old["actions"]) == keys(new["actions"])
            for a, b in zip(own["actions"], ours["actions"], strict=True):
                assert a["prior"] == b["prior"]
            acts = rival["actions"]
            output = np.array([a["prior"] for a in theirs["actions"]])
            p = np.array([a["prior"] for a in acts])
            if len(acts) < 2 or not request["request"].get("active") or any(
                    a["choice"] == "pass" for a in acts):
                np.testing.assert_array_equal(p, output)
                continue
            def group(action):
                text = action["choice"]
                return 2 if text.startswith("switch") else int(text.endswith(" terastallize"))
            def boost(side):
                a, _, s, _, speed = side["boosts"]
                return np.clip(max(a, s) + speed, -6, 6) / 6.
            context = np.array([[[1 - side["hp"][0] / side["hp"][1] for side in (own, rival)]
                                 + [boost(own), boost(rival)]]])
            groups = np.array([group(a) for a in acts])
            expected, _ = scores(params, p[None, None], groups[None, None], context)
            delta = np.max(abs(expected[0, 0] - output))
            if delta > 2e-6 or not np.isfinite(delta):
                raise ValueError(f"Prior mismatch in request {request['id']}, max error {delta}")
            max_error = max(max_error, delta)
            hypotheses += 1
            checked += len(acts)
    assert decisions and hypotheses and checked
    return dict(decisions=decisions, hypotheses=hypotheses, priors=checked, maxError=max_error)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("binary")
    ap.add_argument("model", type=Path)
    args = ap.parse_args()
    print(json.dumps(verify(args.binary, args.model)))
