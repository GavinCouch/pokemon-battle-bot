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

## Adapting the actor and evaluator separately

We ran three more local comparisons with a target of 1,024 simulations over eight possible opponent teams. The actor ranks candidate moves and estimates replies. The evaluator scores future positions. Both players used stratified sampling, a reply weight of 0.72, and the same lead selector. In each row one model changes and the other stays fixed. A time of 100 ms is the reference used to count overruns. These comparisons match simulation counts.

| Change | Held fixed | Wins–losses | Score and paired 95% interval | Median time, candidate / reference |
| --- | --- | ---: | ---: | ---: |
| [OU 250 vs Random Battle actor](policy250/summary.json) | Transferred evaluator | 1,034–966 | 51.70% [49.75, 53.70] | 17.43 / 18.03 ms |
| [OU 750 vs OU 250](policy750/summary.json) | Transferred evaluator | 1,043–957 | 52.15% [50.20, 54.15] | 18.27 / 18.01 ms |
| [OU evaluator vs transferred](value750/summary.json) | OU 750 actor | 1,028–972 | 51.40% [49.40, 53.45] | 18.52 / 18.43 ms |

Only the middle interval excludes 50%. That gain is modest, and the intervals are individual estimates without adjustment for model selection. The standalone [policy comparisons](../learning/) show a larger benefit from early training. They use a different simulator, randomized leads and no search.

The first comparison used the original team generator and [earlier worker](https://github.com/GavinCouch/pokemon-battle-bot/tree/1db292f). The other two used [extended Battle Factory teams](../../../../docs/ou-coverage.md) and the [expanded set sampler](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973). Each row has 1,000 fresh pairs with the seats swapped. All 6,000 replays verified. No request needed correction or fallback. The second simulator matched all 2,513,655 public events.

| Experiment | Seed | Results | Independent checks |
| --- | ---: | --- | --- |
| OU 250 | 8199168 | [Pairs](policy250/pairs.jsonl) · [Losses](policy250/losses.jsonl) · [Calibration](policy250/calibration.json) | [Replay](policy250/parity.json) · [Requests](policy250/native.json) |
| OU 750 | 83200000 | [Pairs](policy750/pairs.jsonl) · [Losses](policy750/losses.jsonl) · [Calibration](policy750/calibration.json) | [Replay](policy750/parity.json) · [Requests](policy750/native.json) |
| OU evaluator | 83201024 | [Pairs](value750/pairs.jsonl) · [Losses](value750/losses.jsonl) · [Calibration](value750/calibration.json) | [Replay](value750/parity.json) · [Requests](value750/native.json) |

### Run the actor comparison

Build the matching source and copy the [experiment files](../learning/checkpoints/) into `runs/actors`. Both players below use the transferred evaluator. Use `--ou-value` with `runs/actors/ou-v1.safetensors` in place of `--value` and remove `--ou-transfer` to run that actor with the OU evaluator.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --seed 83200000 \
  --a search --b search-reference --workers 1 --budget 100 --keep all --trace --out runs/actor-match \
  --a-command '["engine/target/release/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--ou-policy","runs/actors/step-750.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["engine/target/release/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--ou-policy","runs/actors/step-250.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
```

After the run, use the current audit and validation scripts on the saved matches. Both `node scripts/parity.mjs --replays runs/actor-match --save` and `node scripts/check-native.mjs --replays runs/actor-match --save` write machine-readable counts. The first checks the order and contents of the public events. The second reconstructs each post-preview decision from the first player's own channel and checks moves, ability, HP, stats, types and boosts. The initial games of each batch also test private information isolation and agreement across one and three threads.
