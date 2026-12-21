# Correcting unequal exposure to opponent replies

Both sides in a simultaneous search choose actions on the same iteration. They can explore together and leave one move tested mainly against strong responses, another mainly against weak ones. This experiment asks whether rankings improve when the player accounts for that difference.

The [postprocessor](../../../engine/src/search/response.rs) records the visit count of each joint action at the root of one hypothesized battle. It leaves the two action selectors, subsequent simulation, hidden team sampling, RNG and visit totals unchanged. Each model is local to its own tree. The postprocessor never sees an actual opponent order in advance.

For utilities in [−1, 1], approximate the simulation outcome by the root mean plus an effect for the player's choice and another for the response. Fit the two sets of effects by six alternating least-squares steps. Each row has a squared-norm penalty of two, each column four. The two marginal sums and the joint counts suffice for those updates.

The score used to order actions receives 85% of the difference between the mean response effect over the full tree and the mean response effect among visits to that action. Limit the correction to ±0.32 utility. Keep the displayed empirical scores and outcome counts. With fewer than eight visits, only one explored action on either side or no response shared between rows, use no adjustment. The matrix solver replaces the marginal statistics and cannot be combined with this option.

Equal response frequencies give zero adjustment even when the outcome depends strongly on a specific move pairing. Unequal response frequencies can also arise for good strategic reasons. An additive fit cannot recover general interactions, and the selected simulations are statistically dependent. The experiment therefore needs a full-game comparison.

## Comparison with main

This is an experiment on `stage-4-response-adjustment`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92018000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--adjust-replies"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
