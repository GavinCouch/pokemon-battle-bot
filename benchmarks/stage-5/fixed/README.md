# Guided search against fast opponents

Each row covers 1,000 different team pairs on the [pinned Showdown revision](https://github.com/smogon/pokemon-showdown/tree/fffbaec21d70695badea6bdf6b6c2d2747c56954). Players swapped seats within a pair. Both players ran locally. The referee replayed every game from its recorded choices. All games ended in a win or loss.

| Opponent | Wins–losses | Win rate | Paired 95% interval | First seed |
| --- | ---: | ---: | ---: | ---: |
| [Showdown Brain](brain/) | 1,966–34 | 98.30% | 97.75–98.85% | 52120000 |
| [poke-env SimpleHeuristicsPlayer](simple/) | 1,942–58 | 97.10% | 96.35–97.80% | 52122000 |
| [poke-env MaxBasePowerPlayer](power/) | 1,994–6 | 99.70% | 99.45–99.90% | 52124000 |
| [Immediate damage](damage/) | 1,965–35 | 98.25% | 97.65–98.80% | 52126000 |
| [Random legal choices](random/) | 2,000–0 | 100% | All observed pairs won | 52128000 |

The two follow-up runs used one worker each. The same fixed number of simulations per decision makes them reproducible even when other jobs change the available CPU time.

| Opponent | Wins–losses | Win rate | Paired 95% interval | First seed |
| --- | ---: | ---: | ---: | ---: |
| [ps-autobattler](autobattler/) | 1,981–19 | 99.05% | 98.60–99.45% | 52130000 |
| [taksehi/pokemon-ai, active neural model](taksehi/) | 1,955–45 | 97.75% | 97.10–98.35% | 52132000 |

**Scope.** The win rates apply to these players and settings. Random has no strategy. Resampling its 1,000 identical pair scores always returns 100%, which cannot establish perfection on new teams. See the [Foul Play comparison](../#guided-search-against-foul-play) for a stronger benchmark.

### What each side ran

The guided player used the [policy and value files](../../../models/random/) with [stratified team samples](../sampling/), one search thread, eight teams and 1,024 simulations per decision with multiple choices. The [engine](https://github.com/GavinCouch/pokemon-battle-bot/tree/2ae3190) did not detect disguises or adapt to repeated attacks. Each of the first five rows ran two games at a time. Both sides received a 100 ms soft target. The competitors generally finished faster. The target counts overruns and lets the player finish.

| Opponent | Guided median / p95 (ms) | Opponent median / p95 (ms) | Overruns, guided / rival | Fallbacks, guided / rival |
| --- | ---: | ---: | ---: | ---: |
| Showdown Brain | 10.376 / 19.783 | 2.599 / 4.485 | 4 / 1 | 0 / 1 |
| SimpleHeuristicsPlayer | 10.765 / 27.725 | 0.520 / 0.935 | 6 / 0 | 0 / 0 |
| MaxBasePowerPlayer | 10.861 / 28.431 | 0.436 / 0.773 | 8 / 0 | 0 / 0 |
| Immediate damage | 10.293 / 25.530 | 0.041 / 0.098 | 5 / 0 | 0 / 0 |
| Random | 10.842 / 33.786 | 0.009 / 0.023 | 11 / 0 | 0 / 0 |
| ps-autobattler | 11.564 / 35.661 | 0.452 / 0.785 | 15 / 0 | 0 / 46 |
| taksehi/pokemon-ai | 11.142 / 35.568 | 1.084 / 2.030 | 18 / 0 | 0 / 0 |

[Showdown Brain](../../../bench/#showdown-brain) used the public v2 LightGBM model. The optional opposing-move weights are absent from that checkout, so the bot used its built-in uniform weighting. Its trace recorded 399,579 candidate evaluations and no candidate exceptions. The adapter used the first legal Revival Blessing target once. Counting that entire game as a loss for guided search leaves the [result unchanged](brain/audit.json).

The [two JavaScript opponents](../../../bench/) reproduced every choice on a second pass with `scripts/verify-player.mjs`. That covers 44,392 choices for ps-autobattler and 44,900 for taksehi. For ps-autobattler, [all 46 defaults](autobattler/fallbacks.json) were forced recharges with exactly one legal choice. Even scoring all 28 affected games as losses for guided search leaves 1,954 wins (97.70%).

### Checks and limitations

The first five runs cover 182,027 turns and the two follow-ups add 68,980. The first replay comparison found that a departing Illusion could persist on the bench and make Heal Bell report the wrong name. A [regression fix](https://github.com/GavinCouch/pokemon-battle-bot/commit/dd828c2) brought every message into agreement on replay. The table above preserves the original game results. The checks below use the corrected simulator.

| Opponent | Public messages | Hidden restrictions corrected | Player requests | Type checks | Speed boost checks |
| --- | ---: | ---: | ---: | ---: | ---: |
| Showdown Brain | 464,332 | 48 | 44,878 | 260,517 | 411 |
| SimpleHeuristicsPlayer | 440,139 | 27 | 42,385 | 239,919 | 490 |
| MaxBasePowerPlayer | 395,593 | 17 | 36,708 | 209,955 | 464 |
| Immediate damage | 406,964 | 21 | 38,934 | 219,237 | 352 |
| Random | 404,629 | 40 | 37,838 | 222,552 | 503 |
| ps-autobattler | 407,586 | 25 | 38,355 | 218,700 | 378 |
| taksehi/pokemon-ai | 415,061 | 32 | 39,706 | 223,611 | 453 |

The checks compare public events and each player's reconstructed data under recorded choices. They cannot prove that every counterfactual branch is accurate. Each directory also contains the original pair scores, the event nearest the largest forecast decline in each loss and a calibration study on separate fit and test seeds. Decisions late in a sweep can dominate those probability measurements.

### Repeat a run

Follow [model setup](../../../docs/learning.md) and [opponent setup](../../../bench/). Change the seed and opponent together. Set `PYTHONHASHSEED=0` and single-threaded math libraries for Python opponents. The two built-in opponents are `damage` and `random`. Both omit `--b-command`.

```sh
GUIDED='["engine/target/release/hybrid","--worlds","8","--nodes","1024","--stratified","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors"]'
export PYTHONHASHSEED=0 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
npm run benchmark -- --pairs 1000 --workers 2 --budget 100 --seed 52124000 \
  --a guided --a-command "$GUIDED" --b power \
  --b-command '[".venv/bin/python","bench/poke_env_bot.py","power"]' \
  --trace --keep all --out runs/guided-power
node scripts/audit.mjs runs/guided-power
node scripts/check-fallbacks.mjs runs/guided-power
node scripts/parity.mjs --replays runs/guided-power
node scripts/check-native.mjs --replays runs/guided-power
```

Use the exact competitor versions and the historical engine for strict replication. Add `--current` for a live rules check before a new comparison. Revisions of either side can change moves and outcomes.
