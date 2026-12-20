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

The head-to-head tests support enabling the reply model for Gen 9 Random Battle. The build uses `--stratified --illusion --reply-weight 0.72` with the two search checkpoints. This comparison measures the added forecast with stratification and disguise handling already enabled on both sides. Verification compared 687,689 protocol messages with zero mismatches and checked 71,240 decision requests against the native tracker.

[Summary](clock/summary.json) · [Pairs](clock/pairs.jsonl) · [Losses](clock/losses.jsonl) · [Audit](clock/audit.json) · [Calibration](clock/calibration.json)

### Focusing the opponent’s exploration

The `--focus-replies` option keeps the player's first visit to every available root choice. For the opponent, it applies the same prior-guided exploration as at deeper nodes. That lets the simulated opponent repeat a likely attack early. This saves visits that would otherwise be spent forcing every unlikely switch, but can miss a surprise.

At a target of 1,024 simulations over eight sampled teams, this variant won **1,072 of 2,000** against the forecast-enabled engine with the original exploration schedule. The paired 95% interval was 51.70–55.50%. We compared 694,348 protocol messages and 71,693 native decision views in the replay checks. There were no protocol mismatches. This development run used the stored Showdown pin.

[Summary](focused/summary.json) · [Pairs](focused/pairs.jsonl) · [Losses](focused/losses.jsonl) · [Audit](focused/audit.json) · [Calibration](focused/calibration.json)
