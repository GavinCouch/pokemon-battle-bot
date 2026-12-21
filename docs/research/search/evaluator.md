# Gen 9 OU position evaluation

The policy ranks available orders. The value network predicts outcomes after hypothetical actions. This branch changes only the value network. Both players use the OU policy at update 1,000, the same response predictions and hidden-set sampling. The reference evaluates future positions with a network trained for Random Battle. The [candidate](../../../models/research/ou-evaluator.safetensors) has the same architecture and learns from OU games.

### Data and model selection

| Source | Starts | Cut short | Observations | Training | Validation |
| --- | ---: | ---: | ---: | ---: | ---: |
| [OU policy games](../../../benchmarks/research/evaluator/policy-games.jsonl) | 200,000 | 30 | 2,388,582 | 2,269,276 | 119,306 |
| [OU search games](../../../benchmarks/research/evaluator/search-games.jsonl) | 32,768 | 2 | 493,737 | 468,935 | 24,802 |

These are 232,768 simulator starts, including 32 cuts scored at one half. The first 200,000 were used previously to train the [first OU evaluator](../../../models/research/ou-first.safetensors). Reusing the same observations does not create additional games. In the second file, P1 uses guided search with that evaluator. P2 also searches except in one game out of three. Search uses four possible teams and a target of 384 simulations. Leads are randomized. Neither player can read the actual opposing set. A separate observer records the completed simulated board just before the orders resolve.

The [trainer](../../../learning/train_value.py) reserves the final 5% of games in each source. Each epoch uses the remaining 2,738,211 positions. We select by minimum log loss on the second validation split. The [training curve](../../../benchmarks/research/evaluator/training.jsonl) reaches its lowest loss of 0.46475 at epoch 11. This split selected the model so its score is optimistic. Real search may also evaluate the wrong hypothesized opponent.

Python and Rust predictions differed by at most 0.00000036 across 1,035 input pairs. The fixed-work search returned identical results with one and three threads on 202 local post-preview requests. All selected orders were legal. Wrong-format inputs were rejected. [Runtime checks](../../../benchmarks/research/evaluator/checks.txt)

### Reproduce

Follow [OU training](../../ou-learning.md) to generate the policy-only file and the first evaluator. The instructions below assume a local native release build, the pinned simulator, matching OU training pool and Python training environment.

```sh
BIN=engine/target/release
ACTOR=models/ou/policy.safetensors
FIRST=models/research/ou-first.safetensors
VALUE=runs/evaluator.safetensors
"$BIN/selfplay" "$ACTOR" runs/search.bin 32768 87500000 2 3 384 4 --ou-pool runs/ou-train.json.gz --value "$FIRST"
python learning/train_value.py runs/ou-200k.bin runs/search.bin --format gen9ou --out "$VALUE" --epochs 12 --width 128 --threads 1 --batch 4096
python learning/check_value.py "$BIN/value_check" "$VALUE" runs/search.bin
node scripts/check-ou-learning.mjs "$ACTOR" "$VALUE" "$BIN"
```

The [independent evaluation](../../../learning/evaluator_test_set.py) compares the three models on the same sampled boards. It checks that all generated game seeds differ from the training streams, averages squared probability error within each game and resamples paired game losses. A negative change favors the candidate. This test uses new seeds in the original team distribution. Separate held-out Showdown comparisons determine whether the evaluator improves play.

```sh
"$BIN/selfplay" "$ACTOR" runs/unseen.bin 4096 87601000 2 3 384 4 --ou-pool runs/ou-train.json.gz --value "$FIRST"
python learning/evaluator_test_set.py runs/unseen.bin models/random/value.safetensors "$FIRST" "$VALUE"
```

### Independent forecast check

The [fresh run](../../../benchmarks/research/evaluator/unseen-games.jsonl) completed all 4,096 training-simulator games with no cutoff, fallback or rejected choice. It produced 62,029 positions across 146,457 turns. The [three-model comparison](../../../benchmarks/research/evaluator/unseen.json) weights games equally. Lower values indicate smaller errors.

| Evaluator | Brier score | Log loss | Mixed OU minus this model, Brier change with paired 95% interval |
| --- | ---: | ---: | ---: |
| Transferred Random Battle | 0.155161 | 0.464306 | −0.004255 [−0.005323, −0.003154] |
| OU policy games | 0.152252 | 0.456259 | −0.001347 [−0.002257, −0.000382] |
| Mixed OU | 0.150905 | 0.451830 | Reference |

The new evaluator improved probability estimates on this test. The games used the first OU evaluator to guide play and came from the same training team pool with fresh game seeds. This check cannot establish an improvement in decisions against new teams. The separate Showdown comparison tests that question.

## Comparison with main

This is an experiment on `stage-6-ou-evaluator`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92020000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-policy","models/ou/policy.safetensors","--ou-value","models/research/ou-evaluator.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
