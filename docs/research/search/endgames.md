# Last-Pokémon decisions under uncertainty

This test isolates the last active pair when neither side has a replacement. The earlier optional `--duels` experiment used sampled regret updates. This independent `--solve-endgame` test fills a payoff table for every joint choice, including available Tera variants. Rotate through legal pairs to cover both action sets within the original search budget. Search deeper decisions normally and back up terminal results and evaluation estimates.

Require at least three observations per cell and a terminal rate of at least 90% in every sampled world. With at most eight orders per seat and twelve worlds, the controlled player chooses one distribution across worlds. The opponent can choose a different response for each hidden team. Maximize the sum of the per-world guaranteed values subject to one linear constraint per opposing reply. A bounded simplex solver checks the result against the opposing strategy implied by the dual prices. Accept only finite solutions with a gap at most one millionth. Use the battle seed to draw from the resulting strategy. The decision includes both the distribution and the measured gap. With inadequate evidence or failed verification, use the search ranking from the collected trials.

The gap quantifies solution accuracy for the finite empirical matrix. Unseen random rolls, incomplete continuations and wrong hidden-team hypotheses can all affect the real result. Count the number of orders with an `endgame` field to measure coverage. The full-match win rate remains the promotion criterion.

## Comparison with main

This is an experiment on `stage-4-endgames`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92008000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--solve-endgame"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
