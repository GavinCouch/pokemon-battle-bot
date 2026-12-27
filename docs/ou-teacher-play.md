# How much did the training games help the player?

**The screen compares trained evaluators inside the same search.** Each played the unchanged guided player on two fresh sets of 512 matchups. The main question was how to spend a similar amount of simulation work on checked training examples. The deep sample used 2,044 games at 12,288 simulations per searched choice. The wider sample used 4,092 games at 6,144. Total training search cost was 2.305 billion and 2.282 billion simulations, respectively.

The deep model’s score minus the wider model’s score was **−5.52 [−9.47, −1.56] percentage points** on extended teams and **+0.00 [−3.52, +3.52]** on mixed teams. The intervals compare the same fixtures and seats in 10,000 bootstrap samples of whole pairs.

## Scores against the same opponent

All rows below used 3,072 simulations at every nonforced battle choice. Both seats used the same search binary, policy, team preview, eight sampled worlds and one CPU thread. Identical policies split every control pair. The columns report wins, losses, draws and mean points per game with paired 95% intervals. A draw earns half a point.

| Training source | Extended W–L–D | Extended score | Mixed W–L–D | Mixed score |
| --- | ---: | ---: | ---: | ---: |
| Guided against itself | 512–512–0 | 50.00% [50.00, 50.00] | 512–512–0 | 50.00% [50.00, 50.00] |
| Earlier outcome model | 544–480–0 | 53.12% [50.29, 55.96] | 552–472–0 | 53.91% [51.17, 56.64] |
| Ordinary, common matchups | 555–469–0 | 54.20% [51.56, 56.84] | 542–482–0 | 52.93% [50.39, 55.47] |
| Ordinary, wider sample | 578–445–1 | 56.49% [53.66, 59.28] | 530–494–0 | 51.76% [49.02, 54.49] |
| Deep, common matchups | 522–502–0 | 50.98% [48.14, 53.71] | 530–494–0 | 51.76% [49.02, 54.49] |
| Deep common and ordinary remainder | 543–481–0 | 53.03% [50.20, 55.76] | 548–476–0 | 53.52% [50.78, 56.25] |
| Refit of original training set | 563–461–0 | 54.98% [52.34, 57.71] | 518–506–0 | 50.59% [47.85, 53.42] |
| Combined, distinct matchups | 573–451–0 | 55.96% [53.22, 58.69] | 540–484–0 | 52.73% [50.00, 55.47] |

The two original 4,096-game entries share training games. The earlier outcome model came from the first training study. The refit used the same training procedure and seed convention as the depth experiment. Each depth condition used the first of its three prespecified initializations, 271227, for play. These intervals reflect matchup uncertainty for the chosen weights. Variation across training seeds is a separate uncertainty.

## How often the result changed

Switching from wider training to deeper training changed the points on many individual games. On extended teams, 174 improved, 230 worsened and 620 stayed the same. On mixed teams, 179 improved, 179 worsened and 666 stayed the same. The comparison holds test lineups, opening decisions, battle seeds, seat order and opponent constant. Trajectories can diverge and consume random events differently.

| Matched changes in percentage points | Extended | Mixed |
| --- | ---: | ---: |
| Deep minus wide at similar teacher cost | −5.52 [−9.47, −1.56] | +0.00 [−3.52, +3.52] |
| Deep minus ordinary on the same matchups | −3.22 [−6.84, +0.39] | −1.17 [−4.59, +2.25] |
| Extra ordinary matchups | +2.29 [−1.27, +5.81] | −1.17 [−4.69, +2.25] |
| More search on half the matchups | −3.47 [−7.23, +0.29] | +1.76 [−1.86, +5.27] |
| Extra ordinary matchups alongside deep games | +2.05 [−1.86, +5.86] | +1.76 [−1.86, +5.37] |
| Combined minus refit | +0.98 [−2.73, +4.59] | +2.15 [−1.56, +5.66] |
| Combined minus hybrid | +2.93 [−0.78, +6.64] | −0.78 [−4.39, +2.73] |
| Combined minus earlier outcome model | +2.83 [−0.88, +6.64] | −1.17 [−4.79, +2.25] |

Only the first comparison was primary. The other comparisons share a control and fixtures. They are exploratory, with no multiple-comparison adjustment. An interval containing zero leaves the direction unresolved.

## Did extra search itself win more often?

A separate diagnostic gave the unchanged guided player 12,288 simulations against 6,144. This deliberately unequal test compared the two teachers. It cannot qualify a model, demonstrate speed or establish strength with equal resources.

| Budget comparison | Extended W–L–D | Extended score | Mixed W–L–D | Mixed score |
| --- | ---: | ---: | ---: | ---: |
| 12,288 against 6,144 | 552–472–0 | 53.91% [51.27, 56.64] | 527–497–0 | 51.46% [48.93, 54.00] |

## Generalization and stopping

We selected the lowest game-averaged Brier score on the original 512-game validation split separately for each training seed. Lower is better. The increase by epoch 24 is the average deterioration from that selected checkpoint. The separate 767-game [forecast check](ou-teacher.md#does-extra-search-make-better-training-data) used all three selected fits per condition.

| Training source | Selected epochs | Selected validation | Increase by epoch 24 | Separate forecast check |
| --- | ---: | ---: | ---: | ---: |
| Ordinary, common matchups | 1, 1, 1 | 0.15228 | 0.02485 | 0.15910 |
| Ordinary, wider sample | 3, 2, 3 | 0.15189 | 0.00921 | 0.15734 |
| Deep, common matchups | 2, 2, 1 | 0.15049 | 0.02004 | 0.15836 |
| Deep common and ordinary remainder | 2, 4, 3 | 0.15059 | 0.00753 | 0.15720 |
| Refit of original training set | 4, 3, 4 | 0.14935 | 0.00836 | 0.15772 |
| Combined, distinct matchups | 5, 6, 5 | 0.14861 | 0.00188 | 0.15579 |

## Validation and limits

The first eligibility check stopped before producing a verdict. It compared two different path strings for the same model. We retained that failed check, verified both command lines against the resolved file, inode and SHA-256, and reran the evaluator with the literal path from the recorded commands. Only the path spelling changed. Model selection, scores, exclusions, clocks and the decision rule stayed fixed.

A local file search briefly used a CPU core during the earlier outcome model’s mixed panel. We excluded that run from speed measurements and repeated all 512 pairs in isolation. All 89,590 decisions and 436,987 events matched apart from elapsed time. Both runs used the same 264,050,688 simulations. The repeat contributes no extra sample. Its trace digest is `0302a60c26bb0ca5489c83ae6eea37cb60018aa6bcf4f7fc0ba1229c2959f33d`.

All 18,432 local game records passed replay checks. Both-seat audits covered 1,640,194 battle requests plus both previews in every game. There were no fallbacks or unavailable orders. A one-second safety guard recorded 0 late orders in 0 games. The pessimistic comparison assigns a loss for any affected challenger game and a win for any affected comparator game. For deep minus wide this gave −5.52 [−9.47, −1.56] points on extended teams and +0.00 [−3.52, +3.52] on mixed teams.

The combined evaluator **passed** the development rule for another independent clocked test. We chose that single hypothesis before play. Its score had to exceed 50% on both panels even with timing charges, avoid a clear matched loss against the earlier outcome model on either, and avoid a negative mean matched change across panels both before and after charges. No other model could take its place. This rule only controls whether to run a fresh comparison.

These are local development results on an M3 Ultra with 16 concurrent games and no competing research jobs. Zero games count toward the training league. No default changed. The [aggregate record](ou-teacher-play.json) stores ordered seat outcomes, exceptions, input digests, simulation work, forecast error on the states actually reached, and all contrasts. The [independent tests](../test/teacher-play.test.ts) reconstruct both the score and the comparison interval for every arm. No raw games, player accounts or weights are required to recalculate them.

For a new experiment, follow the [teacher training instructions](ou-teacher.md#run-the-local-study). Each selected evaluator replaces the value argument only. Use the published fixture indices and battle seeds for reproduction, keeping both roles and every result. Use unseen fixtures for any new claim. The fixed-work comparisons cannot replace equal-clock qualification, outside opponents or testing after a simulator or baseline change. Neither a human ladder rank nor a result against Pokerus follows from this screen.

The [fresh comparison at 50 ms](ou-teacher-direct.md) tests that one candidate against the guided player. It cleared both direct blocks.

## Replaying the same decisions on two Showdown revisions

All 18,432 games replayed identically on the two pinned builds. We checked 1,677,058 player orders and 8,186,939 battle messages. For each request, the exposed state, side, legal choices and their order had to agree before passing the recorded simultaneous choices to both simulators. Both returned the stored battle, including the terminal result, with only the revision label changed. No order was rejected. These [verification totals](ou-teacher-parity.json) refer to the same games.

* Original simulator — `3d8b6ce765e3545403a6f0e69b916681716b59ee`
* Comparison simulator — `3d04c821e98f0eb57591433cd517e0a25963319e`

This check covers the paths taken in these games. It gives no guarantee for unvisited mechanics and predicts no additional wins.
