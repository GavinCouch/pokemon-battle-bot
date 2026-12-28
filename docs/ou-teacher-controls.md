# Do better openings or a different search schedule help?

**Neither change improved play consistently.** The player trained on recorded opening choices lost ground in the extended pool. Allocating equal work to every action also hurt both pools. These ablations leave the normal search and training recipe intact.

Every player faced the same guided opponent. An arm used 512 new matchups in each pool, with both seats and the same initial rolls for all arms in its study. The mirror gave each edition exactly half the points in every two-game pair. All players chose their own preview order, which agreed across versions on every compared opening. The contrast holds the lineup and actual opening fixed.

A searched choice used 3,072 simulations and eight sampled opponent teams. There were 16 simultaneous local matches and one thread per player. The 1,000 ms ceiling was a safety check. This is a fixed-work development screen. It does not replace the [timed qualification design](ou-teacher-direct.md).

## Opening choices in training

We kept each player’s observed lead and species lineup from an existing high-rated training sample, then built hypothetical legal sets. Both public pregame ratings were at least 1,800. The simulator supplied the later moves and results. No unseen human choices were copied or inferred as labels.

The recorded-leads and teacher-leads fits share the same opening teams, background games, evaluator architecture, starting seed and training budget. The comparison changes only who chose the initial leads for the new training games. Another arm uses as many extra ordinary matchups. These fits predict eventual outcomes. The previous fit and guided incumbent are controls.

| Fit or schedule | Extended score and 95% interval | Mixed score and 95% interval |
| --- | ---: | ---: |
| Control mirror | 50.00% [50.00, 50.00] | 50.00% [50.00, 50.00] |
| Original 4,096 | 53.42% [50.78, 56.15] | 55.18% [52.54, 57.81] |
| More ordinary games | 53.12% [50.29, 55.86] | 52.93% [50.29, 55.47] |
| Teacher leads | 55.57% [52.83, 58.30] | 52.25% [49.51, 54.98] |
| Recorded leads | 51.66% [48.83, 54.39] | 54.39% [51.76, 57.23] |

| Paired difference | Pool | Points and 95% interval | Adverse points and interval |
| --- | ---: | ---: | ---: |
| Recorded leads minus teacher leads | extended | −3.91 [−7.52, −0.39] | −3.91 [−7.52, −0.39] |
| Recorded leads minus teacher leads | mixed | +2.15 [−1.17, +5.57] | +2.15 [−1.17, +5.57] |

[All arms, seat scores and paired comparisons](ou-curriculum-screen.json) cover 10,240 games, 938,702 orders and 4,591,275 public events. Every order met the ceiling.

## Spending the same search budget

Three arms use the same 8,188-game evaluator. Guided allocates simulations with the normal search. Uniform revisits every option in turn. Halving starts with all legal actions and spends progressively more visits on the better-scoring half, resetting to reconsider the full menu. Deeper choices, reply selection and final ranking remain the same.

The schedule borrows from [Anytime Sequential Halving](https://arxiv.org/abs/2411.07171). Here the sampled opponent and changing continuations make the returns dependent. The experiment provides no theoretical guarantee about these trees.

| Fit or schedule | Extended score and 95% interval | Mixed score and 95% interval |
| --- | ---: | ---: |
| Control mirror | 50.00% [50.00, 50.00] | 50.00% [50.00, 50.00] |
| Guided | 55.47% [52.64, 58.20] | 53.61% [50.88, 56.35] |
| Uniform | 46.19% [43.46, 48.83] | 45.65% [43.02, 48.34] |
| Halving | 52.34% [49.71, 55.08] | 52.73% [49.80, 55.66] |

| Paired difference | Pool | Points and 95% interval | Adverse points and interval |
| --- | ---: | ---: | ---: |
| Halving minus guided | extended | −3.12 [−6.84, +0.59] | −3.52 [−7.13, +0.20] |
| Halving minus guided | mixed | −0.88 [−4.69, +3.03] | −0.88 [−4.69, +3.03] |
| Uniform minus guided | extended | −9.28 [−13.09, −5.47] | −9.67 [−13.48, −5.86] |
| Uniform minus guided | mixed | −7.96 [−11.52, −4.30] | −7.96 [−11.52, −4.30] |

[All arms, seat scores and paired comparisons](ou-root-evidence-screen.json) cover 8,192 games, 755,931 orders and 3,696,321 public events. Five extended-pool games in the guided arm had a late order. The adverse comparison charges every affected game to the guided arm when it is the candidate and awards it to guided play when it is the control.

## How to read the checks

Each interval uses 10,000 whole-matchup bootstrap draws, preserving both seats across arms. A win earns one point and a tie earns half. Changes are percentage points. For X minus Y, the adverse check gives X zero on any of its games with a late order and Y one on any of its own games with a late order. Each arm keeps the scores of its other games. An interval containing zero leaves the direction of change open. The extra comparisons are exploratory.

Every saved game was checked under both simulator pins used in the [direct trial](ou-teacher-direct.md). Both seats passed legal order, player-state and perspective checks. No fallback or rejected order occurred. The checks include hashes, ordered results, timing exceptions, work per seat and coverage. Run the repository build and then `node --test dist/test/teacher-controls.test.js` to recompute the paired intervals. Aggregate checks do not recreate the source games or weights. No game here counts toward league progress.
