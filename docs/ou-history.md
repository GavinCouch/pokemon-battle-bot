# Do the last few turns help predict a skilled opponent?

The clearest signal concerned **switches**. Knowing the most recent visible choice of each player improved both measures of switch prediction compared with using the current board alone. Keeping a longer history gave no clear extra benefit. The separate test for predicting which move accompanies Tera also fell short. Both experiments stay offline.

The subsequent [switch transfer check](ou-switch-transfer.md) found no reliable improvement in the small group that remained after excluding prior accounts and lineups.

## What a prediction means

These are follow-ups on the same [development sample](ou-forecast.md). Both pregame ratings were at least 1800. We trained on 78,769 screened choices from 1,415 battles and evaluated 8,448 choices from 144 later battles. We reused the original five training folds and three seeds. The closed replay groups stayed closed. Uploaded battles and unambiguous visible actions are a selected sample. An action that a player took can be a mistake.

The [aggregate comparisons](ou-history.json) report changes in loss. Negative values favor the first method. We average within battle, then across initializations and resample the same whole battles 10,000 times. The intervals describe variation across battles in this development sample. Repeated experiments and subgroup comparisons limit how far the results generalize. No game here qualifies as a league completion or as evidence of a higher win rate.

## Reading earlier choices

We used the calibrated forecast as the starting point. Three small models predict changes in the odds of switching, spending Tera when staying, and playing a known move. They share the same output design and training schedule. The simplest uses current context. The next encodes one earlier resolved observation for each side. The recurrent model updates a separate gated recurrent unit state for each player. It can retain earlier events. All three start with zero corrections and train for ten epochs with equal total weight per battle.

Each model reads the current public board. Only a later turn may use an action, its public move attributes and how surprising it was. This rule applies to both sides, even if one action resolves first. An unavailable label cannot become an observed action. An independent chronological replay matched the batched calculation within 0.000001 on all 8,448 positions for each of the nine fits. A second local training run reproduced the tensors and evaluation scores.

| Comparison on full orders | Change in log loss and paired 95% interval | Change in Brier loss and paired 95% interval |
| --- | ---: | ---: |
| Recurrent vs calibrated | −0.00485 [−0.00688, −0.00282] | −0.00060 [−0.00134, +0.00011] |
| Recurrent vs context | −0.00360 [−0.00555, −0.00165] | −0.00051 [−0.00124, +0.00020] |
| Recurrent vs last observations | −0.00028 [−0.00151, +0.00096] | −0.00003 [−0.00049, +0.00043] |

We required both loss intervals below zero against both the calibrated and context controls, with no clear regression on an individual task. A claim about longer memory also required beating the previous-observation control. The Brier intervals include zero. Swapping the two memories or clearing both during evaluation hurt the recurrent model on both scores. That shows it uses the histories. It does not establish that the extra depth pays off.

On the separate binary switch task, last observations versus context reduced log loss by 0.00276 [0.00152, 0.00403] and Brier loss by 0.00081 [0.00032, 0.00131]. This suggests testing an isolated switch predictor with both players' recent actions before adding recurrent state to the engine.

## Are some moves more likely on Tera turns?

The previous forecast assigned the same relative move probabilities to ordinary and Tera orders. We fitted a regularized correction from 38,720 eligible move choices, including 1,964 Tera uses. It considers public move properties, types, reveals and the last shown move. It changes how Tera probability is distributed across moves while preserving the chance of each move, any switch and Tera overall. The largest measured discrepancy in the Tera marginal was below 0.000000000000004.

Across all development decisions, log loss changed by −0.00056 [−0.00210, +0.00108] and Brier loss by +0.00012 [−0.00009, +0.00033]. Both intervals include zero. Brier loss improved when looking only at the 192 actual Tera turns. The player has to decide before learning whether the opponent uses Tera. Selecting only those turns cannot justify using the correction during a battle. No evaluated choice used Tera Blast. Its separate effect is unmeasured.

## Reproduce locally

Use the same authorized local data and complete the [forecast steps](ou-forecast.md#local-reproduction) first. Keep the original calibration, vocabulary, tokens, training folds and CPU controls unchanged. These commands write new private study directories.

```sh
umask 077
input=("$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/bases.json")
paths=("$STUDY/cross" "$STUDY/cpu" "$STUDY/calibration")
for step in fit evaluate
do
  python3 learning/study_memory.py "$step" "${input[@]}" "${paths[@]}" "$STUDY/history"
  python3 learning/evaluate_tera_choices.py "$step" "${input[@]}" "$STUDY/tokens.json" "${paths[@]}" "$STUDY/joint"
done
python3 -m unittest discover -s learning -p 'test_*.py'
```

Compare the local reports with the aggregate evidence. Serialization can change file hashes even when the learned tensors agree. The study uses neither the online companion nor the transferred training checkpoint.
