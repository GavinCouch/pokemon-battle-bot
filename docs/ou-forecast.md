# Predicting a switch, Tera or a previously shown move

The player facing an unrevealed set has two different questions. How likely is the opponent to repeat a move? If it chooses something new, which move will it use? A model that learns only the second part can still overreact to an apparent surprise.

On 144 later high-rated development games, calibrating the action probabilities reduced log loss by **0.00529** and Brier loss by **0.00241** relative to the frozen move-pool forecaster. Lower scores are better. We could not isolate a reliable additional gain on both measures from learning this individual opponent's tendencies during the battle. These measurements concern forecasts. The playing default is unchanged.

[History and Tera controls](ou-history.md) examine whether a longer memory helps and which moves accompany Tera.

## What qualified

Use the [corrected public decision stream](ou-expert.md) with pregame ratings of at least 1800 on **both** sides. The 1,415 training games have 78,769 retained choices. Each of the 144 later games has the same weight in the evaluation, covering 8,448 usable decisions. The same development set has helped evaluate earlier ideas, so the comparison is exploratory. The held-out replay groups stayed closed for this work.

A network can appear confident about battles it memorized. Split training into five groups of 283 battles each. For every group, train the starting predictor on the other groups after removing any game sharing either unordered team preview with the target group. This leaves 865, 902, 886, 893 and 925 games respectively. Generate the predictions for calibration from those five separate models. Each game contributes to only one prediction group. The final base predictors can use the whole training set after this preparation.

The corrections address three events from public information. First estimate the probability of a voluntary switch with an available reserve. Among decisions to use a move, estimate spending Tera where available and choosing an already revealed move where both groups are possible. Preserve the proportions among moves in each group and the destination distribution for switches. No opponent request is needed. A prediction for a turn precedes the update from that turn's visible action.

## What changed

We compared one global intercept and slope correction, a correction using public context and the same context correction with a temporary record of this player's behavior. The last method begins as a symmetric mixture of five small adjustments. Earlier eligible observations shift that mixture, with no persistence across battles. A negative control uses the other player's earlier choices instead. At evaluation time all trained weights stay fixed.

| Prediction | Log loss | Brier loss |
| --- | ---: | ---: |
| Original move-pool model | 1.957876 | 0.750633 |
| Global correction | 1.958521 | 0.749927 |
| Public context | 1.953792 | 0.748592 |
| Context and same player's history | 1.952586 | 0.748224 |
| Context and other player's history | 1.954571 | 0.748895 |

The [aggregate results](ou-forecast.json) include every comparison, timing repeat and export check. We averaged the paired differences across three fixed training seeds before resampling whole games. The primary comparison of context and same-player history against the original has a 95% interval of −0.00953 to −0.00123 for log loss and −0.00373 to −0.00115 for Brier loss. Adding history to context alone improved log loss by a further 0.00121. Its Brier interval included zero. A better forecast of a human move does not guarantee better action selection against a search bot or a person.

## What runs in the engine

The optional native predictor stores the previous probabilities for identical public inputs. Each earlier decision still has to match its exact features, seat and position within the supplied prefix. The engine recomputes the posterior in order. The cache contains no inferred answer for a future turn. It has no role in search without the experimental forecaster.

The development check tested all 8,448 positions for each of three seeds and three variants. All nine native exports agreed on their highest-scoring choice with the matching Python model. The largest probability difference was below 0.00000047.

In a separate M3 Ultra timing check, replaying a fixed set of 24 local games from both sides took 32.20 seconds without reuse and 20.15 seconds with reuse across six alternating repetitions. Each pass included 2,376 requests, of which 2,030 supported the forecaster. Identical responses and work at 144 simulations, three sampled teams and one CPU thread gave 443 versus 708 requests per second. The 59.85% gain applies to this repeated history workload. The 95% range of 59.24% to 60.46% reflects timing variation over those six repetitions. It says nothing about new opponents, winning games, full matches per second or league training. Startup, fixture construction and two warmups were excluded.

## Local reproduction

Prepare the development-only stream, vocabulary, token names and move pools as described in [the replay study](ou-expert.md#reproduce-the-prior-comparisons). Use fresh private output directories and the pinned software. The CPU study uses seeds 279005, 279006 and 279007. It does not download replays. The following commands use a shell with arrays.

```sh
umask 077
bin="${CARGO_TARGET_DIR:-engine/target}/release"
input=("$STUDY/development.bin" "$STUDY/vocabulary.json")
node scripts/ou-base-species.mjs "$STUDY/tokens.json" "$STUDY/bases.json"
python3 learning/expert_support.py "${input[@]}" "$STUDY/pools.json" "$bin/expert_check" "$STUDY/cpu" --device cpu
python3 learning/prepare_forecast.py "${input[@]}" "$STUDY/bases.json" "$STUDY/pools.json" "$STUDY/cross"
for step in fit score
do
  python3 learning/score_responses.py "$step" "${input[@]}" "$STUDY/bases.json" "$STUDY/cross" "$STUDY/cpu" "$STUDY/calibration"
done
python3 learning/export_response.py "${input[@]}" "$STUDY/cpu" "$STUDY/calibration" "$bin/expert_check" "$STUDY/native"
```

An experimental local player can append `--expert` with the path to a matching `context-279005.safetensors` or `online-279005.safetensors` file and `--expert-rival 0.72` to its guided command. The two files isolate the effect of history. Record the frequency with which the forecaster has usable support in the actual sampled worlds. No public weights or raw replay logs are required to run the unit tests.
