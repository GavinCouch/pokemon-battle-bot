# Generalization to more varied Gen 9 OU teams

Does experience with less typical sets help the policy handle a broader range of games? The [separate pools](../../../benchmarks/stage-6/ou/variety/) use archived Metamon team reconstructions. They separate entire species lineups across splits. Individual moves, builds and common cores can still overlap. Do not treat the teams as records of actual decisions by the original players.

The [parent](../../../models/research/parent.safetensors) is the original OU actor after 2,000 updates. The [candidate](../../../models/research/variety.safetensors) received 500 more updates using the 2,330 extra training lineups. The [checkpoint log](../../../benchmarks/research/diverse/training.jsonl) counts 144,905 additional games, 151 turn cuts and 10,752,000 training examples.

### Development

[Paired development games](../../../benchmarks/research/diverse/comparisons.jsonl) used the fast simulator, the 2,048-team development pool and the two raw policies. The 500-update candidate finished 2,260–1,832 with four cuts scored as draws. Its score was **55.22%** with a paired 95% interval of **53.86–56.63%**. The 250-update checkpoint scored **55.57%** on the same draws. Neither development result qualifies a policy for release.

### Reproduction and separate test

Prepare the [archived lineup splits](../../../benchmarks/stage-6/ou/variety/#rebuild-offline) and the training environment described in [OU learning](../../ou-learning.md). The training run continues for 1,500 updates. Use the frozen 500-update candidate for these tests.

```sh
python learning/train.py --out runs/ppo-ou-b --init models/research/parent.safetensors \
  --ou-pool runs/ou-variety/train.json.gz --ou-dev runs/ou-variety/dev.json.gz \
  --width 128 --device mps --threads 2 --torch-threads 1 --batch 512 --horizon 24 --minibatch 5376 \
  --diverse --decay --updates 1500 --report 25 --save 50 --evaluate 250 --freeze 250 --seed 3140866 \
  --old-fraction 0.25 --lr 0.00009 --entropy 0.012 --gae 0.94 --aux 0.025 --legal-kl 0.001
python learning/check_inference.py engine/target/release/policy models/research/variety.safetensors
npm run benchmark -- --format gen9ou --ou-teams variety --pairs 1000 --workers 1 --seed 88121000 \
  --budget 100 --trace --keep all --out runs/test-actor --a search --b search-reference \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/research/variety.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/research/parent.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
```

The test above compares the candidate to the training parent over the second half of the archived team test pool. The comparison below uses the released policy and independent Battle Factory draws. The two tests answer different questions. The release gate requires separate fresh-seed confirmation against the same main player.

## Comparison with main

This is an experiment on `stage-6-ou-diversity`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92012000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/research/variety.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
