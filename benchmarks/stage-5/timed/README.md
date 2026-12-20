# Time-limited Random Battle comparisons

These are local Gen 9 Random Battles. The two players exchange seats on each of 1,000 seeds per opponent. Both see only their own observations. Every completed game has a verified replay. Each interval resamples pairs 10,000 times. Under CPU contention a soft target can be exceeded. The numbers in the timing columns give the guided player's time first.

| Opponent | Target | Wins | Ties | Losses | Score and paired 95% interval | Median ms | 95th percentile ms |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| [FutureSightBot](futuresight/summary.json) | 500 ms | 1,967 | 0 | 33 | 98.35% [97.75%, 98.85%] | 507.40 / 27.80 | 593.31 / 210.06 |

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
