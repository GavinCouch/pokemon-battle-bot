# Neural guidance in Gen 9 OU

## Does an existing policy help before OU training?

**Yes on this set of teams.** The guided player won [1,294 of 2,000 games](transfer/summary.json) against plain search, scoring **64.70%** with a paired 95% interval of **62.70–66.60%**. The models in this experiment had only trained on Gen 9 Random Battle. Both players used the same OU team preview and a prior of 592 sets covering 55 species. The guided engine added policy and value estimates, stratified sampling and a second evaluation to estimate the opponent’s reply. This comparison measures the combined change.

Each seed starts two local Showdown games with the same teams and the players in opposite seats. Guided search swept 395 pairs, split 504 and lost both games in 101. Resampling these pairs 10,000 times gives the interval. Both engines received a target of 1,024 simulations over eight possible teams per nontrivial decision. Guidance costs more time per simulation. The 100 ms field was a timing reference in this run.

| Player | Median | 95th percentile | Decisions over 100 ms | Fallbacks |
| --- | ---: | ---: | ---: | ---: |
| Guided | 22.00 ms | 112.93 ms | 6,082 of 83,317 | 0 |
| Plain | 7.32 ms | 25.98 ms | 89 of 85,590 | 0 |

Across 72,293 turns there were no rejected choices. The simulator reproduced 833,373 public messages without a mismatch. The native state check covered 81,317 post-preview requests, including 466,218 type checks, 5,673 boost checks and 383 checks on hidden information. These checks concern the player view. The actual hidden opponent can differ from a sample.

The raw outcome estimate had a Brier score of 0.15388 over 39,476 held-out positions. A single slope fitted on alternate seed pairs improved it to 0.15059. This [calibration](transfer/calibration.json) applies to that matchup and was evaluated after the games.

[Paired outcomes](transfer/pairs.jsonl) · [Losses](transfer/losses.jsonl) · [Fallback audit](transfer/audit.json)

### Reproduce the first comparison

Build the native binaries using [the guide](../../../../docs/learning.md) at [1db292f](https://github.com/GavinCouch/pokemon-battle-bot/tree/1db292f). This predates the [expanded OU sets](../../../../docs/ou-coverage.md). The offline command omits a separate upstream freshness check performed before the original run.

```sh
npm run benchmark -- --format gen9ou --seed 8197120 --pairs 1000 --workers 1 --budget 100 \
  --a search --b search-reference --keep all --trace --out runs/ou-transfer \
  --a-command '["engine/target/release/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["engine/target/release/search","--worlds","8","--nodes","1024"]'
node scripts/audit.mjs runs/ou-transfer
node scripts/parity.mjs --replays runs/ou-transfer
node scripts/check-native.mjs --replays runs/ou-transfer
```

Battle Factory teams that passed OU validation cover a limited range of strategies. This is an internal comparison. Neither this win rate nor its interval measures performance on the ladder. [Dedicated OU training](../../../../docs/ou-learning.md) isolates the effect of learning the format.
