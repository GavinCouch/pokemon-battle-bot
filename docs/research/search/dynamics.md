# Learned transitions for Gen 9 OU

The [experiment](../../../models/research/dynamics.safetensors) is inspired by the representation, dynamics and prediction functions in [MuZero](https://arxiv.org/abs/1911.08265). A 48-dimensional latent state compresses the frozen OU policy's player-view representation and value. Given an action, the recurrent network predicts a next state, terminal reward, stopping probability, value and policy. The first transition also sees features of the chosen legal order. Later transitions see only the latent state and an action index, including a waiting class. The opponent response and random outcomes are averaged over the sampled experience.

Fit three consecutive transitions per starting position, with a five-step bootstrapped value target, a term encouraging next-state consistency and supervision from the fixed actor. Stop training losses at episode boundaries. At inference, roll forward every legal root move for two steps. The second step integrates the predicted next-action distribution, including its uncertainty about which choices will be available. Compare immediate rewards plus discounted continuation values. Limit changes to the starting policy logits to ±0.65. The real search retains the simulator for its tree, and a live order still has to be legal in the current request.

This variant uses policy distillation and short latent rollouts. It does not train against reanalyzed MCTS visit targets. A single average successor can blur important damage rolls or opponent switches. It is tied to the exact included OU actor.

## Training and validation

Generate the [separate training and development pools](../../ou-learning.md). The recorded CPU run used one thread, 128 parallel games, 16 rollout steps per update, 500 updates and seed 427528.

```sh
python learning/train_dynamics.py --pool runs/ou-train.json.gz --dev runs/ou-dev.json.gz --out runs/mu-ou-a
python -m unittest discover -s learning
python learning/check_inference.py engine/target/release/policy models/ou/policy.safetensors models/research/dynamics.safetensors
```

The [training log](../../../benchmarks/research/dynamics/progress.jsonl) records 2,048,000 seat transitions in 21,020 completed or truncated games, including four turn limits. The final validation objective was 0.267 on a fixed development slice. This is a loss measure. Win rate is measured in the match test below. PyTorch and the native CPU model selected the same orders on 437 local Showdown decisions. Maximum absolute logit difference was 0.000035. The model digest is `d84131df187fb1f21b09e6ea7f38dd6c752653f87bab987e533f01ab6715b7c8`.

## Comparison with main

This is an experiment on `stage-5-learned-dynamics`. It is off by default. The reference is the [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) Gen 9 OU player. Both players use the same team preview, public battle protocol and legal action handling. Each has a soft target of 50 ms on one CPU thread with eight hypothesized teams. The machine also runs other local jobs. Review actual latencies, rejected choices and fallback counts alongside the scores.

The primary test uses 1,000 new Battle Factory team pairs, each played twice with identical starting randomness and reversed seats. Resample the paired scores to calculate a 95% interval. Require a lower bound above 50% and a fresh independent confirmation at equal budgets before considering a change to the app. Repeat against the integrated baseline if an earlier change affects play.

Build the [native binaries](../../learning.md) at the reference and at this branch. Save the reference executable under `runs/reference`. With both builds available locally, run the comparison offline from this branch.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --pairs 1000 --workers 1 --seed 92010000 \
  --budget 50 --a search --b search-reference --keep all --trace --out runs/trial \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--dynamics","models/research/dynamics.safetensors"]' \
  --b-command '["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/trial
node scripts/parity.mjs --replays runs/trial --save
node scripts/check-native.mjs --replays runs/trial --save
```
