# Recognizing a disguised opponent

**Guided search now checks for Illusion in Gen 9 Random Battle.** Its [tracker](../../../engine/src/illusion.rs) asks whether a move shown during the current appearance is missing from every sampled set for the apparent species and compatible with only one Zoroark form. On a match it builds an alternate public record for search. It never changes the original requests or available actions. A switch or an ambiguous move alone gives no answer.

## Does recognition help win?

The referee selected fixtures where the other team included an Illusion user. Only the referee used that selection criterion. Each of 1,000 selected teams was played twice per experiment. In each pair, the same player sat on the same side with the same initial rolls and faced an identical opponent. Only its own detector changed. Both players used [the policy and value networks](../../../models/random/), 1,024 simulations and eight team samples per decision. We alternated the tested seat between pairs.

| Sampling | Wins without | Wins with | Difference | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| [Stratified](stratified/summary.json) | 411 | 486 | +7.5 pp | +5.1 to +9.9 pp |
| [Independent draws, fresh teams](independent/summary.json) | 426 | 475 | +4.9 pp | +2.5 to +7.2 pp |

The detector changed the recorded choices in [512 games in the first test](stratified/outcomes.jsonl) and [498 in the second](independent/outcomes.jsonl). In the first test, 113 losses became wins and 38 wins became losses. In the second, 97 losses became wins and 48 wins became losses. We replayed all 4,000 games. The intervals resample whole pairs 10,000 times. Both estimates concern this selected matchup. In ordinary Random Battle, opponents with Illusion are rare. The detector cannot resolve a disguise before the opponent reveals enough information.

## Did it identify the right form?

A separate referee replay labeled identities only after the player had made all predictions. This covers decisions with no simultaneous opponent request, including replacement turns.

| Test | Decisions checked | While disguised | Correct alerts | Missed | Wrong alerts |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Stratified](stratified/identity.json) | 31,963 | 3,227 | 1,687 | 1,540 | 0 |
| [Independent](independent/identity.json) | 31,233 | 3,175 | 1,671 | 1,504 | 0 |

Across both tests it identified 3,358 of 6,402 disguised decisions (52.45%). The evidence can repeat over several turns. A rare move combination missing from the set table could still cause a false alarm in a new game.

We also checked [2,000 ordinary games against Foul Play](ordinary.json) with an older player. On 59,883 simultaneous decisions, 96 were disguised. The detector identified 55 and reported no false alerts. These games measure recognition on a normal distribution of teams. Their actual scores were recorded before the feature existed.

## Repeat the tests

Follow the [build instructions](../../../docs/learning.md). Use fresh directories.

```sh
node scripts/test-disguises.mjs runs/stratified 1000 80310000
node scripts/check-identities.mjs runs/stratified
node scripts/test-disguises.mjs runs/independent 1000 81200000 --independent
node scripts/check-identities.mjs runs/independent
```

The referee examined 82,444 and 83,625 successive seeds respectively to collect the two samples. The historical runs used [the fixed detector implementation](https://github.com/GavinCouch/pokemon-battle-bot/tree/accb449). Different engines, rules, or model checkpoints can change the result.
