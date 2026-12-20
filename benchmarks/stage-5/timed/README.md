# Time-limited Random Battle comparisons

These are local Gen 9 Random Battles. The two players exchange seats on each of 1,000 seeds per opponent. Both see only their own observations. Every completed game has a verified replay. Each interval resamples pairs 10,000 times. Under CPU contention a soft target can be exceeded. The numbers in the timing columns give the guided player's time first.

| Opponent | Target | Wins | Ties | Losses | Score and paired 95% interval | Median ms | 95th percentile ms |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| [FutureSightBot](futuresight/summary.json) | 500 ms | 1,967 | 0 | 33 | 98.35% [97.75%, 98.85%] | 507.40 / 27.80 | 593.31 / 210.06 |
| [Chronoquazicalar](chrono/summary.json) | 1,000 ms | 1,966 | 0 | 34 | 98.30% [97.75%, 98.85%] | 1,018.51 / 26.02 | 1,162.79 / 1,111.09 |

## FutureSightBot

The opponent uses [its published depth-two search](../../../bench/README.md#futuresightbot) with bundled defaults, separately cached usage data and a 500 ms limit. The optional neural checkpoints were absent at the tested revision. The result applies to this public configuration. Most of its decisions completed well before the cap. Our player used stratified samples across 16 possible teams, the original 128-unit actor and the first value model. These settings predate the later opponent forecast.

Guided search won both games in 967 pairs and split the remaining 33. It exceeded the target 34,169 times in 42,990 decisions. The opponent exceeded it 135 times in 49,270 decisions. Neither used a fallback. The simulator verified all 445,917 public messages across 38,667 turns and 37 corrected orders. The native state check covered 42,990 decisions, 245,919 types, 479 boosts and 225 checks with changed opponent data.

[Pairs](futuresight/pairs.jsonl) · [Audit](futuresight/audit.json) · [Losses](futuresight/losses.jsonl) · [Calibration](futuresight/calibration.json)

### Reproduction

Use the [offline opponent setup](../../../bench/README.md#futuresightbot), build the [native engine](../../../docs/learning.md) and set `D` to the local directory containing the opponent and its virtual environment. Timings, visits and outcomes will vary with available CPU time.

```sh
npm run benchmark -- --a guided --b futuresight --pairs 1000 --seed 52118000 \
  --a-command '["engine/target/release/hybrid","--worlds","16","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified"]' \
  --b-command "[\"$D/future-env/bin/python\",\"bench/future_sight.py\",\"$D/future\"]" \
  --workers 2 --budget 500 --keep all --trace --out runs/futuresight
node scripts/audit.mjs runs/futuresight
node scripts/parity.mjs --replays runs/futuresight
node scripts/check-native.mjs --replays runs/futuresight
```

## Chronoquazicalar

[Chronoquazicalar](../../../bench/README.md#chronoquazicalar) used its published PPO checkpoint, early-game and knockout checks, and belief search with JAX on CPU. The benchmark warmed up the model and search first. The [guided engine](https://github.com/GavinCouch/pokemon-battle-bot/tree/2ae3190/engine) used a 128-unit policy, a value network and stratified samples of 16 possible teams. This run predates the newer opponent forecast. It measures this specific public configuration in Random Battle. It cannot establish Gen 9 OU performance.

- Guided search won both seats in 966 pairs and split 34. Neither player required a fallback. The [referee audit](chrono/parity.json) reproduced all 423,970 public messages across 35,753 turns with 28 corrected orders.
- At the same one-second target, guided search exceeded it on 36,403 of 40,614 decisions. Chronoquazicalar exceeded it on 6,945 of 45,922. Its heuristics can return without a tree search. Both players kept their results on overruns, including the slowest decision of 3.68 seconds. Other jobs shared the M5 Pro.
- The [state audit](chrono/native.json) covered 40,614 requests, 230,001 type checks, 468 boost checks and 211 hidden-data checks. For a separate calibration diagnostic, fitting one slope on half the pairs reduced the Brier score from 0.08897 to 0.06747 over 20,055 positions in the other half. The games used the unadjusted predictions.

[Pairs](chrono/pairs.jsonl) · [Fallback audit](chrono/audit.json) · [Losses](chrono/losses.jsonl) · [Calibration](chrono/calibration.json)

### Reproduce this comparison

Use the [offline setup](../../../bench/README.md#chronoquazicalar). Build the engine at the revision above as `runs/guided-2ae3190`. Run the referee and opponent adapter from this checkout. All opponents and simulator data must be installed locally before starting the benchmark.

```sh
PYTHONHASHSEED=0 npm run benchmark -- --a guided --b chrono --pairs 1000 --seed 52116000 \
  --a-command '["runs/guided-2ae3190","--worlds","16","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified"]' \
  --b-command '["runs/opponents/chrono-env/bin/python","bench/chrono.py","runs/opponents/chrono","runs/opponents/chrono.pkl"]' \
  --workers 2 --budget 1000 --keep all --trace --out runs/chrono
node scripts/audit.mjs runs/chrono
node scripts/parity.mjs --replays runs/chrono --save
node scripts/check-native.mjs --replays runs/chrono --save
```
