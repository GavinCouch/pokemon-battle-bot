# When an opponent keeps attacking

The optional `--habits` setting asks whether the opponent tends to repeat attacks. It helped against a bot that always picks the strongest move by base power. Against a more flexible opponent the result was inconclusive. Leave it off for general play.

## What changed in full games

Both versions used the same 1,000 seat-swapped team pairs per opponent, eight stratified samples, 1,024 simulations, a single CPU thread and [the packaged models](../../../models/random/). Each version ran against the same deterministic opponent configuration on both seats. The initial seeds were 52200000 and 52202000. Each of the 8,000 games finished with a winner, replayed successfully and had zero fallback decisions. The time target was a soft 100 ms. The simulation count determines the work.

| Opponent | Baseline wins | With detector | Change in win rate | Paired 95% interval for change |
| --- | ---: | ---: | ---: | ---: |
| [MaxBasePowerPlayer](power/change.json) | [1,989](power/base/) | [1,999](power/trial/) | +0.50 pp | +0.20 to +0.85 pp |
| [SimpleHeuristicsPlayer](simple/change.json) | [1,950](simple/base/) | [1,956](simple/trial/) | +0.30 pp | −0.25 to +0.85 pp |

Each win count is out of 2,000. The intervals use 10,000 bootstrap resamples of whole team pairs, preserving both versions and both seats within each pair. Against MaxBasePowerPlayer, 11 losses became wins and one win became a loss. Against SimpleHeuristicsPlayer, 19 losses became wins and 13 wins became losses. The two original [fixed-work benchmarks](../fixed/) used different seeds.

## When the assumption holds

The [detector](../../../engine/src/search/habits.rs) scans only public events from this game. It needs at least five damaging move attempts. A repeated move adds evidence. A switch, Tera, status move or change of attack generally removes evidence. The resulting weight assigns zero to seven of eight hypothetical teams to a simple response. In those simulations the opponent repeats an attack when possible and otherwise prefers high base power. At least one sample retains the normal search. The weights are heuristic.

We checked the signal on earlier games by comparing it to the other player's actual choice **after** predicting. Each row covers 2,000 games. The rightmost column counts non-Tera repetitions among flagged decisions where the previous attack was still available. Forced replacement decisions are excluded.

| Opponent | Games flagged | Decisions flagged / examined | Same attack / available |
| --- | ---: | ---: | ---: |
| [MaxBasePowerPlayer](observations/power.json) | 1,906 | 19,566 / 33,083 | 13,036 / 13,049 |
| [SimpleHeuristicsPlayer](observations/simple.json) | 1,130 | 9,786 / 37,371 | 5,664 / 6,775 |
| [Immediate damage](observations/damage.json) | 754 | 5,606 / 33,979 | 3,464 / 3,978 |
| [Foul Play](observations/foul.json) | 132 | 597 / 59,883 | 321 / 456 |
| [Search](observations/search.json) | 117 | 645 / 64,542 | 405 / 529 |
| [Showdown Brain](observations/brain.json) | 10 | 59 / 41,589 | 35 / 45 |
| [Random](observations/random.json) | 0 | 0 / 36,005 | — |

Against Foul Play the assumption would miss 135 of 456 such decisions. A strategic opponent holding a Choice item can look predictable until a switch. No test here establishes a benefit against search players.

## Repeat the comparison

Use the [fixed-work command](../fixed/#repeat-a-run) with `--workers 1`, the corresponding seed above and the [poke-env adapter](../../../bench/). Run once for `runs/base` and once for `runs/trial`, adding `"--habits"` to the guided command array only in the trial. Use a new output directory for each opponent.

```sh
node scripts/compare-runs.mjs runs/base runs/trial
node scripts/score-habits.mjs runs/base
```

The second command scores the detector on saved decisions. To replicate the table of prior observations, use the corresponding original game logs instead.
