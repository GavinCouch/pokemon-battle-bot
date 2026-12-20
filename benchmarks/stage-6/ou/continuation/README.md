# Choosing actions deeper in the OU search

The [player policy](../../../../docs/ou-learning.md) can inspect the player's request at the start of a search. Farther into the tree, the simulation has hypothetical teams, moves and effects. This experiment asks whether a small network can improve on the tactical ranking at those later positions without running the full player policy at each node.

## How we trained it

We played [32,768 simulated games](games.jsonl) on the OU training pool using the policy at update 1,500. Each player received only its own view. After both had made their decisions, a recorder kept the policy outputs before temperature sampling. It paired them with features computed from the simulated position for that seat. The label uses only actions available to the actor and legal in the simulation. Single choices do not contribute. The recorder sampled every fourth request with a randomized offset. Three games reached the turn limit. There were no rejected actions or fallbacks.

A shared network scores each available action using 48 inputs, a 16-unit hidden layer with ReLU and one output. Its output adjusts the tactical score. The [training code](../../../../learning/continuation.py) fits the whole action distribution by cross-entropy. The first 95% of game indices contributed 636,128 training decisions. Every decision from the remaining games stayed together for model selection. The scorer never receives the game ID or winner. In use, the [native implementation](../../../../engine/src/continuation.rs) only applies the network to hypothetical positions beyond the root. It updates both players' action rankings.

| Check on 34,169 validation decisions | Tactical ranking | Learned adjustment |
| --- | ---: | ---: |
| Most likely action matches the actor | 41.45% | 55.24% |
| Cross-entropy | 1.6494 | 1.2431 |
| Sum of squared probability errors per decision | 0.5108 | 0.3757 |

The [training log](training.jsonl) includes all 16 epochs. The maximum difference between Python and Rust logits was 0.00000287 across 2,155 legal actions. The [checkpoint](continuation.safetensors) occupies 3,700 bytes. These metrics measure imitation. A separate paired comparison evaluates the effect on wins.

## Reproduce the experiment

Follow the [OU training setup](../../../../docs/ou-learning.md) through the first 1,500 updates. Accelerator training can vary across machines. The measured actor had SHA-256 `50e2441454f402ea8d3c613e8c8e83f47329405f16b647fa6009e2fdd578a847`. The exported adjustment had SHA-256 `dc912b096e653edda42c1e07b863d97ef131172b158ed5e39a205b31b4be5f8b`.

```sh
BIN=engine/target/release
"$BIN/selfplay" runs/ppo-ou-a/step-1500.safetensors runs/prior-32k-states.bin \
  32768 88000000 2 4 0 4 runs/prior-32k-actions.bin \
  --ou-pool runs/ou-train.json.gz --continuations
python learning/continuation.py runs/prior-32k-actions.bin --out runs/prior-small.safetensors \
  --verify "$BIN/continuation_check"
python learning/test_continuation.py
```

Pass `--continuation benchmarks/stage-6/ou/continuation/continuation.safetensors` to the OU hybrid worker to enable the experiment. The default mixing weight is 0.72. Use `--continuation-weight` with a value from zero to one to change it. The packaged companion leaves it disabled.

## Full-game check at matched simulation counts

Guidance on later choices won [1,079 and lost 921](fixed/summary.json), a score of **53.95%** with a paired 95% interval of **52.05–55.90%**. Each of 1,000 fresh extended OU matchups ran twice with the seats swapped. The players used the same OU actor at update 1,000, transferred value model, lead selector and search settings. Only the first player applied the new adjustment within the tree.

Each side had 1,024 simulations across eight possible opposing teams. The learned adjustment added work on every expansion. Median decision times were **45.64 ms** with the adjustment and **19.39 ms** without it. Their 95th percentiles were 191.35 and 110.98 ms. The time field tracks overruns in this run. A separate comparison with the same time allowance is needed before changing any defaults.

Neither side relied on fallbacks or order corrections. Independent replay agreed on all 830,528 public events across 72,118 turns. The native state check examined 81,973 player requests after preview.

[Matchups](fixed/pairs.jsonl) · [Losses](fixed/losses.jsonl) · [Audit](fixed/audit.json) · [Public events](fixed/parity.json) · [Player requests](fixed/native.json)

Use the [original worker code](https://github.com/GavinCouch/pokemon-battle-bot/tree/46f878f) with the frozen model above. From this branch place that worker in `runs/hybrid` and use a fresh output directory.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --seed 83205120 \
  --a search --b search-reference --workers 1 --budget 100 --keep all --trace --out runs/ou-continuation \
  --a-command '["runs/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--continuation","benchmarks/stage-6/ou/continuation/continuation.safetensors"]' \
  --b-command '["runs/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
```
