# Population self-play for Gen 9 OU

The [screening player](../../../models/research/population.safetensors) continues OU training with an explicit lineup of opponents. Half the vector slots train both seats with current parameters. In the other half, one seat plays an archived or rolling network, with gradients only from the learning side. Divide the 224 frozen slots evenly among the [three earlier policies and a rolling checkpoint](../../../benchmarks/research/population/rivals.json). Only the rolling policy changes at the 250-update refresh. The model checks every opponent file's revision, architecture and format. Duplicate archived files are rejected.

### Training distribution

Use weather- and terrain-setting abilities first, then classify other rosters using defensive investment, recovery, setup moves and attacking investment. The [pool manifest](../../../benchmarks/research/population/pool.json) records sources and weights. These groups approximate strategies. A team label is not a statement about how its player will act.

| Group | Factory sources | Additional sources | Draw slots |
| --- | ---: | ---: | ---: |
| Balance | 11,177 | 994 | 9,000 |
| Offense | 3,677 | 683 | 9,000 |
| Weather | 0 | 412 | 4,400 |
| Terrain | 1,167 | 205 | 2,400 |
| Stall | 363 | 36 | 3,200 |

There are **15,543 distinct team texts in 28,000 slots**. A repeated roster increases its probability of being drawn. The additional teams come from a separate training split of [Metamon's archived teams](https://huggingface.co/datasets/jakegrigsby/metamon-teams). Some builds are reconstructed from incomplete replays. The separate development and test splits stay out of this pool.

### Reproduction

Build the [OU training dependencies and pools](../../ou-learning.md). Use its original actor run to obtain the checkpoints at updates 250, 750 and 2,100. Use the [team split scripts](https://github.com/GavinCouch/pokemon-battle-bot/tree/3dcc490/scripts) with the pinned Gen 9 OU archive to prepare `runs/ou-variety/train.json.gz`. Then run from this checkout.

```sh
node scripts/ou-population.mjs runs/ou-train.json.gz runs/ou-variety/train.json.gz runs/pop.json.gz
python learning/train.py --out runs/population-a --ou-pool runs/pop.json.gz --ou-dev runs/ou-dev.json.gz \
  --init runs/ppo-ou-a/step-2100.safetensors --population runs/ppo-ou-a/step-250.safetensors \
  runs/ppo-ou-a/step-750.safetensors models/ou/policy.safetensors --width 128 --seed 7246103 \
  --lr 0.00011 --decay --aux 0.025 --old-fraction 0.5 --legal-kl 0.0009 --entropy 0.013 \
  --gae 0.94 --device mps --threads 2 --torch-threads 1 --batch 448 --horizon 16 --minibatch 1792 --evaluate 500 --updates 4000 --report 25 --freeze 250 --save 50
python -m unittest discover -s learning
python learning/check_inference.py engine/target/release/policy models/research/population.safetensors
```

The [first 500 updates](../../../benchmarks/research/population/training.jsonl) added **75,507 games** including 93 turn cuts and 5,376,000 learning-side samples. This count excludes the parent checkpoint's games, the archived opponents' training and all validation games. A 100 million game target is a scaling goal. These results describe the recorded run. The checkpoint comparison includes continued learning from a later parent. A matched update and team-distribution control is needed to attribute any gain specifically to the opponent mixture.

### Final checkpoint and controls

The [full run](../../../benchmarks/research/population/config.json) used 43,008,000 learning-side samples. Across 605,549 games the simulator finished **604,841** and stopped 708 at the turn limit. This includes the first 500 updates above. The [final actor](../../../models/research/population-4000.safetensors) agreed with native inference on the top action in all 437 validation decisions. Its [1,971 wins and 77 losses](../../../benchmarks/research/population/development.jsonl) against the Simple player say little about its strength against stronger rivals.

The following [policy-only development comparisons](../../../benchmarks/research/population/parent-comparisons.jsonl) use 2,048 pairs of the same local development seeds and random leads. Cuts score half. Every row compares with the same starting policy at OU update 2,100.

| Population update | Wins | Losses | Cuts | Score and paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| 500 | 2,061 | 2,032 | 3 | 50.35% [49.01, 51.73] |
| 1,500 | 2,025 | 2,071 | 0 | 49.44% [48.10, 50.81] |
| 2,500 | 2,074 | 2,022 | 0 | 50.63% [49.24, 52.08] |
| 3,500 | 2,095 | 2,000 | 1 | 51.16% [49.78, 52.53] |
| 4,000 | 2,127 | 1,967 | 2 | 51.95% [50.56, 53.30] |

The last score improves over the parent in this comparison. The same development teams were reused to examine several checkpoints. The result needs an independent test under search and a control for the extra training.

An [otherwise identical training run](../../../benchmarks/research/population/control-config.json) uses copies of the latest frozen player in all 224 opponent slots. Drop the `--population` flag and its three paths from the training command and use `--out runs/population-a-control`. Against this [matched control](../../../benchmarks/research/population/controls.jsonl) at update 500, the population player scored 49.68% [48.30, 51.06] with 2,034 wins, 2,060 losses and two cuts. This test did not establish an advantage for using older opponents.

At update 4,000 the [control](../../../models/research/control-4000.safetensors) had the same 43,008,000 training samples as the population player. The [control run](../../../benchmarks/research/population/control-training.jsonl) finished 600,062 games and cut 681 short. The population run finished 604,841 with 708 cuts. The two players received the same number of updates. Their games differed in length.

In 2,048 pairs on a second seed block the population player scored **49.83%** [48.47, 51.18] against the matched control with 2,039 wins, 2,053 losses and four cuts scored as half. We saw no clear improvement over rolling opponents alone. These are native policy-only development games. The independent local Showdown comparisons use search and different opponents. The control also [played the Simple policy](../../../benchmarks/research/population/control-development.jsonl) during training.

```sh
python learning/compare.py runs/ppo-ou-a/step-2100.safetensors models/research/population-4000.safetensors --ou-dev runs/ou-dev.json.gz --pairs 2048 --threads 1 --batch 512 --seed 74565700 --device cpu
python learning/compare.py runs/population-a-control/step-500.safetensors models/research/population.safetensors --ou-dev runs/ou-dev.json.gz --pairs 2048 --threads 1 --batch 512 --seed 74568000 --device cpu
python learning/compare.py models/research/control-4000.safetensors models/research/population-4000.safetensors --ou-dev runs/ou-dev.json.gz --pairs 2048 --threads 1 --batch 512 --seed 74568001 --device cpu
```

## Comparison with main

This is an experiment on `stage-6-population`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92006000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/research/population.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
