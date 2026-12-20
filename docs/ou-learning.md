# Training for Gen 9 OU

The goal is to improve the decision made for a real player view in **Gen 9 OU**. Development uses fast local simulations. Final comparisons use the separately pinned Showdown simulator with the same initial teams, battle randomness and both seat assignments. A strong training score alone does not promote a checkpoint.

## Use the included model

The app chooses [OU weights](../models/ou/) on an OU player seat. The Random Battle model stays available in its own format. Either format can fall back to the independent search binary if its actor is missing or invalid. Other formats use [tactical evaluation](formats.md).

After `npm ci && npm run build && npm run engine:build`, compare guided search and plain search locally.

```sh
npm run benchmark -- --format gen9ou --a hybrid --b search --budget 100 \
  --pairs 10 --seed 8446300 --keep all --trace --out runs/ou-example
```

Use `--a policy` to run the OU actor without search. [Development results](../benchmarks/stage-6/ou/learning/) and [paired Showdown comparisons](../benchmarks/stage-6/ou/guidance/) measure different things.

## Separate the data

Use the [learning build instructions](learning.md) to install Python, PyTorch and the Rust extension, then build the native binaries. All commands below run from the repository root after setup. No opponent accounts, remote matches or web server are needed.

```sh
node scripts/ou-train-pool.mjs runs/ou-train.json.gz train 16384
node scripts/ou-train-pool.mjs runs/ou-dev.json.gz dev 2048
python -m unittest discover -s learning
```

Both files contain six-member teams drawn from independent Showdown Battle Factory streams. Every roster must pass the current OU validator after packing and unpacking. The first training draw rejected 5,650 teams and the development draw rejected 713. Their random seeds differ from the team tournament, opponent prior and Showdown benchmarks. The generators can still produce similar sets. The trainer checks the split, rules revision and exact roster overlap before starting. The training source and the held-out development source must stay separate.

## Policy

Start from the smaller Random Battle actor to transfer tactical features. In the OU environment, players receive their own private request plus public preview species and battle history. Preview is resolved by random ordering during training to expose the network to varied openings. The deployed player uses the [lead selector](../src/tactics/lead.ts). Only the 14 singles move, Tera and switch choices enter the policy. A waiting seat is excluded from the action loss. The environment rejects unresolved team preview masks.

```sh
python learning/train.py --ou-pool runs/ou-train.json.gz --ou-dev runs/ou-dev.json.gz \
  --init models/random/policy.safetensors --out runs/ppo-ou-a --seed 3125610 \
  --updates 6000 --report 25 --save 50 --freeze 250 --old-fraction 0.25 \
  --width 128 --threads 3 --torch-threads 1 --batch 768 --horizon 32 --minibatch 6144 \
  --evaluate 500 --device mps --lr 0.00021 --diverse --decay --entropy 0.012 \
  --gae 0.94 --aux 0.025 --legal-kl 0.0007
```

[Proximal policy optimization](learning.md) uses updated self-play and frozen earlier policies, an auxiliary opponent prediction objective and an exploration penalty over the legal choices. The trainer saves OU weights with their own format and simulator revision. Use `--device cpu` on machines without Metal. Training throughput, timing and floating-point results depend on the hardware.

For example, evaluate the first frozen checkpoint against the initialization and compare the Rust policy to PyTorch on real Showdown requests. The comparison reports paired results and counts unresolved games separately. It is a development measurement.

```sh
ACTOR=runs/ppo-ou-a/step-250.safetensors
BIN=engine/target/release
python learning/compare.py models/random/policy.safetensors "$ACTOR" \
  --ou-dev runs/ou-dev.json.gz --device mps --pairs 2048 --threads 2 --batch 1024
python learning/check_inference.py "$BIN/policy" "$ACTOR"
```

## Position evaluator

Generate positions from a different set of seeded OU games. The evaluator observes complete simulated positions. It sees only sampled opponents during actual search. Train on the first 95% of games, hold out whole games for validation and check that exchanging the sides negates the score. A 200,000-game file takes several GB. A pilot can use 512 games and three epochs.

```sh
"$BIN/selfplay" "$ACTOR" runs/ou-200k.bin 200000 84600000 2 4 0 8 --ou-pool runs/ou-train.json.gz
VALUE=runs/ou-v1.safetensors
python learning/train_value.py runs/ou-200k.bin --format gen9ou --out "$VALUE" \
  --epochs 12 --width 128 --threads 1 --batch 4096
python learning/check_value.py "$BIN/value_check" "$VALUE" runs/ou-200k.bin
node scripts/check-ou-learning.mjs "$ACTOR" "$VALUE" "$BIN"
```

The last check rejects mismatched formats and tests one and three threads at a fixed simulation count. A pilot using an earlier actor and a small OU critic returned the same legal order at all 317 post-preview requests.

## Promotion matches

With explicit commands, name the workers `search` and `search-reference` so both use identical preview logic. For a short local test, run the following after building the checkpoints.

```sh
npm run benchmark -- --format gen9ou --pairs 10 --seed 8446300 --budget 100 --a search --b search-reference \
  --a-command '["engine/target/release/hybrid","--ou-policy","runs/ppo-ou-a/step-250.safetensors","--ou-value","runs/ou-v1.safetensors","--stratified","--reply-weight","0.72","--worlds","8"]' \
  --b-command '["engine/target/release/search","--worlds","8"]' \
  --keep all --trace --out runs/ou-guided
```

The Rust worker rejects Random Battle files passed as OU files and vice versa. `--ou-transfer` explicitly permits using Random Battle weights via `--policy` or `--value` for a controlled OU comparison. In this mode the worker accepts only OU requests. The flag is useful for isolating the value of fine-tuning from the effect of adding neural guidance in the first place. Passing the wrong checkpoint or an unrecognized rules revision is an error.

## Isolating the value of a lead

A team that wins often can make its lead look unusually good. To isolate the opening choice, the [simulator](../engine/src/bin/selfplay.rs) samples two possible leads for each player and plays all four combinations with the same two rosters, battle seed, policy and initial random streams. Subsequent decisions can consume randomness in different orders. Each player gets only its own observations. The training file records the two roster indices, lead indices, result, truncation flag and turn count.

The [trainer](../learning/train_lead.py) compares the outcomes of two leads against the same opposing lead, then repeats from the other side. It removes groups with unfinished games and duplicate team pairings. It divides the remaining groups into 80% training, 10% validation and 10% testing. Teammates and sets can recur across groups. Only the final paired Showdown test uses a separate team generator stream.

The [input table](../scripts/ou-lead-table.mjs) combines the lead’s own moves, item, ability, matchup and stats with an opposing species from the public preview. Showdown applies its standard form masking. The 16,384-team pool produced 592 distinct private sets and 55 preview species. Each pairing has 64 features plus the two species indicators. A shared network with 48 and 16 hidden units learns to predict the change in outcome. At runtime the [selector](../src/tactics/opening.ts) averages over possible opposing leads with equal weights or public OU lead rates. Its output ranks choices. It does not estimate an absolute win probability. Unknown species and incomplete previews use the tactical selector.

After running the OU policy trainer above, generate the data and check the opening model locally.

```sh
BIN=engine/target/release
ACTOR=runs/ppo-ou-a/step-750.safetensors
"$BIN/selfplay" "$ACTOR" runs/lead-512k.bin 512000 86400000 2 16 0 8 \
  --ou-pool runs/ou-train.json.gz --openings runs/lead-512k.csv
node scripts/ou-lead-table.mjs runs/ou-train.json.gz runs/table.json.gz
python learning/train_lead.py runs/table.json.gz runs/lead-512k.csv runs/lead.json
node -e 'require("./dist/src/tactics/opening").readOpenings("runs/lead.json")'
```

The last command verifies the revision, shape and PyTorch reference predictions. For a short trial, pass through identical worker arguments after preview. Use a larger paired comparison for a strength claim. No opponent weights or true opposing set are inputs to the selector.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --a preview --b search \
  --a-command '["node","scripts/ou-preview.mjs","runs/lead.json","usage","engine/target/release/search","--worlds","8","--nodes","1024"]' \
  --b-command '["engine/target/release/search","--worlds","8","--nodes","1024"]' \
  --seed 87080100 --pairs 10 --keep all --trace --out runs/lead-trial
```

The [1,000-pair preview trial](../benchmarks/research/leads/) found no reliable gain over the current lead selector. Its 49.50% score includes all 2,000 local Showdown games. The archived comparison uses the same guided search after preview for both players.
