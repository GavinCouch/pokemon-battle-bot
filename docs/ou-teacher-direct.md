# Does the combined evaluator win with the same clock?

The 8,188-game model **cleared both direct blocks** with scores of 53.700% and 53.400% against the guided player at 50 ms. The [250 ms follow-up](ou-combined-field.md) scored 54.69% on extended teams and 50.39% on mixed teams. The mixed result is inconclusive. A rival adapter failed during the Alakazam comparison. Guided search remains the default.

The [fixed-work development screen](ou-teacher-play.md) identified one eligible evaluator. The training set combined 4,096 original games and 4,092 games from distinct matchups. We kept the first initialization, 271227. None of the other five models could replace it. The newly reserved teams and battle seeds are separate from training, checkpoint selection and the earlier comparisons.

Both players ran on one M3 Ultra with one thread each, eight sampled worlds, the same move policy and the same preview logic. Each received a 50 ms budget per order. The candidate also used the [faster evaluation implementation](https://github.com/GavinCouch/pokemon-battle-bot/pull/47). This test measures the full combination. Changes in search throughput can influence the results.

## Two independent panels

Both seats played every matchup. Each row contains 1,000 pairs. Intervals resample complete pairs 10,000 times with the same prescribed bootstrap. Each raw and adverse lower bound must be strictly above even. A late game is any game where either player exceeded the outer clock. The adverse score charges it as a loss regardless of the actual outcome.

| Panel | Battle seed start | W–L–D | Score and 95% interval | Late games | Adverse score and 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Extended | 280510000 | 1074–926–0 | 53.700% [51.650, 55.750] | 1 | 53.650% [51.600, 55.650] |
| Mixed | 280520000 | 1068–932–0 | 53.400% [51.450, 55.400] | 3 | 53.300% [51.350, 55.300] |

## Clock and state checks

| Panel | Player | Orders | Median ms | p95 ms | Maximum ms | Late orders | Simulations | Game Brier |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | Combined | 97,525 | 48.417 | 48.482 | 51.962 | 1 | 523,998,372 | 0.15338 |
| Extended | Guided | 97,765 | 48.412 | 48.476 | 49.736 | 0 | 637,191,548 | 0.16024 |
| Mixed | Combined | 90,605 | 48.414 | 48.478 | 49.712 | 0 | 493,185,240 | 0.15263 |
| Mixed | Guided | 90,827 | 48.409 | 48.473 | 52.007 | 3 | 596,492,932 | 0.15779 |

Game Brier is mean squared forecast error, averaged within games before combining them. Each player forecasts from the states it reached. The two players can face different decisions.

## How much can the resampling seed matter?

As a separate check, we counted the possible totals over all ordered bootstrap draws of the 1,000 matchup pairs. This removes the sampling noise of using only 10,000 draws. The following 95% percentile intervals remain conditional on the matchups we observed. They do not address selection bias or generalization. The registered comparison above still governs the decision.

| Panel | All resamples | All resamples with late games charged |
| --- | ---: | ---: |
| Extended | 51.700–55.700% | 51.650–55.650% |
| Mixed | 51.400–55.400% | 51.300–55.300% |

The [independent interval check](../test/pair-distribution.ts) counts how many ways to earn each total using the observed frequencies of pair scores. It uses integer arithmetic. Tests compare the result with direct enumeration on small cases and the table above on the full data.

Baseline `d6bee60f6669bc38da39801d438232f429d75fd4`. All 4,000 local games replayed on Showdown `3d8b6ce765e3545403a6f0e69b916681716b59ee` and again on `3d04c821e98f0eb57591433cd517e0a25963319e`. These checks compared 376,722 orders and 1,840,713 events. Neither player needed a fallback or delivered an unavailable choice. Native checks covered both seats. The independent hidden-information probes used the first six pairs and every pair with offset 13 modulo 20.

The [aggregate record](ou-teacher-direct.json) contains paired seat results and the exact team fixture indices. A W, L or D gives the candidate’s result in the first then the reversed seat. Affected offsets begin at zero. Run `npm test` to rebuild scores, clock sensitivities, order counts and the link to the screened checkpoint. To reproduce the design use the [local training guide](ou-teacher.md#run-the-local-study) and the [referee guide](ou-guided-field.md#reproducing-the-referee-test), with the recorded seeds, two swapped seats, 16 workers and the two fixed commands. Keep hardware, time controls and implementation pins together. Use new matchups and repeat every test after a baseline change.

The default and installer remain unchanged. No online games were played. No league count, human ladder rank or comparison to Pokerus follows from these trials.
