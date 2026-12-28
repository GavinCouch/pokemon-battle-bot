# Comparing the combined player against independent opponents

These are supplemental local Gen 9 OU comparisons. Each row compares two players against the same independent opponent. Gains are differences between their scores, in percentage points. A gain of zero means the players scored equally against that rival. Both can beat the rival and still be indistinguishable from each other.

The [earlier interrupted trial](ou-combined-field.md) and the other failed qualifications still stand. These fresh diagnostics leave the default engine, installer and training count unchanged. We do not have an authorized runnable Pokerus player. Published teams cannot test that opponent.

**Keep guided play as the default.** No opponent showed a clear gain in both blocks. Kakuna had a positive pooled interval. Its first block included zero, and one 217-turn game was enough to bring the pooled lower limit to zero under the broader sensitivity check. Superkazam favored guided play on the point estimate.

## Results by opponent

| Rival | Games each | Guided | Combined | Pairs up | Even | Down | Change and paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) | 960 | 77.08% | 79.69% | 112 | 278 | 90 | +2.60 [−0.42, +5.62] |
| [Foul Play](ou-rival-foul.json) | 256 | 68.55% | 74.22% | 41 | 58 | 29 | +5.66 [−1.56, +12.89] |
| [Kakuna](ou-rival-kakuna.json) | 384 | 70.31% | 76.30% | 57 | 97 | 38 | +5.99 [+0.26, +11.72] |
| [Superkazam](ou-rival-superkazam.json) | 384 | 75.78% | 73.70% | 37 | 109 | 46 | −2.08 [−7.03, +2.86] |
| [Kadabra4](ou-rival-kadabra.json) | 384 | 76.56% | 77.08% | 40 | 113 | 39 | +0.52 [−4.69, +5.73] |

The combined player uses the [value model fitted on 8,188 screened games](ou-teacher.md). On each matchup both versions played both seats against identical builds of the other player. No practice game, model fitting, team optimization or release selection uses these outcomes.

## Independent blocks

| Rival | Pool | Pairs | Inner ms | Outer ms | Workers | Guided W–D–L | Combined W–D–L | Change and paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) A | mixed | 240 | 500 | 525 | 16 | 375–0–105 | 378–0–102 | +0.62 [−3.75, +5.00] |
| [Alakazam](ou-rival-alakazam.json) B | mixed | 240 | 500 | 525 | 16 | 365–0–115 | 387–0–93 | +4.58 [+0.21, +8.96] |
| [Foul Play](ou-rival-foul.json) A | extended | 64 | 2000 | 2250 | 16 | 86–1–41 | 94–0–34 | +5.86 [−3.91, +15.23] |
| [Foul Play](ou-rival-foul.json) B | extended | 64 | 2000 | 2250 | 16 | 89–0–39 | 96–0–32 | +5.47 [−5.47, +15.62] |
| [Kakuna](ou-rival-kakuna.json) A | mixed | 96 | 300 | 325 | 12 | 136–0–56 | 144–0–48 | +4.17 [−4.17, +12.50] |
| [Kakuna](ou-rival-kakuna.json) B | extended | 96 | 300 | 325 | 12 | 134–0–58 | 149–0–43 | +7.81 [+0.52, +15.62] |
| [Superkazam](ou-rival-superkazam.json) A | extended | 96 | 300 | 325 | 12 | 154–0–38 | 146–0–46 | −4.17 [−10.42, +2.60] |
| [Superkazam](ou-rival-superkazam.json) B | mixed | 96 | 300 | 325 | 12 | 137–0–55 | 137–0–55 | 0.00 [−7.29, +7.29] |
| [Kadabra4](ou-rival-kadabra.json) A | mixed | 96 | 300 | 325 | 12 | 144–0–48 | 150–0–42 | +3.12 [−4.17, +10.42] |
| [Kadabra4](ou-rival-kadabra.json) B | extended | 96 | 300 | 325 | 12 | 150–0–42 | 146–0–46 | −2.08 [−8.85, +5.21] |

Play ran on one M3 Ultra. Both versions had the same clocks and concurrency for a given block. The experimental variable is the search evaluator. The selected opening differed on nine matchup pairs against Foul Play. Those results include the effect of the different opening. The supplied teams stayed fixed. Check individual blocks before reading the pooled results, especially where team pools differ. Scores award half to a draw. Intervals resample whole paired matchups with both seats together. They describe each comparison separately and have no correction for testing several rivals.

## Clock and fallback sensitivity

| Rival | Inner overruns | Outer overruns | Fallback orders | Games affected | Adverse change and paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) | 5 | 0 | 0 | 0 | +2.60 [−0.42, +5.62] |
| [Foul Play](ou-rival-foul.json) | 23,770 | 0 | 0 | 0 | +5.66 [−1.56, +12.89] |
| [Kakuna](ou-rival-kakuna.json) | 1 | 0 | 0 | 0 | +5.99 [+0.26, +11.72] |
| [Superkazam](ou-rival-superkazam.json) | 0 | 0 | 0 | 0 | −2.08 [−7.03, +2.86] |
| [Kadabra4](ou-rival-kadabra.json) | 2 | 0 | 0 | 0 | +0.52 [−4.69, +5.73] |

An internal overrun can still fit the external allowance. For the adverse clock comparison, every game with an external miss or fallback on either side is scored as a win for the guided version or a loss for the combined version. Multiple issues in one game only count once.

### How sensitive are the results to the time buffer?

The inner target is the thinking time sent to each player. The outer limit allows time to submit the order. Every order arrived within the outer limit. The inner target is a useful second check because the buffer can hide differences in time use.

| Rival | Guided games above target | Combined games above target | Rival games above target, both arms | Adverse change for our two players and paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) | 4 | 1 | 0 | +2.50 [−0.52, +5.52] |
| [Foul Play](ou-rival-foul.json) | 141 | 64 | 512 | −30.08 [−37.50, −22.66] |
| [Kakuna](ou-rival-kakuna.json) | 1 | 0 | 0 | +5.73 [+0.00, +11.46] |
| [Superkazam](ou-rival-superkazam.json) | 0 | 0 | 0 | −2.08 [−7.03, +2.86] |
| [Kadabra4](ou-rival-kadabra.json) | 1 | 1 | 0 | +0.52 [−4.69, +5.73] |

This additional check was chosen after the games. It gives guided play a win in every game where it exceeded the inner target, and the combined player a loss in every game where it exceeded that target. This deliberately stacks the comparison against the combined player. It cannot predict scores under a different clock.

Against Foul Play, guided search exceeded the 2,000 ms target on 453 decisions in 141 games and the combined version on 77 decisions in 64 games. Foul Play exceeded it on 23,240 decisions, at least once in **all 512 games**. Charging either side's internal misses against the candidate therefore overwrites every outcome and gives −100 percentage points by construction. Use the actual 2,250 ms external limit when reading the recorded result. No claim about a strict two-second match follows. Each role's `innerCounts` records the zero-based game index and number of internal overruns, in the same order as the seat scores.

## Long games and repeated switches

| Rival | Limit draws | Over 200 turns | 8+ double switches | Longest sequence | Last turn | Limit adverse | Broad adverse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) | 0 | 0 | 0 | 4 | 166 | +2.60 [−0.42, +5.62] | +2.60 [−0.42, +5.62] |
| [Foul Play](ou-rival-foul.json) | 1 | 1 | 1 | 818 | 1001 | +5.47 [−1.56, +12.50] | +5.47 [−1.56, +12.50] |
| [Kakuna](ou-rival-kakuna.json) | 0 | 1 | 0 | 2 | 217 | +5.99 [+0.26, +11.72] | +5.73 [0.00, +11.46] |
| [Superkazam](ou-rival-superkazam.json) | 0 | 0 | 0 | 2 | 183 | −2.08 [−7.03, +2.86] | −2.08 [−7.03, +2.86] |
| [Kadabra4](ou-rival-kadabra.json) | 0 | 0 | 0 | 3 | 134 | +0.52 [−4.69, +5.73] | +0.52 [−4.69, +5.73] |

One game ended in a draw at the simulator limit. It carries no league credit. The limit column charges that game against the combined version. The broader sensitivity also includes every draw, game longer than 200 turns, game with eight or more consecutive voluntary switches by both sides, external miss or fallback. Count a simultaneous switch only if both seats could also move. The thresholds are additional diagnostic checks selected while a long game was running. A switch streak alone does not prove a mistake.

| Block | Clock adverse | Limit adverse | Broad adverse |
| --- | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) A | +0.62 [−3.75, +5.00] | +0.62 [−3.75, +5.00] | +0.62 [−3.75, +5.00] |
| [Alakazam](ou-rival-alakazam.json) B | +4.58 [+0.21, +8.96] | +4.58 [+0.21, +8.96] | +4.58 [+0.21, +8.96] |
| [Foul Play](ou-rival-foul.json) A | +5.86 [−3.91, +15.23] | +5.47 [−3.91, +14.84] | +5.47 [−3.91, +14.84] |
| [Foul Play](ou-rival-foul.json) B | +5.47 [−5.47, +15.62] | +5.47 [−5.47, +15.62] | +5.47 [−5.47, +15.62] |
| [Kakuna](ou-rival-kakuna.json) A | +4.17 [−4.17, +12.50] | +4.17 [−4.17, +12.50] | +4.17 [−4.17, +12.50] |
| [Kakuna](ou-rival-kakuna.json) B | +7.81 [+0.52, +15.62] | +7.81 [+0.52, +15.62] | +7.29 [0.00, +15.10] |
| [Superkazam](ou-rival-superkazam.json) A | −4.17 [−10.42, +2.60] | −4.17 [−10.42, +2.60] | −4.17 [−10.42, +2.60] |
| [Superkazam](ou-rival-superkazam.json) B | 0.00 [−7.29, +7.29] | 0.00 [−7.29, +7.29] | 0.00 [−7.29, +7.29] |
| [Kadabra4](ou-rival-kadabra.json) A | +3.12 [−4.17, +10.42] | +3.12 [−4.17, +10.42] | +3.12 [−4.17, +10.42] |
| [Kadabra4](ou-rival-kadabra.json) B | −2.08 [−8.85, +5.21] | −2.08 [−8.85, +5.21] | −2.08 [−8.85, +5.21] |

These are alternative accounting assumptions applied to the same saved outcomes. Each entry is the change in percentage points with its paired 95% interval. A negative result under that accounting identifies sensitivity to those games. It does not prove the candidate would have lost the affected games.

## Verification and scope

| Rival | Games | Orders | Messages | Owner views revised | Form mappings | Pivot cases | Logged guards |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Alakazam](ou-rival-alakazam.json) | 1920 | 157,807 | 771,978 | 109 | 0 | 0 | 0 |
| [Foul Play](ou-rival-foul.json) | 512 | 49,672 | 238,437 | 0 | 0 | 0 | 0 |
| [Kakuna](ou-rival-kakuna.json) | 768 | 65,691 | 322,743 | 23 | 0 | 0 | 0 |
| [Superkazam](ou-rival-superkazam.json) | 768 | 61,980 | 303,470 | 7 | 0 | 0 | 0 |
| [Kadabra4](ou-rival-kadabra.json) | 768 | 62,008 | 305,449 | 5 | 0 | 0 | 0 |

Two Showdown revisions reproduced 4,736 local games with 397,158 orders and 1,942,077 public messages. Both seats underwent menu, replay and state checks. No rejected input or simulator disagreement was admitted. The Metamon adapter reads owner-side identity for Illusion and maps temporary form names to legal owner slots. The Foul Play adapter handles an expired Taunt during a forced pivot. The rival adapters are local research changes and their results apply to the measured configurations alone.

Each rival link contains a compact result record. It includes schedule and input identifiers, both seat outcomes, the indexes used for the timing and long-game checks, aggregate adapter use and validation counts. Run the repository build and then `node --test dist/test/teacher-rivals.test.js` to recompute comparisons. The public receipts allow the arithmetic to be checked. They do not contain the models, teams, source traces or individual player data.

Before promotion, preserve the [direct match requirements](ou-combined-field.md), address technical incidents, verify current pins, test independently under equal time and hardware, rerun regression checks and review the evidence. No online play was part of this comparison.
