# Calibrating forecasts of Gen 9 OU replies

An opponent can only play moves it has. Even when several possible sets agree on a Pokémon, their move names, order, held item and Tera options can differ. Correcting a prior over raw slot numbers across these teams would mix unrelated actions.

This experiment changes only the root priors for the opponent. It leaves our action priors, position values, rollout rules and choice of hypothetical teams unchanged. Enable it with `--ou-calibration path/to/calibration.json` on an OU hybrid player with `--ou-policy` and a positive `--reply-weight`. It is off by default.

## Data and scoring

The [local replay reader](../../../scripts/forecast-corpus.mjs) uses historical search games. Before reading either simultaneous order, it records a prediction for each side that has multiple legal choices. The worker sees the same request and battle history it would have when playing. It is restarted for the next game and receives a side-specific random stream. The replay must reach the same public events and winner. Neither online games nor a live server enter the process.

For each sampled team keep the prior for each legal opponent action, both active HP fractions and two offensive boost summaries. Each boost summary is the larger of Attack and Special Attack changes plus Speed, capped at ±6 stages and divided by six. Identify actions by move name and a Tera flag. A switch to any reserve counts as a switch. Calling the correct replacement is a different task. The earlier inspection worker can display the first slot's name on a locked or forced action. Treat the name-based measures as estimates. Single-option worlds are unaffected by the calibration.

For a prior probability *p*, let *d* be the log of *p* divided by the largest prior in its world, with the ratio formed before taking the log. A common coefficient multiplies *d*. For Tera and for switches separately, add an intercept and coefficients on *d*, both HP deficits and the two boost summaries. This gives 13 parameters in all. Clip the total correction to [−4, 4], multiply *p* by its exponential, and renormalize within each world. Blend 92% of this distribution with 8% of the old one. No new action can appear.

The [learner](../../../learning/forecast.py) then averages the worlds, summing probabilities assigned to the same name and Tera flag. Fit by minimizing negative log probability of the recorded order plus 0.25 times the same loss on the three categories of ordinary move, Tera and switch. A target absent from all sampled teams contributes zero gradient to that loss term. **Every observation**, including an absent target, counts in the reported Brier scores and top-choice accuracy. The Brier score sums squared probability errors over the full label set. Lower is better. Uncertainty intervals resample 10,000 times by whole matchups, including all turns and both seats together.

Use the final 896 pairs after offset 64 in the [fixed-work comparison](https://github.com/GavinCouch/pokemon-battle-bot/tree/stage-6-ou-reply-tests/benchmarks/stage-6/ou/guidance/focus). The first 640 pairs of that slice train the model. The next 128 select the epoch by validation loss, including epoch zero as an option. The last 128 remain held out. A second generalization check uses 192 different pairs at offset 128 from the [100 ms run](https://github.com/GavinCouch/pokemon-battle-bot/tree/stage-6-ou-reply-tests/benchmarks/stage-6/ou/guidance/focus-clock). These games involve two variants of our own player. Forecast accuracy against people or unrelated bots may differ.

## Held-out forecasts

The [fitted model](../../../models/research/calibration.json) learned from 94,417 forecasts in 640 matchups. Validation on a separate 18,677 forecasts selected epoch 4 of 10. The table compares the original and adjusted probabilities on the two untouched tests. A switch is one label even if several replacements were possible.

| Metric | [Fixed work](../../../benchmarks/research/calibration/fixed.json) · 20,246 decisions | [Timed games](../../../benchmarks/research/calibration/clock.json) · 28,879 decisions |
| --- | ---: | ---: |
| Brier score across move labels | 0.54631 → 0.52318 | 0.55916 → 0.54392 |
| Paired 95% interval for that change | [−0.02774, −0.01847] | [−0.01802, −0.01248] |
| Top label correct | 60.70% → 61.84% | 59.58% → 60.40% |
| Ordinary / Tera / switch correct | 83.14% → 84.67% | 83.66% → 84.97% |
| Mean Tera probability | 6.10% → 2.41% | 5.42% → 2.24% |
| Actual Tera frequency | 2.21% | 2.37% |
| Mean switch probability | 25.55% → 16.99% | 24.83% → 16.40% |
| Actual switch frequency | 17.50% | 17.52% |
| Target absent from all worlds | 18 | 23 |

In an independent [inference check](../../../benchmarks/research/calibration/native.json) with 437 local decisions, Python and Rust agreed within 0.00000023 across 28,941 action probabilities in 3,128 hypotheses.

These are probabilities before exploring the tree. Their improvement is evidence for a separate battle test. A forecast closer to the overall Tera rate can still miss the particular turn when an opponent is likely to use Tera.

## Reproduction

Build the [pinned simulator and worker](../../learning.md) at [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) and save the unmodified hybrid executable as `runs/reference`. Reproduce both historical benchmarks using their documented source and store all replays under `runs/fixed` and `runs/clock`. Wall-clock games may diverge when repeated. Build this branch's hybrid worker as well. From this branch's root with the Python environment active, run the following.

```sh
npm run build
node scripts/forecast-corpus.mjs runs/fixed runs/forecast-archive runs/reference 64 896
node scripts/forecast-corpus.mjs runs/clock runs/forecast-clock runs/reference 128 192
python -m unittest discover -s learning -p 'test_forecast.py'
python learning/forecast.py runs/forecast-archive runs/forecast-fit
python learning/forecast.py runs/forecast-clock runs/forecast-extra --evaluate runs/forecast-fit
python learning/check_forecast.py engine/target/release/hybrid runs/forecast-fit/calibration.json
```

Keep the result folders separate. The reader records the source pairs and model and worker digests. It supports `--resume` only with matching inputs. The fitter verifies the example digest and rejects overlapping seed ranges on the second evaluation. The [verification script](../../../learning/check_forecast.py) checks the native priors against Python on separately generated player requests.

A better prediction can still make search weaker by shifting attention away from an unlikely but dangerous move. Changing a default requires fresh seat-swapped Showdown wins under the [release criteria](https://github.com/GavinCouch/pokemon-battle-bot/tree/main/benchmarks/research).
