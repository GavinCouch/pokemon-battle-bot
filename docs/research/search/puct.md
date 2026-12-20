# Neural PUCT with stochastic joint actions

The option `--neural-puct` changes selection at simultaneous decisions. It follows the [Jaxcalibur search description](https://jaxcalibur.github.io/) with an extra two parent-mean observations per action to reduce the effect of a lucky first roll. We draw each side's choice independently. Its weight is the positive part of its average advantage plus the prior multiplied by the exploration constant and divided by the square root of one plus the visit count.

At the root we cover every legal choice on our own side if time permits. The opposing side starts with the policy distribution. Forced turns retain the original selector. Search samples fresh chance outcomes on each visit and keeps a tree for each hidden-team draw. The packaged neural networks score root actions, replies and simulated positions. This branch isolates move selection from changes to information sharing between trees.

## Comparison with main

This is an experiment on `stage-4-neural-puct`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92002000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--neural-puct"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
