# When is Tera worth spending?

A position can make Tera seem attractive because a normal move faced a harder response or got an unlucky roll. During search, occasionally evaluate both versions of the same move in one hidden team against the same reply. Start both branches at the same random seed. Subsequent draws can diverge as soon as a changed typing affects the sequence of events.

After the initial coverage phase, reserve at most one trial per six for this comparison. Only request a partner if both versions are legal. Use the paired difference to correct the gap between the two rollout averages while retaining their midpoint. No correction applies until two complete comparisons exist for that move in that world. Shrink and bound the correction to keep an exceptional roll from deciding a close position. The base evaluation already places a value on an unused Tera.

The trace records `teraProbes` for inspection. A positive mean delta indicates higher sampled value after spending Tera. The search policy selected the trial moves. The estimate is conditional on those choices and drops interrupted pairs. The primary metric is still full-game score. Also review turns of activation, immediate faints, games ending with an unused Tera and cases with a single surviving team member.

## Comparison with main

This is an experiment on `stage-6-tera-timing`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92013000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--tera-timing"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
