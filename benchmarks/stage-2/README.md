# One-turn tactics in Gen 9 Random Battle

We tested the tactical policy on 1,000 fresh, side-swapped matchup pairs per opponent. All 6,000 games replayed successfully. Showdown issued 55 corrections for newly unavailable choices. Each resolved. The tactical player had no timeouts or fallbacks.

| Opponent | W–D–L | Win rate | Paired 95% interval | First seed |
| --- | ---: | ---: | ---: | ---: |
| [Random](random.json) | 1,995–0–5 | 99.75% | 99.50–99.95% | 2205000 |
| [Damage](damage.json) | 1,747–0–253 | 87.35% | 85.90–88.80% | 2201000 |
| [poke-env SimpleHeuristics](simple.json) | 1,741–0–259 | 87.05% | 85.65–88.50% | 2203000 |

Use the [benchmark setup](../../bench/README.md). Each run used three workers, a 1,000 ms allowance per decision, and the revision recorded in the reports. The intervals use paired bootstrap resampling. All draws in these comparisons were zero.

```sh
npm run benchmark -- --pairs 1000 --workers 3 --a tactical --b random --seed 2205000
npm run benchmark -- --pairs 1000 --workers 3 --a tactical --b damage --seed 2201000
PYTHONHASHSEED=0 npm run benchmark -- --pairs 1000 --workers 3 --a tactical --b simple \
  --seed 2203000 --b-command '[".venv/bin/python","bench/poke_env_bot.py","simple"]'
```

The [observation code](../../src/tactics/view.ts) reads the private request and visible log. It estimates unrevealed moves using compatible Gen 9 sets. The [damage estimator](../../src/tactics/damage.ts) accounts for common immunities, stats, items, effects and speed. The [ranking code](../../src/tactics/rank.ts) weighs potential replies, interrupted attacks, staying power and the cost of a switch or Tera. It gives extra value to keeping a teammate that can finish a revealed foe.

These are approximations. This player can misread Illusion, a Choice item or an unusual set. It can overvalue setup on a turn when an opponent switches or Terastallizes. It does not model all move and ability combinations, solve multi-turn plans or guarantee a win against a search opponent.
