# Unusual EV investments in Gen 9 OU

The baseline samples complete sets and weights them by public evidence. This branch considers additional EV allocations and natures after selecting such a set. A candidate retains the original species, ability, held item, moves, IVs and Tera type. The inferred player can therefore be a little slower, faster, bulkier or more offensive even when a known set matches the moves.

The [OU spread table](../../../models/ou-spreads.json.gz) uses the same [November 2026 Smogon OU statistics](https://www.smogon.com/stats/2026-11/chaos/gen9ou-1695.json) as the existing usage data. It stores 11,471 combinations across 292 species, including 2,411 with nonzero investment in four or more stats. Keep nature and all six EVs together. Normalize non-effective EV remainders, exclude invalid spreads and preserve both the most frequent entries and the top entry per observed Speed band. Square-root weighting gives less common entries a chance to appear.

Start with a nominal 80% weight for the sampled joint set. On normal evidence, try four stratified alternative proposals. Increase this to twelve if the original build fits poorly. Penalize changes in physical or special investment and condition on applicable evidence from damage and move order. A faster move can have many other causes. Retain uncertainty and use the safeguards in the speed model. The reported table contains aggregate observations. It does not identify one real opponent's EVs.

To regenerate the asset, build the pinned local Showdown dependencies and run `node scripts/ou-spreads.mjs`. To use a local copy of the statistics, pass its filename as the first argument. Verify the table with `cargo test --manifest-path engine/Cargo.toml --release --lib spreads`. The ordinary search path and other formats keep their existing behavior.

## Comparison with main

This is an experiment on `stage-6-ou-sets`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92014000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--spread-beliefs"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
