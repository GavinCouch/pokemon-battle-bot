# Predicting an opponent's next play

**A second policy evaluation improved both the most likely guess and the probability distribution.** In each game the policy sees only the public battle history and a hypothetical opponent team reconstructed from eight samples. The [implementation](../../../engine/src/guidance.rs) reuses the policy trained on self-play. A weight of 0.72 blends the estimated response into the search prior. The [learning guide](../../../docs/learning.md) describes the formula.

## Replaying published matches

We replayed the [guided player's Foul Play run](../foul/) and the [search player's Laplace 1.1 run](../../stage-4/laplace/). The [scorer](../../../scripts/score-replies.mjs) asks both predictors for probabilities on the **same** history and samples before reading either recorded choice. It counts the exact move and whether the player used Tera. All switches share one label. Both players must have an active move request and at least two choices. Predictions refer to intended orders, even when the Pokémon never gets to move.

| Opponent | Orders | Top guess before → after | Accuracy gain with 95% interval | Brier score before → after | Probability on chosen order before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Foul Play](foul.json) | 58,990 | 41.60% → 49.24% | +7.65 points [7.04, 8.26] | 0.7314 → 0.6915 | 30.64% → 38.92% |
| [Laplace 1.1](laplace.json) | 57,046 | 42.49% → 48.12% | +5.63 points [5.01, 6.24] | 0.7266 → 0.7005 | 29.50% → 37.48% |

Lower Brier scores are better. An order missing from all eight samples has zero probability and counts as a miss. That happened 104 times against Foul Play and 103 times against Laplace. Scores cover 1,000 pairs per opponent. A pair contains two games on the same seed with seats reversed. We resample those pairs 10,000 times to preserve dependence across turns and seats. [Foul Play totals](foul.jsonl) and [Laplace totals](laplace.jsonl) give the count, then sums of correct guesses, Brier scores and assigned probabilities per pair. [Tests](../../../test/forecast.test.ts) recompute the published estimates.

To score a saved run with both seats recorded, build the native worker and substitute the local run directory below.

```sh
node scripts/score-replies.mjs runs/opponent engine/target/release/hybrid 1000 0.72 runs/replies.jsonl > runs/replies.json
```

## Playing with the forecast

In a separate 2,000-game comparison against the same search with the reply weight set to zero, the player with the forecast won **1,087–913** (54.35%, paired 95% interval 52.40–56.30%). It swept 251 pairs, split 585 and lost both games in 164. The engine used the same two networks, stratified sampling and Illusion detector on both sides. Each decision with a choice had a target of 1,024 simulations across eight worlds. Simulation depth and elapsed time vary. The median decision took 11.01 ms with forecasting and 9.72 ms without it. The 100 ms field in the summary is a reference for reporting overruns in this fixed-work test.

[Summary](fixed/summary.json) · [Pairs](fixed/pairs.jsonl) · [Losses](fixed/losses.jsonl) · [Audit](fixed/audit.json)

All 2,000 replays verified. Neither side needed a fallback move. The forecast still misses about half of all eligible choices. These historical opponents, teams and search budgets limit what the results can tell us about a different player.

### Matching time instead of simulation count

At a soft 100 ms per decision, the same forecast scored **52.925%** (paired 95% interval 50.95–54.875%) with 1,058 wins, 941 losses and one tie on 1,000 fresh pairs. No fallback actions occurred. Both sides used eight sampled teams. The median decision took 102.92 ms with the forecast and 103.06 ms without. The corresponding 95th percentiles were 156.33 and 156.89 ms. These are matched targets under CPU contention. The maximum observed time was 524.78 ms.

The head-to-head tests support enabling the reply model for Gen 9 Random Battle. The build in that test used `--stratified --illusion --reply-weight 0.72` with the two search checkpoints. This comparison measures the added forecast with stratification and disguise handling already enabled on both sides. Verification compared 687,689 protocol messages with zero mismatches and checked 71,240 decision requests against the native tracker.

[Summary](clock/summary.json) · [Pairs](clock/pairs.jsonl) · [Losses](clock/losses.jsonl) · [Audit](clock/audit.json) · [Calibration](clock/calibration.json)

### Focusing the opponent’s exploration

The `--focus-replies` option keeps the player's first visit to every available root choice. For the opponent, it applies the same prior-guided exploration as at deeper nodes. That lets the simulated opponent repeat a likely attack early. This saves visits that would otherwise be spent forcing every unlikely switch, but can miss a surprise.

At a target of 1,024 simulations over eight sampled teams, this variant won **1,072 of 2,000** against the forecast-enabled engine with the original exploration schedule. The paired 95% interval was 51.70–55.50%. We compared 694,348 protocol messages and 71,693 native decision views in the replay checks. There were no protocol mismatches. This development run used the stored Showdown pin.

[Summary](focused/summary.json) · [Pairs](focused/pairs.jsonl) · [Losses](focused/losses.jsonl) · [Audit](focused/audit.json) · [Calibration](focused/calibration.json)

A separate test matched the soft time target at 100 ms per decision and used 1,000 fresh pairs, starting at seed 52148000. With focused replies the player won **1,091–909** (54.55%, paired 95% interval 52.60–56.60%). It swept 255 pairs, split 581 and lost both games in 164 pairs. Both versions used eight samples, stratification, disguise detection and the same reply weight. The only search change was `--focus-replies`. These two tests motivated an independent release check.

| Player | Median | 95th percentile | Decisions over 100 ms | Fallbacks |
| --- | ---: | ---: | ---: | ---: |
| Focused replies | 110.90 ms | 224.04 ms | 56,080 / 68,892 | 0 |
| Original schedule | 110.84 ms | 225.16 ms | 56,406 / 69,450 | 0 |

All 2,000 replays reproduced. Showdown issued 151 corrected requests over 60,130 turns. Both players had the same target under CPU contention and both frequently exceeded it.

[Summary](focused-clock/summary.json) · [Pairs](focused-clock/pairs.jsonl) · [Losses](focused-clock/losses.jsonl) · [Audit](focused-clock/audit.json) · [Calibration](focused-clock/calibration.json)

### Release check on two new sets of teams

We repeated the comparison with the [same native build](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85/engine) on both sides. Each player used the verified Random Battle policy and value files, one CPU thread, eight sampled teams, a 100 ms soft target and the same exploration settings except for `--focus-replies`. The two players exchanged seats on each seed. Two games ran concurrently on a shared M5 Pro. Both tests support enabling focused replies for Random Battle.

| First seed | Focused W–L | Score and paired 95% interval | Seat 1 | Seat 2 | Omitting all pairs with corrections |
| --- | ---: | ---: | ---: | ---: | ---: |
| [52151000](focused-fresh/) | 1,172–828 | 58.60% [56.60%, 60.60%] | 57.00% | 60.20% | 58.75% on 960 pairs |
| [52154000](focused-confirm/) | 1,186–814 | 59.30% [57.25%, 61.25%] | 58.90% | 59.70% | 59.28% on 954 pairs |

Each full interval resamples 1,000 pairs 10,000 times. No games ended in a tie or required a fallback. Dropping any one consecutive block of 100 pairs left a score of at least 57.77% on the first set and 58.77% on the second. Showdown revealed traps after a switch order [111 times](focused-fresh/corrections.json) on the first set (61 focused, 50 reference) and [136 times](focused-confirm/corrections.json) on the second (70 focused, 66 reference). Both players corrected their orders. The main scores include every game.

| Trial | Median ms, focused / reference | 95th percentile ms | Orders over target |
| --- | ---: | ---: | ---: |
| First | 117.55 / 117.61 | 269.79 / 266.91 | 62,681 of 69,291 / 63,271 of 70,244 |
| Repeat | 110.10 / 110.01 | 206.86 / 206.53 | 59,319 of 69,060 / 60,069 of 70,126 |

The settings were matched. Frequent overruns mean the results cannot predict the gain at longer clocks or on other hardware. [The release test](../../../test/reply-release.test.ts) reconstructs each recorded command identity from the model settings, checks for overlapping seeds and verifies both paired intervals and scores without corrections. Model validation separately checks the SHA-256 of the policy and leaf networks. The hybrid executable used in both trials had SHA-256 `890d4cee6cd8b3592e5e7408dbabeb799469524481847f55e0eb174d3eb52f32`.

To repeat locally, place the built engine at `runs/reference` and run the two comparisons from the repository root. Use fresh output directories. Displayed times and sampled paths vary by system.

```sh
for seed in 52151000 52154000
do
  npm run benchmark -- --format gen9randombattle --pairs 1000 --seed "$seed" --workers 2 \
    --budget 100 --keep all --trace --out "runs/review-$seed" --a engineA --b engineB \
    --a-command '["runs/reference","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified","--illusion","--reply-weight","0.72","--focus-replies"]' \
    --b-command '["runs/reference","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified","--illusion","--reply-weight","0.72"]'
  node scripts/audit.mjs "runs/review-$seed"
  node scripts/parity.mjs --replays "runs/review-$seed" --save
  node scripts/check-native.mjs --replays "runs/review-$seed" --save
  node scripts/corrections.mjs "runs/review-$seed"
done
```

## A new comparison with Foul Play

With the forecast, [guided search won 1,348–652](foul-clock/summary.json), scoring **67.40%** (paired 95% interval 65.45–69.35%). It swept 434 pairs, split 480 and lost both games in 86. Neither side drew. The [audit](foul-clock/audit.json) found no fallback on our side. The Foul Play adapter selected the first legal Revival Blessing target twice. Awarding [both games](foul-clock/fallbacks.jsonl) to Foul Play changes the score to **67.30%** (65.30–69.25%).

Both players had a soft 100 ms target. Guided search used eight samples, stratified draws, the disguise detector and a reply weight of 0.72. Median times were 104.80 and 101.91 ms, with 95th percentiles of 180.43 and 188.09 ms. Under CPU contention, 48,359 of 67,244 and 36,979 of 68,569 decisions respectively exceeded the target. This matters when comparing against [the earlier run](../foul/) on different seeds, with a different configuration and less contention. That comparison cannot isolate the effect of forecasting. The direct head-to-head above uses the same seeds and time target on both sides.

The local simulator reproduced all 656,835 messages, including the effects of 37 corrected requests, across 59,254 turns. The native checks covered 67,244 decisions, 381,186 types, 585 boosts and 347 tests with changed hidden information. [Calibration](foul-clock/calibration.json) used 500 pairs to fit a slope and a separate 500 to evaluate it. On those 33,390 positions the unadjusted Brier score was 0.15722 and the adjusted score was 0.15389.

[Pairs](foul-clock/pairs.jsonl) · [Loss analysis](foul-clock/losses.jsonl) · [Foul Play setup](../../../bench/README.md)

Use the [tested source](https://github.com/GavinCouch/pokemon-battle-bot/tree/89b9ff8) after building the engine and preparing the pinned opponent. Set `D` to the local directory used in the opponent setup.

```sh
npm run benchmark -- --a guided --b foul --pairs 1000 --seed 52146000 \
  --a-command '["engine/target/release/hybrid","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified","--illusion","--reply-weight","0.72"]' \
  --b-command "[\"$D/foul-env/bin/python\",\"bench/foul_play.py\",\"$D/foul\"]" \
  --workers 2 --budget 100 --keep all --trace --out runs/replies-foul
```
