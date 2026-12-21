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

## What changes under a clock?

Repeating the transfer experiment with a **soft 100 ms allowance** yielded [1,175 wins and 825 losses](transfer-clock/summary.json) for guided search. Its score was **58.75%** with a paired 95% interval of **56.80–60.70%**. The earlier fixed-work test gave the slower guided player more time. The new matchups and different budgets prevent attributing the entire difference in scores to runtime.

| Player | Median | 95th percentile | Over 100 ms | Fallbacks |
| --- | ---: | ---: | ---: | ---: |
| Transferred guidance | 110.61 ms | 226.06 ms | 66,540 of 82,988 | 0 |
| Plain search | 109.73 ms | 220.39 ms | 66,788 of 84,114 | 0 |

Use the first comparison's command with seed 8198144, two workers, a new output directory and no `"--nodes","1024"` on either side. Both players ran on the same shared CPU and often exceeded the target. [Paired results](transfer-clock/pairs.jsonl) · [Loss audit](transfer-clock/audit.json) · [Replays](transfer-clock/parity.json) · [Player requests](transfer-clock/native.json) · [Calibration](transfer-clock/calibration.json).

## How much attention should unlikely replies get?

By default [the search](../../../../engine/src/search.rs) tries every legal root action for both players before favoring promising actions. With `--focus-replies` it keeps this coverage for our moves but uses the deeper tree's exploration rule on the opponent's root. That rule puts less weight on trying each response. The opponent can still switch, attack, set up or Terastallize. Focusing too narrowly can miss a rare winning defense.

At 1,024 simulations divided among eight possible teams, the focused player won [1,103 and lost 897](focus/summary.json), a score of **55.15%** with a paired 95% interval of **53.25–57.05%**. Both used the [OU actor at update 1,000](../../../../models/ou/), the transferred value model and the same team preview. Median decision times were 20.39 and 19.08 ms. The 95th percentiles were 111.12 and 105.52 ms. The simulation target is the number of paths explored. The `nodes` field in a result counts edges along those paths.

In the [turn breakdown](focus/tera.json), each player used Tera 1,753 times, with a median on turn 15. The focused player used it in the first five turns more often (301 vs 260). Its Tera user fainted that same turn in 90 games vs 106 for the reference. A trade can be worthwhile. Those counts alone cannot tell us whether an earlier Tera was a mistake. The [dedicated timing experiment](../../../research/) tests a separate change.

Use the actor comparison above on [the tested code](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973) with seed 83202048, set both policy paths to the same update 1,000 file and append `"--focus-replies"` to the first command only. [Paired results](focus/pairs.jsonl) · [Loss audit](focus/audit.json) · [Replays](focus/parity.json) · [Player requests](focus/native.json) · [Calibration](focus/calibration.json) · [Tera counting method](https://github.com/GavinCouch/pokemon-battle-bot/blob/a4bc3fd/scripts/battle-breakdown.mjs).

Both comparisons used 1,000 seat-swapped pairs and recorded no ties, corrections or fallbacks. A second implementation agreed on 1,673,138 public events. The fixed-work result motivated the following comparison under equal clocks.

### Focused replies with a 100 ms target

On 1,000 fresh matchups the focused player [won 1,200 games and lost 800](focus-clock/summary.json), scoring **60.00%** with a paired 95% interval of **58.05–61.90%**. It swept 318 matchups, split 564 and lost both seats on 118. Both players ran on the same shared CPU and exceeded the target frequently.

| Player | Median time | 95th percentile | Decisions over 100 ms | Median simulations per search |
| --- | ---: | ---: | ---: | ---: |
| Focused | 118.99 ms | 269.41 ms | 75,567 of 85,494 | 2,760 |
| Reference | 118.62 ms | 267.02 ms | 76,323 of 86,777 | 2,764 |

The [search logs](focus-clock/planning.json) record how many simulations and plausible teams each player explored. Across 73,747 turns the referee needed no corrections, neither player used a fallback, and the second simulator agreed on all 844,663 public events. The separate player-view audit checked 83,494 requests after team preview, including 341 tests with altered hidden information. The older worker stored reply categories only. It cannot support a move-by-name accuracy estimate.

The focused player [used Tera](focus-clock/tera.json) in 1,747 games and the reference in 1,813. The opponent fainted on the turn of Tera in 527 and 434 games respectively. Other actions and board effects can cause the knockout. This observation does not isolate the effect of Tera timing.

Repeat the fixed-work experiment immediately above with seed 83206144, two workers, a 100 ms budget, and no `"--nodes","1024"` on either side. These are results for the earlier worker. The [experimental release criteria](../../../research/) require separate confirmation against the current player.

[Pairs](focus-clock/pairs.jsonl) · [Audit](focus-clock/audit.json) · [Replays](focus-clock/parity.json) · [Requests](focus-clock/native.json) · [Calibration](focus-clock/calibration.json)

## Did move order improve guesses about Speed?

The [Speed estimator](../../../../engine/src/speed.rs) uses the order of comparable attacks to bound the opponent’s effective Speed. The [sampler](../../../../engine/src/evidence.rs) then adjusts the relative likelihoods of plausible sets, including on a return to battle. This experiment changes those weights alone.

The player using move order [won 999 games and lost 1,001](speed/summary.json), scoring **49.95%** with a paired 95% interval of **49.60–50.30%**. Of the 1,000 matchups, 989 split evenly after the seat swap, five favored the change and six favored the reference. A split tells us the two games balanced out. Their turns can still differ. This test provides no evidence for enabling the option by default.

Both players used the same OU actor at update 1,000, transferred value model and 1,024 simulations across eight possible teams. Median latencies were 21.79 and 21.74 ms. There were no corrections or fallbacks. Public replay matched on 843,142 events, and the independent player-view check covered 83,391 requests after team preview.

Use the actor comparison command above with [this build](https://github.com/GavinCouch/pokemon-battle-bot/tree/9d5ad7b), seed 83204096, `models/ou/policy.safetensors` on both sides and `"--speed"` appended to the first command only. Choose a fresh output directory.

[Paired outcomes](speed/pairs.jsonl) · [Loss audit](speed/audit.json) · [Public replays](speed/parity.json) · [Private requests](speed/native.json) · [Calibration](speed/calibration.json)

## Dedicated OU policy and plain search at 100 ms

The player with the [packaged actor](../../../../models/ou/) won [1,146 of 2,000 games](actor-clock/summary.json) against plain search. Its score was **57.30%** with a paired 95% interval of **55.30–59.30%**. This comparison tests the combination of policy, opponent forecasts, stratified sampling and transferred evaluator. The two players share team preview. The previous transfer experiment used different teams, so subtracting those two scores cannot measure the value of OU training.

| Player | Median | 95th percentile | Decisions over 100 ms | Fallbacks |
| --- | ---: | ---: | ---: | ---: |
| OU guidance | 121.68 ms | 269.92 ms | 73,218 of 83,664 | 0 |
| Plain search | 121.87 ms | 273.29 ms | 74,046 of 84,705 | 0 |

Other jobs shared the CPU. The two players had similar median latencies, both well over the soft target. We counted every game, including overruns. There were no ties or corrected orders across 71,889 turns. The separate verifier matched all 830,526 public messages. Native state checks covered 81,664 post-preview player requests, including 376 hidden-information checks.

Build the search and hybrid workers from [211a973](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973) and use the current models. For a local repeat, run the first comparison's command with `--ou-teams extended --seed 83203072 --workers 2` and a fresh output directory. Omit `"--nodes","1024"` on both players. Change `"--policy","models/random/policy.safetensors"` to `"--ou-policy","models/ou/policy.safetensors"` and keep the Random Battle value file.

[Pairs](actor-clock/pairs.jsonl) · [Audit](actor-clock/audit.json) · [Replays](actor-clock/parity.json) · [Requests](actor-clock/native.json) · [Calibration](actor-clock/calibration.json)

## Does playing twice as many training games help?

The [2,000-update actor](https://github.com/GavinCouch/pokemon-battle-bot/blob/6ea7d22/models/research/parent.safetensors) had seen 86,016,000 learning examples across 1,025,510 local games, including 297 cut short. In direct [policy-only development play](../learning/), it scored 52.98% against the shorter run. With the same search on both sides it [won 1,018 and lost 982](actor2000/summary.json) for **50.90%** with a paired 95% interval of **49.00–52.80%**. A training gain in one setting did not establish a benefit after adding search. Keep the packaged actor at update 1,000.

Each decision had a target of 1,024 simulations across eight possible teams. The longer-trained actor swept 194 pairs, split 630 and lost both seats on 176. Median decision times were 24.33 and 24.11 ms respectively. The 95th percentiles were 146.87 and 149.09 ms. There were no ties, fallbacks or order corrections. We verified 851,292 public events across 74,340 turns and 84,330 private requests after team preview.

For a repeat, run the earlier actor comparison with [211a973](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973), seed 83207168, the linked 2,000-update file as the first actor and `models/ou/policy.safetensors` as the reference. The SHA-256 digest of the candidate is `ef471b4175836127632c386b47185324efb43a44fc3cfbfdd9865da9faaf5a73`.

[Pairs](actor2000/pairs.jsonl) · [Audit](actor2000/audit.json) · [Replays](actor2000/parity.json) · [Requests](actor2000/native.json) · [Calibration](actor2000/calibration.json)
