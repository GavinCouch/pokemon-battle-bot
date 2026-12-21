# Gen 9 OU audit, December 21, 2026

## What changed in evaluation

The default player is unchanged. The two fresh local comparisons used the exact same teams and seeds in both legs, switched player seats and gave each player one search thread, eight worlds and a soft 50 ms per choice on one M3 Ultra. Five matchup workers ran per block. The opponent was [58d10e4](https://github.com/GavinCouch/pokemon-battle-bot/tree/58d10e4). The candidate added the [trap correction](https://github.com/GavinCouch/pokemon-battle-bot/pull/32) and enabled focused replies with the same policy and value weights. Both used the standard OU flags, stratified sampling and reply weight 0.72.

| First seed | W–L–D | Score | Paired 95% interval | Candidate / reference p95 | Public events |
| --- | --- | ---: | --- | --- | ---: |
| [110010000](../benchmarks/research/retest-20261221/main-a.json) | 1,113–886–1 | 55.675% | 53.65–57.70% | 54.831 / 54.787 ms | 902,153 |
| [111010000](../benchmarks/research/retest-20261221/main-b.json) | 1,095–905–0 | 54.75% | 52.85–56.60% | 54.778 / 54.792 ms | 884,425 |

The [report generator](../scripts/results.mjs) reads the two-letter outcomes in order, 25 matchups per line. The first letter gives the candidate result as P1 and the second as P2. W, D and L score 1, ½ and 0. It checks the counts, paired bootstrap with 10,000 draws, both seat effects and the smallest effect after omitting a consecutive tenth. The raw games and traces stay local. Scores apply to these builds on these fixtures under shared load.

- Both 1,000-pair blocks used the extended pool. The seeds were disjoint from the recorded experiment ranges. No exact team repeated in the new draws or matched the 26,810 distinct full team fingerprints checked across six training and evaluation pools. The same six species could recur with different sets, including 69 and 59 overlaps with those pools. This tests unfamiliar combinations within the same generator.
- Showdown verified all 4,000 replays. The second simulator matched every public event. There were no rejected orders or fallbacks. The corrected reconstruction checked 90,112 / 90,555 and 87,870 / 88,426 requests on the two sides, respectively. The original main checker failed on the second leg of seed 110010596. At turn 14, a fainted Heatran had been replaced by Dragapult. Latios was offered switches 2, 4 and 5 that main omitted. The original move and result remain in the record. The other block passed with both checkers.
- Both seats favored the combined change. Omitting each consecutive 100-pair group left at least +5.25 and +4.00 percentage points. Four pairs in the first block and one in the second had identical input streams across different player assignments. Removing those pairs and the state failure leaves 995 and 999 matchups scoring 55.70% and 54.75%. This sensitivity check cannot replace two clean 1,000-pair tests.
- For a post hoc stress check, at least one team carried same-type Ground, Fighting and Fairy attacks in 182 and 208 matchups. Candidate scores there were 58.65% and 54.57%. The other matchups scored 55.01% and 54.80%. The per-decision Brier scores were 0.16706 and 0.16549. In the first block, decisions with a mean estimate of 54.756% in the 50–60% band won 60.718%. Decisions within a game are correlated. Displayed estimates remain uncertain.
- A separate 128-pair correction-only test scored 139–117 with a 49.61–58.98% interval. The two large comparisons measure the combination. Require independent comparisons with the corrected state on both sides before attributing a gain to focused search. Repeat against any changed baseline.

## Earlier experiments

An earlier focused player won 1,250–750 and 1,212–788. Seed 93011322, turn 10, exposed the same source-identity issue. Salt Cure knocked out Heatran after Magma Storm. The old sampler assigned the trap to the replacement, hiding five switches for Garganacl. The corrected checker restored those options on both sides and still disallowed switches with the trapper active. All 834,621 public events agreed on the second block. Rechecking old decisions with new software does not change the original player.

Local rechecks of the direct contests found 1,191–809 against regret matching and 1,145–855 against neural PUCT. Adaptive time allocation scored 49.30% (47.25–51.35%) and the risk variant 50.40% (48.40–52.40%). The results apply to the older reference. Keep inconclusive changes experimental.

A [Tera diagnostic](https://github.com/GavinCouch/pokemon-battle-bot/pull/33) selected the first close legal choice without looking at the outcome in the first 100 repeat matchups. With the reply held fixed and the same continuation policies, 115 of 200 starts qualified. Spending Tera improved 18 and worsened 16 results. Across all starts, +1 percentage point had a paired interval of −4.5 to +6.5. No change is supported.

The audit of 12 interrupted trials verified 12,462 recorded games, including 6,223 intact pairs and 16 single legs. The simulator matched all 4,839,093 public events. Seventeen rejected orders were reoffered in one Random Battle trial. Two swapped pairs had identical input sequences. No partial result qualifies for promotion. In the matched lineup study, the evolved team gained 17.5 percentage points (13.0–22.1) over the selected team on 500 intact matchups. The defensive revision gained 1.54 points (−1.60 to +4.74) on 875 intact matchups. The pilot was fixed. The incomplete samples describe roster changes only.

## Earlier public opponents at a soft one-second target

Every match ran locally. All three complete blocks had 1,000 swapped pairs. The last column treats any game with an opponent fallback as a loss.

| Format and rival | W–L | Score and paired 95% interval | p95 for our player / opponent | Opponent orders / games with fallbacks | Sensitivity |
| --- | --- | --- | --- | --- | ---: |
| OU, Foul Play | 1,355–645 | 67.75% (65.85–69.65%) | 1,133 / 2,857 ms | 0 / 0 | 67.75% |
| Random Battle, Laplace 1.1 | 1,531–469 | 76.55% (74.80–78.25%) | 1,139 / 2,657 ms | 1 / 1 | 76.50% |
| Random Battle, ShowdownRL | 1,443–557 | 72.15% (70.25–74.00%) | 1,155 / 1,786 ms | 38 / 26 | 71.25% |

The OU result was for the earlier search engine. Clocks often overran. Fouler Play had 770 fallback orders in 612 of 1,994 recorded games and a 3,274 ms p95. Only 996 matchup pairs were complete. No fair strength conclusion follows. Pokerus remains unverified. None of these comparisons estimates a ladder rank.

## Training and reproducibility

The CPU policy-head league targets 5 billion completed games. Update 24,576 recorded 12,582,912 attempts and 9,715 turn cuts, giving 12,573,197 completions. It includes the 7,858,253-game parent once. The saved continuation from update 16,002 averaged 2,569 completions/s under concurrent local tests through this snapshot. Uncommitted work, diagnostics, policy evaluations and unrelated trials are excluded.

At update 26,624 the same player without search scored 50.00% over 1,024 fixed validation pairs against the imported actor and 50.34% on 1,023 fresh draws. Both intervals contained 50%. The update 22,528 training-pool control had fallen to 48.09% (46.42–49.75%). Monitor regression and generalization across checkpoints. The larger-network, curriculum and acceleration pilots are separate. A checkpoint count cannot demonstrate better play.

Reproduction uses Showdown fffbaec21d70695badea6bdf6b6c2d2747c56954, [November 2026 usage](https://www.smogon.com/stats/2026-11/chaos/) at 1695 and the pinned [Metamon team revision](https://huggingface.co/datasets/jakegrigsby/metamon-teams/tree/bff785c80a06273faee1c675d368948f5dd65d44). A separate freshness check found the same simulator inputs at upstream 92cb81761aa1b00f6d1a5f9d768f4168fa5404b2 on December 21. Recheck before new competitive claims.
