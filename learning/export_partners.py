"""Add only the prespecified teammate effect to each frozen v4 network."""

import argparse
import json
from pathlib import Path

import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file

import condition_move as pair
import export_pairs
import partner_move
from expert_controls import examples, SEEDS, require, write
from expert_model import Expert, forecast, PIN
from expert_replays import digest


def run(args):
    torch.set_num_threads(2)
    train, x, dev, vx = examples(args.rows, args.vocab)
    require(not set(train[:, 0].tolist()) & set(dev[:, 0].tolist()), "Repeated game")
    records, skipped = partner_move.members(train, x)
    table = partner_move.evidence(partner_move.counts(records, "unique"))
    move_table = pair.lift(pair.count_pairs(train, x))
    seen, previous = pair.evidence(move_table, vx)
    change = partner_move.effects(table, vx, seen)
    weights = export_pairs.pack(table, 1.0)
    study = json.loads(args.study.read_text())
    parent = json.loads((args.source / "verified.json").read_text())
    require(
        study["arms"] == {k: list(v) for k, v in partner_move.ARMS.items()}
        and study["seeds"] == list(SEEDS)
        and study["members"] == len(records)
        and study["excluded"] == skipped
        and study["rows"] == digest(args.rows)
        and study["vocabulary"] == digest(args.vocab)
        and parent["league"] == study["credit"] == 0
        and parent["schema"] == export_pairs.VERSION,
        "Different study",
    )
    args.output.mkdir(parents=True, mode=0o700, exist_ok=False)
    manifest = dict(
        study=digest(args.study),
        parents=digest(args.source / "verified.json"),
        schema="ou-public-v5",
        rows=len(weights),
        native=digest(args.native),
        credit=0,
        models=[],
    )
    for i, seed in enumerate(SEEDS):
        filename = args.source / f"full-{seed}.safetensors"
        selection = [m for m in parent["models"] if m["arm"] == "full" and m["seed"] == seed]
        sha = digest(filename)
        require(
            len(selection) == 1
            and selection[0]["sha256"] == sha
            and selection[0]["weight"] == 1.0
            and selection[0]["parent"] == study["parents"][i],
            "Inconsistent move prior",
        )
        with safe_open(filename, framework="pt") as f:
            header = f.metadata()
        require(
            header
            == dict(
                architecture=export_pairs.VERSION,
                parent=study["parents"][i],
                revision=PIN,
                format="gen9ou",
            ),
            "Wrong schema",
        )
        original = load_file(filename)
        require(
            torch.equal(original["move_pairs"], export_pairs.pack(move_table, 1.0)),
            "Modified move evidence",
        )
        model = Expert(tactical=True, mechanics=True)
        model.load_state_dict({k: v for k, v in original.items() if k != "move_pairs"})
        k, m, d, f = forecast(model, vx)
        base = pair.rebalance(m.double(), seen, previous, 1.0)
        control = export_pairs.verify(args.native, filename, vx, (k, base, d, f))
        target = args.output / f"partners-{seed}.safetensors"
        save_file(
            dict(original, move_partners=weights),
            target,
            metadata=dict(header, architecture=manifest["schema"], parent=sha),
        )
        restored = load_file(target)
        require(
            torch.equal(restored.pop("move_partners"), weights)
            and restored.keys() == original.keys()
            and all(torch.equal(v, restored[k]) for k, v in original.items()),
            "Parent tensor changed",
        )
        updated = pair.rebalance(base, seen, change, 1.0)
        parity = export_pairs.verify(args.native, target, vx, (k, updated, d, f))
        row = dict(seed=seed, parent=sha, sha256=digest(target), control=control, parity=parity)
        manifest["models"].append(row)
        print(seed, control, parity, flush=True)
    write(args.output / "verified.json", manifest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ("rows", "vocab", "source", "study", "native", "output"):
        parser.add_argument(key, type=Path)
    run(parser.parse_args())
