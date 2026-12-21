# Paired first rollouts

The default search explores the player's options and the opposing replies in roughly the order of their predicted strength. That means the most likely action can get an unusually difficult reply on its first simulation. This is especially important when the clock limits each sampled team to a small number of simulations.

With `--paired-root`, draw a single legal response from the [opponent's prior](../../../engine/src/search/paired.rs) before considering any of the player's moves. On the first visit to each action within a hidden team, play that order against the common response. Each simulation starts with the same random seed. Variations in turn order, accuracy checks, switches and secondary effects can still make subsequent events diverge. Retain the observed results and visits. Return to ordinary search when all actions have a first observation. Other teams draw their own responses and seeds.

The first pass adds no simulations and can end early under a clock. Forced orders and waiting positions keep the regular logic. The matrix solver has its own exploration rule and cannot use this flag. Tests cover uneven priors, gaps in a legal mask, forced replies, one visit per legal action and the end of the first pass.

A poor sample can make the entire first pass misleading. Repeated use of the same reply also changes how the opponent allocates its next visits. Only full matches can measure whether the reduction in noise outweighs these effects.

## Comparison with main

This is an experiment on `stage-4-paired-rollouts`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92019000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--paired-root"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
