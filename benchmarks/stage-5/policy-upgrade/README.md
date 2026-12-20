# A wider policy for play without search

The 192-unit network won **2,244 of 4,000** fresh Gen 9 Random Battles against the 128-unit network. We use it for `--a policy`. Guided search keeps the 128-unit network. The two policies split 2,000 games evenly when both used search.

| Configuration | Wider policy wins | Older policy wins | Wider score | 95% paired interval | Evidence |
| --- | ---: | ---: | ---: | ---: | --- |
| Neural policy alone | 2,244 | 1,756 | 56.10% | 54.73–57.45% | [Summary](standalone/summary.json) · [Pairs](standalone/pairs.jsonl) · [Audit](standalone/audit.json) |
| Both use search | 1,000 | 1,000 | 50.00% | 48.10–51.95% | [Summary](search/summary.json) · [Pairs](search/pairs.jsonl) · [Audit](search/audit.json) |

Each team pair played twice with the seats reversed. The intervals resample pairs 10,000 times. Neither player used a fallback or drew a game. The [standalone test](standalone/losses.jsonl) began at seed 52,140,000, after a live rules check. Both actors returned after a single forward pass with median decision times of 0.31 ms and 0.28 ms. On 70,204 requests from held-out games, [post-hoc calibration](standalone/calibration.json) changed the Brier score by less than 0.00002. The default reports the original probability.

The [search test](search/losses.jsonl) began at seed 51,523,000 on the same pinned rules. It used 1,024 simulations per decision across eight sampled teams, stratified sets and the Illusion detector. The median times were 9.33 and 9.30 ms. A fixed amount of work made exploration repeatable. These results leave room for a small effect in either direction. Neither experiment measures the strength of the newer actor with a different search algorithm.

All 6,000 game records replayed. A second simulator agreed with 1,354,788 public messages from the standalone test and 681,187 from the search test. Showdown issued 188 and 69 corrections to the available choices respectively as hidden restrictions became known. The player-view checks covered 140,048 requests and 791,223 defensive types in standalone play plus 70,462 requests and 397,512 defensive types in the search test.

## Training and validation

We widened the earlier network while preserving its initial outputs. The new model trained for 12,500 more PPO updates, processing 716,800,000 player examples. The simulator recorded 10,431,030 episode endings including 1,351 turn-limit stops. These synthetic games are training data. The head-to-head results above use the Showdown simulator. [Settings](../training/expanded/config.json) · [Progress](../training/expanded/training.jsonl) · [Development records](../training/expanded/development.jsonl).

On a separate [development comparison](../training/expanded/validation.jsonl) the final checkpoint scored 55.41% over 4,096 team pairs in the training simulator. The four checkpoints shared validation teams. Treat them as four candidates on one development set. We then tested the last checkpoint on the separate Showdown seeds above. A direct [inference check](../../../learning/check_inference.py) compared 272 Showdown requests. The largest difference between the Rust and Python outcome estimates was below 0.000001.

To reproduce the training design, first set up the [learning environment](../../../docs/learning.md). Use an unused output directory.

```sh
python learning/train.py --out runs/ppo-c --init models/random/policy.safetensors \
  --device mps --batch 1024 --horizon 32 --threads 7 --minibatch 8192 --updates 12500 \
  --width 192 --report 25 --save 100 --evaluate 250 --freeze 500 --seed 35149103 \
  --lr 0.00021 --entropy 0.014 --aux 0.019 --diverse --old-fraction 0.25 --decay --gae 0.95 --gamma 0.999
```

The exact tested weights are [the standalone policy](../../../models/random/standalone.safetensors) and [the original actor](../../../models/random/policy.safetensors). Use the pinned build from [the comparison](https://github.com/GavinCouch/pokemon-battle-bot/tree/a4aa3b6/engine) for historical behavior. The native file names in the commands below assume the default Cargo target.

```sh
npm run benchmark -- --a policy --b incumbent \
  --b-command '["engine/target/release/policy","models/random/policy.safetensors"]' \
  --pairs 2000 --workers 1 --seed 52140000 --budget 100 --keep all --trace --out runs/expanded-policy
A='["engine/target/release/hybrid","--policy","models/random/standalone.safetensors","--value","models/random/value.safetensors","--stratified","--illusion","--nodes","1024","--worlds","8"]'
B='["engine/target/release/hybrid","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified","--illusion","--nodes","1024","--worlds","8"]'
npm run benchmark -- --a engineA --a-command "$A" --b engineB --b-command "$B" \
  --pairs 1000 --workers 2 --seed 51523000 --budget 100 --keep all --trace --out runs/expanded-search
```
