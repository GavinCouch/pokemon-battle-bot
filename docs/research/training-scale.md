# Long local OU training

Use this branch for local training. Battle Studio still reads the released inference files. An intermediate checkpoint has to win its [independent promotion matches](../../benchmarks/research/) before it can become the default.

## What a checkpoint preserves

The [segmented trainer](../../learning/train.py) saves a separate `resume.safetensors` containing the full trainable model, hidden-attribute head, rolling rival and AdamW optimizer state. A single replacement publishes that file after all tensors have been written. There is no serialized Python object to execute. The permanent opponents remain read-only. [The loader](../../learning/segments.py) verifies the training configuration, source and native module hashes, PyTorch and NumPy versions, data and initial checkpoint bytes, and frozen population files. Keep these inputs fixed when resuming.

The simulator does not serialize a live battle. Instead, a run with `--segment N` starts a new deterministic set of battles and a new sampling stream every N updates. The same reset occurs when training continues without a pause. The first update in a segment uses a fixed ordering of vector slots. At the next regular boundary the cumulative counts and the full learning state are saved together. This allows the same schedule to run in multiple processes. Ordinary training without segments keeps the previous continuous stream.

If a process stops between boundaries, continue from the last saved boundary into a new directory. The original directory is retained. A few log rows or an inference-only checkpoint may be newer than the last complete learning state. [The counter](../../learning/training_total.py) reads only the saved boundaries and checks the entire chain.

## Start, stop and resume

Build the local environment and the training and development pools with the [OU training instructions](../ou-learning.md). This sample uses the included OU policy as the initial model. For a population run use the [same roster pool and archived opponents](search/population.md) on every invocation. Add `--population` followed by their local inference paths, remove `--diverse` and keep the desired `--old-fraction`. Use a separate directory per experiment.

```sh
set -- --ou-pool runs/ou-train.json.gz --ou-dev runs/ou-dev.json.gz \
  --init models/ou/policy.safetensors --width 128 --device mps \
  --reproducible --batch 768 --horizon 32 --threads 4 --torch-threads 1 --minibatch 6144 \
  --old-fraction 0.25 --diverse --aux 0.025 --legal-kl 0.0009 --entropy 0.013 \
  --gae 0.94 --lr 0.00012 --decay --seed 7436105 \
  --report 25 --save 50 --freeze 250 --evaluate 1000 --segment 500 \
  --updates 260000 --game-goal 100000000
python learning/train.py "$@" --out runs/long-a --stop-after 500
python learning/train.py "$@" --out runs/long-b --resume runs/long-a/resume.safetensors --stop-after 1000
python learning/training_total.py runs/long-a runs/long-b
```

Remove `--stop-after` to continue to the earlier of the game goal and the update limit. The learning-rate schedule uses the full update limit. Changing that limit, switching device type, changing the batch size or reordering the archives starts a different experiment. Choose an appropriate device and batch size before the first segment. To warm-start a new experiment, use `--init` with the exported actor and begin a new count.

## Counting games

- `games` counts ended rollouts, including the 180-turn cuts. `completed` subtracts the cuts. Only completed games count toward `--game-goal`. The goal is checked at boundaries, and an entire last segment may push the count above the target.
- `unfinished` counts started battles discarded at segment boundaries. A freshly reset slot with no decision yet is excluded. These games are never counted as completed or as turn cuts.
- `samples` counts training slots before repeated optimization epochs. Both seats can contribute to the loss. A frozen opponent contributes no training samples. A waiting slot can train the value estimate.
- Development games, public-bot comparisons and search simulations do not enter these counts. A chain starts from zero even if the initial policy has a previous training history. A shared ancestor counts once when combining distinct experiments.

The target of 100 million completed training games is a goal. The example commands illustrate a schedule. The [published training record](../../benchmarks/research/) counts the games that actually ran.

## Reproducibility on Apple silicon

The default Metal embedding gradient can sum repeated entries in a different order. In the short OU check, even two uninterrupted GPU runs differed in 25 of 88 saved tensors. The largest difference between policy weights was about 3.73 × 10⁻⁹. Their logged game counts and losses agreed.

With `--reproducible`, PyTorch requires deterministic operations. The [embedding layer](../../learning/network.py) moves the lookup and its gradient reduction to CPU whenever optimization requires gradients on Metal. The other network operations remain on the GPU. This incurs transfer costs. Normal inference keeps its original lookup. In our small CPU and MPS tests all 88 tensors matched exactly across uninterrupted and resumed training on the same device. A tiny test cannot rule out every source of divergence in a long run.

## Verify

```sh
python -m unittest discover -s learning
TEST_APPLE_GPU=1 python -m unittest discover -s learning -p test_segments.py
```

The test compares every model tensor, optimizer moment, reported loss and game count after a pause with the same schedule completed in one process. It also checks rejection of changed settings and opponents, skipped or repeated checkpoints, and a training log ahead of its last saved boundary. The short tests use small local OU batches and do not establish reproducibility across different hardware.

## Can CPU simulation overlap Metal inference?

The optional [two-lane trainer](../../learning/lanes.py) divides an even batch of OU games in half and uses separate reset seeds. Both seats stay together, including any fixed opponent. The active GPU policy can score the next half while one CPU worker advances the previous half. A lane must finish its pending transition before the same lane can request another decision. A native advance first copies the selected orders into Rust memory, then releases the Python interpreter lock. Each lane returns observations, results and masks in slot order. Both lanes finish before any optimization.

`--rollout single` keeps one simulator batch. `--rollout split` is the sequential control with two separate simulators. `--rollout pipeline` runs those same simulators with overlap. The latter two require an even batch and at most half the games against frozen opponents. The trained state contains all 88 tensors in this test. The training config and code hashes also identify the chosen mode, so make a separate run to compare them.

### Measured on an Apple M5 Pro

The [short loaded-machine comparison](../../benchmarks/research/rollouts/loaded.json) found **lower throughput in both trials with overlap**. We reversed the order in the second trial. All 88 state tensors, complete and incomplete game totals, and sample counts matched within each seed. Each run used 512 environments, 16 steps per update, three simulator threads, a 128-wide policy and six updates. The first update warmed up the model and is excluded from the speed figures. Game counts include the warm-up. These smoke tests are excluded from the main training totals.

| Seed | Matched completed games | Sequential samples/s | Overlapped samples/s |
| --- | ---: | ---: | ---: |
| 68008915 | 806 | 3,309 | 2,413 |
| 68008916 | 797 | 4,649 | 3,177 |

The median ratio of overlapped to sequential throughput was 0.706. Other CPU and GPU tasks were active, so these numbers cannot predict idle-machine throughput or the relative speed on a different Mac. We kept the original schedule for ongoing experiments.

Rebuild the Python module on this branch. Run the deterministic trainer tests and the [timing experiment](../../learning/compare_rollouts.py) from the repository root.

```sh
TEST_APPLE_GPU=1 python -m unittest discover -s learning
python learning/compare_rollouts.py runs/ou-train.json.gz models/ou/policy.safetensors runs/pipe-times-a \
  --batch 512 --threads 3 --horizon 16 --updates 6 --minibatch 3584 --device mps
```
