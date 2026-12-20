# Gen 9 OU transformer

The [frozen screening checkpoint](../../../models/research/transformer.safetensors) has **314,936 parameters**. The observation encoder embeds public and own-side IDs, summarizes the board and builds a token for each potential legal order. Two transformer blocks exchange information across the board and action tokens. Each uses 32 channels, four attention heads, pre-normalization and a feed-forward sublayer. Disabled orders cannot serve as keys. At initialization a zero output projection preserves the existing OU policy.

There are four outputs.

- A masked policy ranks legal moves and switches.
- A scalar value estimates the outcome from the controlled seat.
- A 28-way opponent head forecasts switches, Tera and move categories.
- Nineteen Tera logits and eight item or ability flags describe hidden attributes, including Boots, Scarf, Regenerator and Unaware. The attributes head is auxiliary supervision and is exported for inspection. Its logits do not directly override the search sampler.

Training uses the opponent's completed choice and private attributes only as labels, outside the policy forward pass. Inference reads only the current player view. Tests cover disabled actions, order permutation, gradient flow and the initialization. [Native inference](../../../engine/src/model/attention.rs) runs on the CPU without Python. At update 500, PyTorch and Rust agreed on the top action for 437 local Showdown decisions. Maximum absolute differences were below 0.000035 for policy logits, 0.00000018 for value probability, 0.000023 for opponent logits and 0.000006 for attributes.

## Reproduce the training run

Build the [local training environment](../../ou-learning.md) and the independent training and development pools. The [update 500 log](../../../benchmarks/research/transformer/training.jsonl) counts **95,892 games**, including 28 turn cuts and 8,064,000 training samples, in addition to the starting actor's earlier experience. The [simple opponent](../../../benchmarks/research/transformer/development.jsonl) results are development checks only. Do not add those games to the training total.

```sh
python learning/train.py --attention --ou-pool runs/ou-train.json.gz --ou-dev runs/ou-dev.json.gz \
  --init models/ou/policy.safetensors --out runs/attn-ou-a --width 128 --device mps \
  --threads 2 --torch-threads 1 --aux 0.03 --seed 5323011 --lr 0.00016 --diverse \
  --decay --entropy 0.012 --legal-kl 0.0009 --batch 384 --horizon 24 --minibatch 2688 --evaluate 250 --save 25 --freeze 250 --old-fraction 0.25 --updates 1000 --report 25
python -m unittest discover -s learning
python learning/check_inference.py engine/target/release/policy models/research/transformer.safetensors
```

This test evaluates the trained transformer as a player. Further training is a potential confound when comparing architectures, so the result alone cannot establish which layer caused a gain.

## Comparison with main

This is an experiment on `stage-6-ou-transformer`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92001000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/research/transformer.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
