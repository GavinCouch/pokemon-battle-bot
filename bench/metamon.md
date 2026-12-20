# Local Metamon comparison

Use this optional setup only for offline Gen 9 OU tests. The Mac companion and search engine do not depend on Metamon or its weights. The [adapter](metamon_opponent.py) consumes the same public history and side-specific requests as the other benchmark players. It cannot open a connection to Showdown. The commands below obtain separate research dependencies first.

## Environment

We used CPython 3.12 on Apple silicon. Download only the policies you want to test. The four files total about 1.75 GB in addition to the Python environment. Run these commands from the repository root. Review third-party code and model licenses before using them.

```sh
D=runs/opponents
mkdir -p "$D"
git clone https://github.com/UT-Austin-RPL/metamon.git "$D/metamon"
git -C "$D/metamon" checkout --detach 0a00a759c9a4382a2877088d828302ec294a05a5
git clone https://github.com/UT-Austin-RPL/amago.git "$D/mm-amago"
git -C "$D/mm-amago" checkout --detach 0974781a9096ff43df1b708312256f96fc2ab127
git clone https://github.com/UT-Austin-RPL/poke-env.git "$D/mm-poke"
git -C "$D/mm-poke" checkout --detach e1268d270c3f2bd32c7ff5713e01062302020579
uv venv --python 3.12 "$D/mm"
PY="$D/mm/bin/python"
uv pip install --python "$PY" -r "$D/mm-poke/requirements.txt" \
  torch==2.16.0 numpy==2.5.5 gymnasium==0.29.1 gin-config==0.5.0 wandb==0.32.0 \
  einops==0.8.2 tqdm==4.70.2 gym==0.26.2 accelerate==1.16.0 termcolor==3.4.0 \
  lz4==4.4.5 rich==15.0.0 huggingface-hub==2.8.0 datasets==5.2.0 ratarmountcore==0.11.1
uv pip install --python "$PY" --no-deps -e "$D/mm-poke" -e "$D/mm-amago" -e "$D/metamon"
"$PY" bench/check_metamon.py
```

Get the published default checkpoints from [the authors' model repository](https://huggingface.co/jakegrigsby/metamon/tree/ac8e88e7da8dc2a2b85176d88f81fd8854b1445b). The adapter verifies the SHA-256 digest before loading weights, and the upstream loader checks keys and shapes. Keep the model files out of source control.

```sh
BASE=https://huggingface.co/jakegrigsby/metamon/resolve/ac8e88e7da8dc2a2b85176d88f81fd8854b1445b
curl -fLsS "$BASE/alakazam/ckpts/policy_weights/policy_epoch_8.pt" -o "$D/alakazam.pt"
curl -fLsS "$BASE/kadabra4/ckpts/policy_weights/policy_epoch_50.pt" -o "$D/kadabra4.pt"
curl -fLsS "$BASE/kakuna/ckpts/policy_weights/policy_epoch_34.pt" -o "$D/kakuna.pt"
curl -fLsS "$BASE/superkazam/ckpts/policy_weights/policy_epoch_50.pt" -o "$D/superkazam.pt"
```

## Match

Build with `npm ci`, `npm run build` and `npm run engine:build`. Both commands below use the same paired matchup and a soft 100 ms decision target. Change the seed and the output directories for another run. The neural opponent makes one CPU inference per decision, so its actual time depends on hardware and load.

```sh
export PYTHONHASHSEED=0
npm run benchmark -- --format gen9ou --a search --b alakazam --pairs 1 --seed 8202240 --budget 100 --keep all --trace \
  --a-command '["engine/target/release/search","--worlds","8"]' \
  --b-command '["runs/opponents/mm/bin/python","bench/metamon_opponent.py","Alakazam","runs/opponents/alakazam.pt"]' \
  --out runs/check-alakazam
npm run benchmark -- --format gen9ou --a search --b alakazam-strict --pairs 1 --seed 8202240 --budget 100 --keep all --trace \
  --a-command '["engine/target/release/search","--worlds","8"]' \
  --b-command '["runs/opponents/mm/bin/python","bench/metamon_opponent.py","Alakazam","runs/opponents/alakazam.pt","--strict-mask"]' \
  --out runs/check-alakazam-strict
```

To check the neural worker independently from its saved requests, pass the same executable and arguments again. Use the same Python environment and hash seed.

```sh
node scripts/verify-player.mjs runs/check-alakazam b "$PY" bench/metamon_opponent.py Alakazam "$D/alakazam.pt"
```

To use a different checkpoint, replace `Alakazam` with its name below and `alakazam` with the lowercase name throughout the command. Each checkpoint must match its published model configuration and its hash in the [adapter](metamon_opponent.py). The authors provide [training details and comparisons](https://github.com/UT-Austin-RPL/metamon/blob/0a00a759c9a4382a2877088d828302ec294a05a5/README.md#pretrained-models).

| Model | Checkpoint | Size on disk |
| --- | ---: | ---: |
| Kakuna | 34 | 572 MB |
| Superkazam | 50 | 572 MB |
| Alakazam | 8 | 304 MB |
| Kadabra4 | 50 | 304 MB |

## Optional learned lead

For a comparison with learned team preview, use the [upstream Gen 9 OU model](https://github.com/UT-Austin-RPL/metamon/tree/0a00a759c9a4382a2877088d828302ec294a05a5/metamon/backend/team_preview/gen9ou_high_elo_v4) in the pinned checkout above. The adapter verifies the file digest, then calls [Metamon's preview method](https://github.com/UT-Austin-RPL/metamon/blob/0a00a759c9a4382a2877088d828302ec294a05a5/metamon/env/metamon_player.py#L195) with the argmax setting. It supplies the player's own lineup and the opposing preview species. It rejects random replacement leads, invalid permutations and any change in the order of the other five positions.

```sh
export PYTHONHASHSEED=0
npm run benchmark -- --format gen9ou --pairs 1 --workers 1 --seed 8203264 \
  --a hybrid --b kakuna-strict-preview --budget 100 --keep all --trace \
  --b-command '["runs/opponents/mm/bin/python","bench/metamon_opponent.py","Kakuna","runs/opponents/kakuna.pt","--strict-mask","--preview","runs/opponents/metamon/metamon/backend/team_preview/gen9ou_high_elo_v4/best_model.pt"]' \
  --out runs/preview-check
node scripts/verify-player.mjs runs/preview-check b "$PY" bench/metamon_opponent.py \
  Kakuna "$D/kakuna.pt" --strict-mask --preview \
  "$D/metamon/metamon/backend/team_preview/gen9ou_high_elo_v4/best_model.pt"
```

This two-game check tests the integration. For a win-rate estimate, reserve a fresh seed range, use at least 1,000 pairs and publish both players' actual timings. A soft budget can be exceeded. Keep the preview model and masking rules identical across matched comparisons and use separate labels for the random-lead and learned-lead results.

## Port details

- Each process uses one CPU inference thread, one model and a fresh battle parser and hidden state per game. We use the published observation space, reward, legal mask, temperature of 1 and stochastic action selection. The referee never sends the opponent's private team. Without `--preview` we use the default random lead. Our OU protocol selects only the lead and leaves the order of the other five unchanged.
- [AMAGO](https://github.com/UT-Austin-RPL/amago/tree/0974781a9096ff43df1b708312256f96fc2ab127) uses a floating-point trajectory limit. Python 3.12 requires integer bounds in `randint`, so we pass the same limit as an integer. The adapter uses a temporary experiment directory and never trains.
- [The smaller model configuration](https://github.com/UT-Austin-RPL/metamon/blob/0a00a759c9a4382a2877088d828302ec294a05a5/metamon/rl/configs/models/alakazam4.gin) and [the larger configuration](https://github.com/UT-Austin-RPL/metamon/blob/0a00a759c9a4382a2877088d828302ec294a05a5/metamon/rl/configs/models/superkazam.gin) specify a CUDA implementation of attention. Our CPU port rounds keys, queries and values to bfloat16, evaluates scaled dot-product attention over the current position and up to 96 preceding positions, then rounds the result to bfloat16. The [test](check_metamon.py) compares this with an explicit full-sequence calculation across 367 positions, including a cache rollover and reset. Small differences in precision can change sampled plays. We have no GPU equivalence result.
- The [default distribution](https://github.com/UT-Austin-RPL/metamon/blob/0a00a759c9a4382a2877088d828302ec294a05a5/metamon/rl/metamon_to_amago.py) clips probabilities to [0.001, 0.99] after masking. If this selects an invalid order, the adapter follows Metamon's random replacement behavior and flags it as a fallback. The separate `--strict-mask` variant lowers only the floor to zero. Report the two configurations separately.
