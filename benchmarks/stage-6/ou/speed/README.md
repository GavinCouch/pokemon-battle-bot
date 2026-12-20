# What can move order reveal in Gen 9 OU?

When two Pokémon make ordinary attacks, moving first is evidence about Speed. A faster move can point to a particular set or Choice Scarf. The [estimator](../../../../engine/src/speed.rs) tracks bounds by species across switches. The bounds reweight the entire set, so they can inform predictions of items and moves as well.

## How often was it useful?

We replayed 4,000 local games. **The evidence changed the distribution on 1,766 of 159,294 post-preview requests (1.11%).** Even when a Pokémon has several plausible sets, the sets can share a Speed stat, or all fit the observed order. We excluded 45 changed positions with ambiguous identity, transformations or unreliable Speed labels. The numbers below cover only the remaining 1,721 changed positions.

| Replay source | Scored out of total | Best Speed guess correct | Gain and paired 95% interval |
| --- | ---: | ---: | --- |
| [Standard teams](transfer.json) | 863 of 81,317 | 83.31% → 94.21% | +10.89 points [5.45, 17.86] |
| [Mixed teams](mixed.json) | 858 of 77,977 | 63.40% → 72.14% | +8.74 points [3.30, 14.38] |

| Prediction error | Standard teams before → after | Mixed teams before → after |
| --- | ---: | ---: |
| Speed | 0.2924 → 0.0990 | 0.4874 → 0.3747 |
| Held item | 0.1356 → 0.0746 | 0.3247 → 0.2663 |
| Move set | 0.4100 → 0.3595 | 1.0823 → 1.0295 |

The first two errors are multiclass Brier scores. For moves we sum squared probability errors across the union of predicted and actual moves. Lower scores are better. Multiple requests from a game can share evidence. The intervals use 10,000 resamples of entire paired games and reflect how often changed positions occurred. Each [standard](transfer.jsonl) and [mixed](mixed.jsonl) data row contains the number of scored requests and sums for Speed error, correct Speed guesses, item error and move error, in order, first before observing Speed and then after.

## Evidence and limits

The estimator skips priority and status moves and ignores uncertain situations such as weather, terrain, Tailwind, Trick Room, paralysis, speed-stage changes, changes of item and disguises. It never eliminates a set solely on Speed. On a tie it assigns weight 0.55, and on a contradiction 0.055. It ignores conflicting bounds. The factors are heuristic and unusual interactions can still mislead it. The base sampler already uses public reveals and item evidence. The scoring label is the initial Speed adjusted for the held item.

The [script](../../../../scripts/score-ou-speed.mjs) supplies the native predictor only the first player's own requests and observations. It exchanges player seats on the second game of each pair. The scorer reads the opposite preview as a label after replay. It verifies the winner and command count. No opposing request or team label goes into search. These comparisons measure inference on fixed traces. They cannot establish a gain in wins.

To repeat, build the native engine and replay the [first OU guidance run](../guidance/) and [mixed-team coverage comparison](../coverage/). Both local run directories must contain the original saved games.

```sh
node scripts/score-ou-speed.mjs runs/ou-transfer runs/transfer.jsonl > runs/transfer.json
node scripts/score-ou-speed.mjs runs/ou-mixed runs/mixed.jsonl > runs/mixed.json
```

Use `--speed` on the native search or hybrid command to try this feature. It also enables ordinary set evidence. The control for a fair comparison should include `--hints` or `--stratified` in both commands.
