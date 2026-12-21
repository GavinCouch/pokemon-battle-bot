# Does learning help win games?

**Guided search beat both of its components.** Each comparison used 1,000 fresh matchups in [Gen 9 Random Battle singles](https://github.com/smogon/pokemon-showdown/tree/fffbaec21d70695badea6bdf6b6c2d2747c56954). The players exchanged seats for the second game with the same initial teams and randomness. The 95% intervals resample whole matchups. There were no ties or fallback decisions in these 6,000 games. Each game was recorded and replayed.

| Player | Opponent | Wins | Losses | Score | Paired 95% interval | Records |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Guided search | Search | 1,109 | 891 | 55.45% | 53.40–57.45% | [Summary](guided-vs-search/summary.json) · [Pairs](guided-vs-search/pairs.jsonl) · [Losses](guided-vs-search/losses.jsonl) |
| Network alone | Search | 777 | 1,223 | 38.85% | 36.80–40.90% | [Summary](policy-vs-search/summary.json) · [Pairs](policy-vs-search/pairs.jsonl) · [Losses](policy-vs-search/losses.jsonl) |
| Guided search | Network alone | 1,367 | 633 | 68.35% | 66.40–70.25% | [Summary](guided-vs-policy/summary.json) · [Pairs](guided-vs-policy/pairs.jsonl) · [Losses](guided-vs-policy/losses.jsonl) |

All three comparisons used the same 128-unit policy. A [later 192-unit network](policy-upgrade/) improved policy-only play. The two searches used eight independently sampled teams and one search thread. Each player had a soft 100 ms allowance. The neural policy returns immediately after evaluating the available choices. Other independent games shared the Apple M5 Pro. These are results for the tested players, hardware and budgets. No estimate of overall ladder strength follows from them.

| Comparison | Player median / 95th percentile | Opponent median / 95th percentile | Decisions over 100 ms, player / opponent |
| --- | ---: | ---: | ---: |
| Guided vs Search | 98.58 / 102.39 ms | 98.57 / 102.37 ms | 11,310 / 11,083 |
| Network vs Search | 0.45 / 1.77 ms | 98.64 / 111.74 ms | 0 / 20,836 |
| Guided vs Network | 98.73 / 115.66 ms | 0.45 / 1.66 ms | 23,749 / 0 |

The [reply predictor](replies/) improved both exact action forecasts and play in a separate test with fixed simulation counts.

## Further comparisons

- Against [Chronoquazicalar](timed/#chronoquazicalar) with its public PPO weights, guided search won 1,966 of 2,000 at a soft one-second target. The two players had median decision times of 1,019 ms and 26 ms respectively.
- Against [FutureSightBot](timed/#futuresightbot) with the public defaults available for this test, guided search won 1,967 of 2,000 at a soft 500 ms limit. The opponent typically used much less time.
- With [the opponent forecast](replies/#a-new-comparison-with-foul-play) enabled, guided search won 1,348 of 2,000 against Foul Play at a soft 100 ms limit. The teams differed from the earlier run below.
- [Training on 8,000 recorded games](recorded/) improved prediction of the search player's choices. The student lost its head-to-head test 941–1,059. It remains an experiment.

## Guided search against Foul Play

The [guided player](https://github.com/GavinCouch/pokemon-battle-bot/tree/8bdffeb/engine) won **1,397–603** against [Foul Play](https://github.com/pmariglia/foul-play/tree/8f541f80f91f960603673796559f796b10ccf0fb) on 1,000 additional team pairs. Its score was **69.85%**, with a paired 95% interval of **67.95–71.85%**. It won both seats on 471 pairs and lost both on 74. The other 455 split evenly. [Summary](foul/summary.json) · [Pair results](foul/pairs.jsonl) · [Loss review](foul/losses.jsonl) · [Audit](foul/audit.json).

We used the same self-play policy and value checkpoints, eight independent samples and one search thread. Four games ran concurrently on the same machine. Each decision had a 100 ms target. [Foul Play's adapter](../../bench/#search-opponents) reserves 26 ms for Python and transport and splits the remainder among its sampled teams. Both players sometimes ran over. Neither made a fallback choice. Results count every game, including those with overruns.

| Player | Decisions | Median | 95th percentile | Over target |
| --- | ---: | ---: | ---: | ---: |
| Guided | 67,778 | 98.60 ms | 113.62 ms | 18,752 |
| Foul Play | 69,419 | 92.08 ms | 102.39 ms | 5,206 |

All 2,000 matches replayed and all 663,953 public messages matched the accelerated simulator. The run included 27 corrected requests for previously hidden restrictions. A player-view audit checked 67,778 requests and 384,669 defensive types. These checks cover the available actions and types. They did not catch a mistake in how the simulator reconstructed Speed boosts, which we found by reviewing a loss. The teams and rolls differ from the [earlier comparison](../stage-4/), so subtracting the scores does not isolate the effect of adding the models. The direct guided-versus-search comparison above measures that effect.

### A loss that revealed a simulation bug

In [game 52106183, first seat](examples/52106183-1.json.gz), Iron Boulder used Booster Energy on turn 13. The log identified Speed as the boosted stat. On turn 17, the timed player chose U-turn with a 98.54% win estimate. Iron Boulder moved first and knocked out Kilowattrel. The search had copied the wrong stat index into the simulated position.

We replayed the decision at a fixed 4,096 simulations in eight stratified samples. [Before the correction](https://github.com/GavinCouch/pokemon-battle-bot/tree/0e91ce4/engine), the player valued U-turn at 97.70%. After the [stat correction](../../docs/search.md#stat-boosts-and-switches), it valued U-turn at 12.13% and preferred switching to Passimian at 17.37%. These are estimates for one position. The saved loss still counts, and the alternative does not guarantee a win. Across the original 2,000 games the updated verifier checked 677 active boosts with no discrepancies.

```sh
node scripts/positions.mjs benchmarks/stage-5/examples/52106183-1.json.gz p1 | \
  engine/target/release/hybrid --inspect --nodes 4096 --worlds 8 --stratified \
  --policy models/random/policy.safetensors --value models/random/value.safetensors | \
  sed -n '24p'
```

## Faster opponents

[Seven comparisons over 14,000 games](fixed/) used eight sampled teams and 1,024 simulations at each decision with multiple choices. Guided search won 98.30% against Showdown Brain, 97.10% against poke-env SimpleHeuristicsPlayer, 99.70% against its MaxBasePowerPlayer, 99.05% against ps-autobattler, 97.75% against taksehi/pokemon-ai, 98.25% against immediate damage and all 2,000 games against random legal actions. The report includes timing, replay checks, coverage of the opponent's public release and paired intervals.

An [optional model of repeated attacks](habits/) was tested separately on 8,000 games. Against MaxBasePowerPlayer, adding it raised wins from 1,989 to 1,999 out of 2,000. The smaller gain against SimpleHeuristicsPlayer was inconclusive.

## Replay checks

The accelerated simulator reproduced all 2,037,387 public messages from the three comparisons. On a private-view check we found an extra set of simulated Tera choices when [Ditto copied Terapagos](examples/52104624-1.json.gz). The live root mask had excluded the unavailable actions. We restored the temporary transformation in the sampled positions and checked both seats of that game. The original timed outcomes above remain unchanged. Repeating the full private-view checks with the fix covered 211,819 requests and 1,197,285 defensive types with no discrepancies. See the [reconstruction notes](../../docs/search.md#temporary-forms).

| Run | Public messages | Player requests | Defensive type checks |
| --- | ---: | ---: | ---: |
| Guided vs Search | 706,831 | 73,563 | 416,571 |
| Network vs Search | 660,230 | 69,782 | 391,860 |
| Guided vs Network | 670,326 | 68,474 | 388,854 |

## What training contributed

The [training log](training/training.jsonl) contains 8,000 PPO updates and 458,752,000 learner examples. The [configuration](training/config.json) used 1,024 simultaneous synthetic matches. There were 6,935,854 episode endings, including 721 turn limits. These figures describe the training effort. The [periodic development games](training/development.jsonl) reuse seeds and are excluded from the Showdown results.

The [symmetric evaluator](training/value.jsonl) trained on 2,133,770 synthetic positions. On the final validation set of 19,757 positions its Brier score was 0.16975, compared with 0.19064 for the material estimate. Lower Brier scores mean smaller squared probability errors. The validation split holds out entire games and was used to select the training epoch.

[Imitation learning](training/imitation.jsonl) increased agreement with a small search teacher from 58.14% to 69.27% on 28,879 validation examples. But the imitation player won only [713 of 2,000 local games](imitation/summary.json) against its PPO starting point at update 6,000 ([pair results](imitation/pairs.jsonl)). We kept the PPO policy. This development comparison used the same simulator pin and skipped the live upstream check.

## Does the bot predict the opponent?

We replayed two [earlier search benchmarks](../stage-4/), with the PPO model observing each position before the opposing choice was read. We counted only simultaneous decisions where both players had multiple options and neither was being forced to switch. A separate process labeled the opponent's committed action from its own seat. The baseline always predicts the most frequent category, a switch, chosen with hindsight. The probability baseline uses the observed frequencies of all 28 categories. These predictions concern categories such as a Fire attack or pivot. They cannot identify every exact move.

| Opponent | Eligible decisions | Baseline accuracy | Model accuracy | Model / baseline multiclass Brier |
| --- | ---: | ---: | ---: | ---: |
| [Foul Play](opponent/foul.json) | 59,542 | 12.86% | 51.38% | 0.647 / 0.946 |
| [Laplace 1.1](opponent/laplace.json) | 57,046 | 13.20% | 50.07% | 0.664 / 0.946 |

For hidden items, adding public clues such as missed Leftovers recovery improved accuracy from 81.11% to 85.89% on [35,553 Foul Play positions](items/foul.json) and from 80.49% to 85.30% on [34,523 Laplace positions](items/laplace.json). We excluded ambiguous cases such as transformed Pokémon, disguises and item transfers. This is a separate prediction experiment. The main comparison above used the standard sampler.

## What happens when the opponent is disguised?

In [two matched tests on teams with an Illusion user](illusion/), the detector improved win rate by 7.5 and 4.9 percentage points. It identified the right form on 3,358 decisions, missed 3,044 and made zero wrong identifications. The historical results above used the original search without the detector.

## Which Pokémon could still be hidden?

We tested the [optional roster filter](../../engine/src/composition.rs) on [20,000 independent teams](items/teammates.json) from the pinned generator. After keeping the lead and shuffling the bench, we predicted each of the next five species before revealing it. The baseline uses individual frequencies and pairwise co-occurrence. The filter also considers shared types, weaknesses, level and incompatible support roles. The two distributions use the same frequencies for the Crowned and ordinary forms. All 100,000 actual reveals retained positive probability.

| Members revealed | Baseline probability removed | Original log loss | Filtered log loss |
| ---: | ---: | ---: | ---: |
| 1 | 0.11% | 6.2093 | 6.2082 |
| 2 | 0.91% | 6.2008 | 6.1915 |
| 3 | 3.56% | 6.1955 | 6.1573 |
| 4 | 9.26% | 6.1809 | 6.0775 |
| 5 | 18.97% | 6.1699 | 5.9449 |

Lower log loss means the distribution places more probability on the true reveal. Most uncertainty remains. A bench shuffled uniformly differs from a player choosing who to switch in. The filter handles a subset of the [team generator's rules](https://github.com/smogon/pokemon-showdown/blob/fffbaec21d70695badea6bdf6b6c2d2747c56954/data/random-battles/gen9/teams.ts). It does not infer the generation order or every ability and set interaction.

An earlier check on 10,000 separate development teams falsely excluded nine reveals. Showdown lists Crowned Zacian and Zamazenta under their ordinary species with a Rusted Sword or Shield, while team generation uses the Crowned types. The sampler now keeps those variants separate and conditions compatible sets on visible level. A regression test checks both forms. To repeat the independent check after building both engines, run `node scripts/score-composition.mjs 20000`.

### Does that help win battles?

The [three sampling comparisons](sampling/) cover 6,000 more games. Stratifying the draws and using item clues won 53.90% at 1,024 simulations per decision and 50.90% at 100 ms. Only the fixed-work result excluded 50%. The team filter won 49.60% against the same search without that filter.

## Are the reported probabilities reliable?

In the [guided audit](guided-vs-search/audit.json), the 6,088 decisions with estimates between 70 and 80% averaged 74.80% and eventually won 85.81% of the time. In the [network-only audit](policy-vs-search/audit.json), the 5,412 decisions in that range averaged 74.84% and won 66.61%. Every scored position counts, so longer games carry more weight. See also the [guided vs policy audit](guided-vs-policy/audit.json). The loss tags name an event near the largest estimate decline. Several events can coincide.

We fit one slope on the predicted log odds using even seeds, then evaluated odd seeds. Each split used 500 complete matchups. The uncertainty interval resamples the held-out matchups, conditional on the fitted slope. The raw probability is the estimate used in the original game.

| Player and opponent | Raw Brier | Rescaled Brier | 95% interval for change |
| --- | ---: | ---: | ---: |
| [Guided vs Search](guided-vs-search/calibration.json) | 0.16488 | 0.16219 | −0.00436 to −0.00093 |
| [Network vs Search](policy-vs-search/calibration.json) | 0.17617 | 0.17651 | −0.00029 to +0.00098 |
| [Guided vs Network](guided-vs-policy/calibration.json) | 0.16477 | 0.16293 | −0.00283 to −0.00080 |
| [Guided vs Foul Play](foul/calibration.json) | 0.16296 | 0.16113 | −0.00382 to +0.00030 |

## Reproduce the comparisons

Use the [learning setup](../../docs/learning.md) and the bundled checkpoints. Commands below assume the default Cargo path. Add `--current` for a fresh upstream check. Timed matches depend on scheduling. Fixed-work mode in the [search guide](../../docs/search.md) is useful for debugging.

```sh
ORIGINAL='["engine/target/release/policy","models/random/policy.safetensors"]'
GUIDED='["engine/target/release/hybrid","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors"]'
SEARCH='["engine/target/release/search","--worlds","8"]'
npm run benchmark -- --pairs 1000 --seed 52100000 --workers 4 --budget 100 \
  --a guided --a-command "$GUIDED" --b search --b-command "$SEARCH" \
  --trace --keep all --out runs/guided-vs-search
npm run benchmark -- --pairs 1000 --seed 52102000 --workers 2 --budget 100 \
  --a policy --a-command "$ORIGINAL" --b search --b-command "$SEARCH" --trace --keep all --out runs/policy-vs-search
npm run benchmark -- --pairs 1000 --seed 52104000 --workers 2 --budget 100 \
  --a guided --a-command "$GUIDED" --b policy --b-command "$ORIGINAL" --trace --keep all --out runs/guided-vs-policy
node scripts/audit.mjs runs/guided-vs-search
node scripts/parity.mjs --replays runs/guided-vs-search
node scripts/check-native.mjs --replays runs/guided-vs-search
python learning/calibration.py runs/guided-vs-search
```

For the Foul Play run, prepare [the pinned opponent](../../bench/#search-opponents) and use the same `GUIDED` command. The benchmark used the independent sampler before later changes to temporary forms and level filtering.

```sh
export PYTHONHASHSEED=0 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
npm run benchmark -- --pairs 1000 --workers 4 --seed 52106000 --budget 100 \
  --a guided --a-command "$GUIDED" --b foul \
  --b-command '["runs/opponents/foul-env/bin/python","bench/foul_play.py","runs/opponents/foul"]' \
  --trace --keep all --out runs/guided-vs-foul
```

For the prediction experiments, repeat the Stage 4 opponents with `--trace --keep all`, then give each complete directory to `node scripts/score-opponent.mjs` and `node scripts/score-items.mjs`. The scripts need local recordings. The published pair files contain the individual outcomes. Recreate each full trace locally to inspect individual positions.
