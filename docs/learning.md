# Learning from local games

For the primary training format see [Gen 9 OU training, validation and comparisons](ou-learning.md). The guide below covers Gen 9 Random Battle.

Guided search uses two [checkpoints](../models/random/) totaling about 1.2 MB. Policy-only play uses a separate 1.8 MB network. Rust runs all three on the CPU. PyTorch is needed only to train or to compare the two implementations. All examples run offline once the dependencies are installed.

## Play with the shipped weights

Follow the [search build guide](search.md) first. From a clean checkout, the full sequence is

```sh
npm ci
npm test
npm run engine:build
npm run engine:test
npm run benchmark -- --a hybrid --b search --budget 100 --pairs 10 --seed 90254 --workers 2 --out runs/guided
```

The benchmark supports `policy` for the network alone, `search` for Monte Carlo search and `hybrid` for guided search. The standalone policy uses the wider model validated in [4,000 local games](../benchmarks/stage-5/policy-upgrade/). Guided search retains the original actor. The [reported tests](../benchmarks/stage-5/README.md) override the number of sampled teams explicitly. For an app with both engines, see [Mac setup](mac.md).

## What the models see

**One prediction per live request.** The [feature encoder](../engine/src/features.rs) reads only the public history and the acting player's private information. It represents the position with 256 global entries and up to 14 action rows of 128 entries. The rows cover moves with or without Tera and team slots. The legal mask excludes unoffered options. A shared embedding represents identities. The [actor](../learning/network.py) combines each row with the board, pools over legal actions and scores each option in that context. Its other outputs are an estimated result and a distribution over 28 categories for the opponent's next decision. A category describes a switch, Tera, pivot, attack type or kind of support move. It cannot identify a specific switch target. The training label column never enters the network.

**Self-play.** [Python](../learning/train.py) trains with proximal policy optimization (PPO) and generalized advantage estimation. A [Rust extension](../learning/src/lib.rs) handles parallel games. Both seats learn in three quarters of the games. In the rest, one seat plays a frozen policy at different temperatures or follows a tactical score. This gives the learner experience against aggressive, exploratory and older policies. Only the learner's rows receive gradients. The opponent's action becomes a target after both players commit. Forced decisions are excluded from that target. The terminal result supplies the win objective.

**Evaluation inside search.** A separate [value network](../learning/train_value.py) scores both sides of a *simulated* position. A common encoder reads each team, then compares the two orders and subtracts their scores. Swapping the teams flips the sign. A training observer can read both teams after the players have committed in synthetic games. During a real decision this network sees only a hypothetical position built from player-visible facts and independent samples. It cannot read the referee's hidden roster.

**Combining the scores.** [Guided search](../engine/src/guidance.rs) adjusts the root exploration weights using the actor and opposing category scores. The default policy and rival coefficients are 0.57 and 0.30. It gives the symmetric value estimate 65% weight and the handcrafted evaluation 35% at unfinished nodes. A terminal win, loss or draw overrides both. The private-view actor's own result estimate is reported in policy-only mode. The hybrid uses the tree's estimate for the selected action. Those probabilities need calibration against the actual opponent.

### Predicting a move from the other seat

The packaged Random Battle player now runs `--stratified --illusion --reply-weight 0.72 --focus-replies` alongside its two networks. The standalone native worker defaults to a reply weight of zero for reproducibility. On each sampled team it builds a new view for the rival. This gets the public tracker and the rival's hypothetical private request. Revealed Pokémon keep their public identities across switches. A second pass of the same policy predicts individual actions in this view. At the search root each predicted logit relative to the best is clipped to [−10, 0] and weighted by 0.53 times the reply weight. The old score retains a fraction of 1 minus 0.65 times the weight. The distribution used for exploration includes 19% uniform mass on legal choices. The rival's search still explores responses and updates their scores as simulated outcomes arrive.

With `--focus-replies`, the simulated opponent can revisit a promising reply before trying every possible first action. This puts more trials into likely lines when time is short. A low-ranked surprise can be missed. We still try every action available to our player at the root when there is enough time. In the [matched-time test](../benchmarks/stage-5/replies/#focusing-the-opponents-exploration) this change scored 54.55% against the previous player. Two [fresh release comparisons](../benchmarks/stage-5/replies/#release-check-on-two-new-sets-of-teams) with the same engine on both sides scored 58.60% and 59.30%.

[Results against Foul Play and Laplace](../benchmarks/stage-5/replies/) include both a fixed simulation comparison and a separate comparison at 100 ms per decision. To compare both sets of priors on a complete saved run, use `node scripts/score-replies.mjs runs/opponent`. This requires both seat recordings for every pair. Each predictor sees the same observations and samples before the scorer reads either actual choice. The script counts a switch as one category and scores each attack with and without Tera separately. It keeps choices missing from all sampled teams as misses. The different statistic in [the category forecast](../benchmarks/stage-5/opponent/) groups many moves into broader classes.

### Opponents that repeat attacks

Pass `--habits` to the native worker to model a player who keeps selecting the same damaging move. It learns from the current game's public history and keeps ordinary strategic replies in at least one sample. It improved results against one predictable opponent in [matched games](../benchmarks/stage-5/habits/). It remains optional because players who switch plans can punish this assumption.

### A possible disguise

In a Gen 9 Random Battle, the apparent species may be a teammate copied by Zoroark. Guided search enables `--illusion` after [two matched tests](../benchmarks/stage-5/illusion/) found an advantage in games with an opposing Illusion user. The flag lets the [tracker](../engine/src/illusion.rs) try a different identity after a direct move conflicts with the apparent species and fits just one possible Zoroark form. A copied move, a switch or an inconclusive set of moves is insufficient. The move pool comes from a finite sample, so this can still be wrong. The engine keeps the projection separate from Showdown's requests and legal actions. It attributes a departing attacker's moves to the inferred form unless an actual reveal superseded it.

The [saved example](../benchmarks/stage-5/examples/52106506-1.json.gz) shows what changes. On turn 9 the opponent still appears to be Excadrill. After Bitter Malice the worker considers Zoroark-Hisui, uses Knock Off on turn 10 and remembers only Earthquake when the real Excadrill returns. The one- and three-thread tests run with fixed simulation counts.

```sh
node scripts/score-coverage.mjs runs/guided --illusion
node scripts/test-disguises.mjs runs/disguises 1000 80310000
node scripts/check-identities.mjs runs/disguises
```

The second script selects games with an opposing Illusion user. Each seed is played twice with the same teams, seat, opponent and search work, changing only the detector. It checks both replays and compares each proposed identity with the rival's active request after both choices have been made, when available. This test measures a selected subset of battles. It cannot establish the overall win rate.

## Verify or retrain

Use Python 3.12 in a clean virtual environment. These commands assume the default Cargo target directory. The training run used Apple silicon with the PyTorch MPS backend. Select `cpu` or `cuda` where appropriate. Run everything from the project root.

```sh
mkdir -p runs
python3.12 -m venv runs/learning-env
source runs/learning-env/bin/activate
python -m pip install 'maturin>=1.10,<2' 'numpy>=2' 'torch>=2.6' 'safetensors>=0.5'
(cd learning && maturin develop --release --locked)
python learning/test_models.py
python learning/check_inference.py engine/target/release/policy models/random/policy.safetensors
python learning/check_inference.py engine/target/release/policy models/random/standalone.safetensors
python learning/check_value.py engine/target/release/value_check models/random/value.safetensors
```

For a small training run use `python learning/train.py --out runs/small --device cpu --batch 64 --horizon 8 --minibatch 256 --updates 3 --threads 2 --evaluate 0`. To repeat the larger experiment, use the recorded [configuration](../benchmarks/stage-5/training/config.json). The first command below saves a checkpoint every 500 updates. Keep several GB free for the datasets. Use fresh output paths.

```sh
python learning/train.py --out runs/ppo-b --device mps --diverse --decay \
  --batch 1024 --horizon 32 --minibatch 8192 --threads 7 --torch-threads 2 \
  --epochs 2 --width 128 --updates 8000 --seed 2388176 --report 25 --freeze 400 \
  --save 100 --evaluate 250 --lr 0.00047 --clip 0.18 --entropy 0.011 \
  --gamma 0.998 --gae 0.94 --prior 3.5 --old-fraction 0.25
engine/target/release/selfplay runs/ppo-b/step-1000.safetensors \
  runs/early.bin 200000 17133236 4 4 0 2
engine/target/release/selfplay runs/ppo-b/step-1500.safetensors \
  runs/teacher.bin 40000 29110372 4 4 512 3 runs/choices.bin
python learning/train_value.py runs/early.bin runs/teacher.bin \
  --width 128 --epochs 12 --threads 2 --batch 4096 --out runs/value.safetensors
python learning/check_value.py engine/target/release/value_check runs/value.safetensors runs/teacher.bin
python learning/imitate.py runs/choices.bin --init runs/ppo-b/step-6000.safetensors \
  --out runs/imitation.safetensors --batch 2048 --epochs 10 --threads 2
```

These commands reproduce the experiment design with the current code. The original policy was trained during development and the original value logs used 258 columns. The current generator writes 386 columns, including extra matchup features. The 128-input model reads the first 128 features of each side. Pass `--columns 258` to the value trainer only for the older files. Hardware, parallel floating-point operations and changes in simulator reconstruction can alter the trained weights. For an exact copy use the versioned checkpoints.

## Learning from recorded searches

Use completed **local** Gen 9 Random Battle runs recorded with `--keep all --trace`. The [converter](../scripts/replay-teacher.mjs) rebuilds each player’s history and gives the encoder only that seat’s request and visible events. It reads the recorded action after the observation is encoded, verifies legality and skips forced choices and fallbacks. The labels are the chosen action, search estimate and eventual outcome. The final result is oriented to the player during training.

```sh
npm run benchmark -- --a hybrid --b search --pairs 20 --seed 8001000 --workers 2 \
  --budget 100 --keep all --trace --out runs/teachers
node scripts/replay-teacher.mjs runs/teachers.bin 20 9913000 ab@runs/teachers
python learning/imitate.py runs/teachers.bin --init models/random/policy.safetensors \
  --out runs/student.safetensors --epochs 2 --lr 0.00015 --threads 2 --batch 1024
```

The converter takes a new file, a pair count per source, a shuffle seed and one or more paths. Use `a@` or `b@` to learn from just one search player and `ab@` for both. Each source must contain at least the requested number of pairs. Use a multiple of 20 so the 5% validation split keeps both games of each matchup together. The converter rejects overlapping seeds and checks every recorded choice, outcome and public event. Keep the entire training and validation seed range out of later head-to-head evaluations. The example is a small functional test.

## Model changes and safeguards

- [The model loader](../src/models.ts) checks the packaged file size, SHA-256 digest, format, revision and architecture. Native inference also verifies metadata, tensor layouts and finite weights. Search still runs in the app if the learned files are missing or stale and the search binary is compatible.
- The [fixed-work tests](../scripts/check-models.mjs) compare the same decisions with one and three threads and perturb information hidden from the acting player. Other tests cover malformed checkpoints, side swapping, legal masks, delayed effects and unavailable moves.
- To test new files, pass the worker explicitly, for example `--a trial --a-command '["engine/target/release/hybrid","--policy","runs/ppo-b/step-8000.safetensors","--value","runs/value.safetensors","--worlds","8"]'`. Keep separate seeds for development and final comparisons. Recheck against the latest Showdown revision before changing the packaged hashes. A better training metric alone does not establish stronger play.

Keep all training and tests local. See the [website guide](website.md) for the rules on AI assistance and the risk of a ban.
