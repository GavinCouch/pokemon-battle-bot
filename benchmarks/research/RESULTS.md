# Gen 9 OU results against the reference player

Each player comparison uses 1,000 local Showdown matchups with both seats played on each. Draws count as half. The interval resamples entire matchups. A positive result requires the lower end of the paired 95% interval to exceed 50%. A second independent win and a regression review are required before release. All intervals and two-sided sign-flip probabilities are individual estimates. Testing many candidates creates opportunities for false positives.

Seat columns give the difference from an even score in percentage points. The minimum is the smallest remaining difference when omitting each successive block of 100 pairs in turn. Check the linked records for precision beyond the rounded values.

## Play with the same teams

| Experiment | W–L–D | Score % | 95% interval | Seat 1 | Seat 2 | Minimum | Sign-flip p | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [attention](screen/attention.json) | 970–1030–0 | 48.50 | [46.45, 50.55] | +0.70 | -3.70 | -2.11 | 0.170 | inconclusive |
| [puct](screen/puct.json) | 1060–940–0 | 53.00 | [51.00, 54.95] | +3.30 | +2.70 | +2.61 | 0.00377 | positive |
| [mix](screen/mix.json) | 1079–921–0 | 53.95 | [51.95, 55.85] | +1.80 | +6.10 | +3.39 | 0.0000898 | positive |
| [information](screen/information.json) | 1093–907–0 | 54.65 | [52.65, 56.60] | +4.10 | +5.20 | +3.89 | 0.00000579 | positive |
| [behavior](screen/behavior.json) | 1044–956–0 | 52.20 | [50.20, 54.15] | +0.80 | +3.60 | +1.50 | 0.0327 | positive |
| [population](screen/population.json) | 993–1007–0 | 49.65 | [47.60, 51.70] | -0.70 | 0.00 | -0.83 | 0.774 | inconclusive |
| [cfr](screen/cfr.json) | 963–1037–0 | 48.15 | [46.20, 50.10] | -3.20 | -0.50 | -2.72 | 0.0721 | inconclusive |
| [ending](screen/ending.json) | 966–1034–0 | 48.30 | [46.30, 50.30] | -1.20 | -2.20 | -2.39 | 0.109 | inconclusive |
| [dynamics](screen/dynamics.json) | 1008–992–0 | 50.40 | [48.40, 52.45] | -1.50 | +2.30 | -0.11 | 0.735 | inconclusive |
| [focus](screen/focus.json) | 1250–750–0 | 62.50 | [60.55, 64.50] | +12.20 | +12.80 | +11.72 | 1.73e-32 | positive |
| [diverse](screen/diverse.json) | 1006–994–0 | 50.30 | [48.20, 52.30] | -0.90 | +1.50 | -0.17 | 0.812 | inconclusive |
| [tera](screen/tera.json) | 949–1051–0 | 47.45 | [45.40, 49.50] | -3.10 | -2.00 | -3.22 | 0.0169 | negative |
| [spreads](screen/spreads.json) | 1007–993–0 | 50.35 | [48.35, 52.35] | +1.30 | -0.60 | -0.17 | 0.769 | inconclusive |
| [continuation](extra/continuation.json) | 1008–992–0 | 50.40 | [48.35, 52.40] | -2.40 | +3.20 | +0.06 | 0.735 | inconclusive |

The [spread-inference state audit](https://github.com/GavinCouch/pokemon-battle-bot/tree/c5209d7/benchmarks/research/traps) first failed on turn five of seed 92014760. The published native check is a recheck with a corrected trap source. The archived battles retain the original players and outcomes.

## Team selection with a fixed player

The same pilot used both lineups against matched opponents. All differences are evolved minus selected in percentage points. Each resampled group keeps the same four games together.

| Experiment | Selected % | Evolved % | Change | 95% interval | Seat 1 | Seat 2 | Minimum | Sign-flip p | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [teams](screen/teams.json) | 46.20 | 61.75 | +15.55 | [12.25, 18.85] | +14.40 | +16.70 | +14.44 | 1.69e-19 | positive |

## Timing and corrections

Each entry gives candidate / reference. Times are milliseconds per decision on the shared CPU. Overruns are decisions longer than the soft allowance. Corrections count Showdown requests that revealed an unavailable option and were resolved. Fallbacks count choices where the intended engine could not supply an answer.

| Trial | Opponent revision | First seed | Budget | Median | 95th percentile | Overruns | Fallbacks | Corrections |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [attention](screen/attention/) | a166b85 | 92001000 | 50 | 64.12 / 62.985 | 175.869 / 171.124 | 70141 / 69776 | 0 / 0 | 0 |
| [puct](screen/puct/) | a166b85 | 92002000 | 50 | 63.776 / 62.803 | 175.272 / 171.492 | 71517 / 71646 | 0 / 0 | 0 |
| [mix](screen/mix/) | a166b85 | 92003000 | 50 | 63.696 / 62.93 | 176.475 / 172.813 | 71140 / 71209 | 0 / 0 | 0 |
| [information](screen/information/) | a166b85 | 92004000 | 50 | 64.348 / 63.028 | 177.605 / 171.362 | 70156 / 70104 | 0 / 0 | 0 |
| [behavior](screen/behavior/) | a166b85 | 92005000 | 50 | 63.591 / 63.013 | 174.82 / 170.546 | 69816 / 70023 | 0 / 0 | 0 |
| [population](screen/population/) | a166b85 | 92006000 | 50 | 63.009 / 63.13 | 170.002 / 170.613 | 69613 / 69810 | 0 / 0 | 0 |
| [cfr](screen/cfr/) | a166b85 | 92007000 | 50 | 64.438 / 62.981 | 178.904 / 171.41 | 71197 / 70645 | 0 / 0 | 0 |
| [ending](screen/ending/) | a166b85 | 92008000 | 50 | 64.008 / 62.792 | 175.446 / 171.144 | 68673 / 68405 | 0 / 0 | 0 |
| [teams selected](screen/teams-selected/) | a166b85 | 92009000 | 50 | 63.146 / 62.85 | 173.071 / 170.194 | 68905 / 67664 | 0 / 0 | 0 |
| [teams evolved](screen/teams-evolved/) | a166b85 | 92009000 | 50 | 62.397 / 62.537 | 173.16 / 176.287 | 44689 / 46604 | 0 / 0 | 0 |
| [dynamics](screen/dynamics/) | a166b85 | 92010000 | 50 | 63.871 / 62.928 | 177.566 / 171.302 | 68246 / 68103 | 0 / 0 | 0 |
| [focus](screen/focus/) | a166b85 | 92011000 | 50 | 63.125 / 63.005 | 171.521 / 171.401 | 72616 / 73709 | 0 / 0 | 0 |
| [diverse](screen/diverse/) | a166b85 | 92012000 | 50 | 63.192 / 63.204 | 172.264 / 170.476 | 69750 / 69866 | 0 / 0 | 0 |
| [tera](screen/tera/) | a166b85 | 92013000 | 50 | 63.867 / 62.993 | 175.583 / 171.098 | 69369 / 69238 | 0 / 0 | 0 |
| [spreads](screen/spreads/) | a166b85 | 92014000 | 50 | 64.008 / 63.095 | 176.258 / 171.287 | 71296 / 71058 | 0 / 0 | 0 |
| [continuation](extra/continuation/) | a166b85 | 92016000 | 50 | 62.673 / 61.651 | 157.339 / 153.084 | 69257 / 68978 | 0 / 0 | 0 |

## Awaiting verified results

puct repeat, mix repeat, information repeat, behavior repeat, teams repeat, focus repeat, rosters, spend, response, paired, evaluator, league, forecast, rotation, adaptive, risk, binding, league4096, ladder, committee, focus-vs-mix, focus-vs-puct, mix-vs-puct.

Rebuild the table with `npm run build` followed by `node dist/src/study-report.js`. The [protocol](README.md) describes the evidence required for each run and the separate review before release.
