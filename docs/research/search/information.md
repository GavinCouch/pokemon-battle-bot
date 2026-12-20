# Searching over hidden teams

Use the existing Gen 9 OU distribution of complete sets. Condition on public species, moves, abilities, items, Tera reveals and applicable evidence about move order. Draw hypotheses including the associated stats. Keep separate opponent statistics for each sampled hidden team. Our player shares action statistics across those worlds until it can distinguish them from its own actions, legal orders and the simulator's observation stream rendered for its seat.

A new damage roll, miss or switch can change the visible history. The opponent's unplayed moves and secret choices never enter our history key. The evaluation can use the sampled state during simulation. This is a finite approximation with a limited set library and a hash of observations. The separate speed-order trial helps distinguish the effect of move-order evidence from that of sharing search statistics.

## Comparison with main

This is an experiment on `stage-4-information-sets`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92004000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--information-sets"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
