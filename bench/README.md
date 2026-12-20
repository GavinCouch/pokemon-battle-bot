# Local comparisons

See [Metamon on CPU](metamon.md) for the Alakazam, Kadabra4, Kakuna and Superkazam checkpoints, the optional learned lead and the CPU attention checks.

Run `npm ci` and `npm test` in the project root. These commands reproduce the baseline comparisons on the pinned Showdown simulator.

```sh
npm run benchmark -- --pairs 1000 --workers 6 --seed 202610000 --out runs/baseline
python3.12 -m venv .venv
.venv/bin/python -m pip install 'poke-env==0.17.0'
PYTHONHASHSEED=0 npm run benchmark -- --pairs 1000 --workers 5 --seed 202612000 \
  --a damage --b simple --b-command '[".venv/bin/python","bench/poke_env_bot.py","simple"]' \
  --out runs/heuristic
npm run replay -- runs/heuristic/202612000-1.json.gz
```

The [poke-env](https://github.com/hsahovic/poke-env/tree/3a896fe58dae42b44fc7ec236b29d2170bbc464c) adapter uses the published `SimpleHeuristicsPlayer` or `MaxBasePowerPlayer` (pass `power` in place of `simple`). It creates a fresh player and a battle for each game with listening disabled. Only that player's private channel and choice request reach the adapter. The adapter translates move IDs and Pokémon names to slot numbers.

## Reading the evidence

- The unit of comparison is a **pair**. Each seed supplies teams and initial random streams for two games with the players reversed. Decisions can change which random draws occur later. A player resets between games.
- A win scores 1, a loss 0, and a tie ½. The score margin equals A’s score minus B’s. We resample complete pairs with replacement 10,000 times for percentile 95% intervals. A constant sample produces a degenerate interval. This cannot establish perfection.
- `summary.json` reports player A's results, decision latency including transport, fallback count, total turns, and the Node process peak resident memory in KiB. External workers have their own memory footprint. `pairs.jsonl` records the two results per seed in order. Event counts such as critical hits identify the side named by Showdown’s event, which is the target for a critical hit.
- `--budget 1000` requests 1,000 milliseconds per decision for both players. The runner counts overruns, allows workers to finish and aborts a stalled process. An error, illegal command, or diverging replay aborts the comparison. Neither player earns a win from a crash. Report overruns and any recovery policy when comparing bots.
- `--current` requires the reviewed simulator revision to match upstream. Leave it off to reproduce old results offline. `--keep losses` retains A's losses. `--keep none` still verifies every replay in memory. `--trace` saves matching decision records separately. Use a new directory per run.

### Comparing two versions against one opponent

Run both versions as player A. Use the same opponent, format, simulator, starting seed, number of pairs, budget and hardware allowance. For comparisons at a fixed number of simulations, set the same `--nodes` on both versions. Use `node scripts/compare-runs.mjs runs/before runs/after` to compute the score change and a 95% interval. It checks the results, seed alignment, opponent name, budget and revision. Check the actual worker commands separately. A matching player name cannot verify its binary or weights.

The calculation resamples a seed with all four games attached. The two versions face the same teams from each seat. A win gained in one seat and lost in the other cancels in that seed's mean. Counts of improved and worsened games include changes to or from a draw. A degenerate interval means the observed changes are identical across all seeds. With very few changed outcomes, the data give little information about the probability of a future regression.

## Resuming a long benchmark

Start with `--trace --keep all --out runs/my-test` and a fresh directory. After an interruption, repeat the same command with `--resume`. You can change the worker count. The runner requires the same player labels, command strings, seed range, format, Showdown revision, Node version, CPU type and budget. It stores a digest of the settings. **Keep the same player executables, models and source versions.** The digest cannot detect an in-place replacement of a dependency. Start another run after changing a player.

For each saved game the runner reconstructs the complete Showdown replay, checks every trace entry against it and rebuilds timing statistics. It refuses corrupt recordings and completed runs. If the interruption left only a trace, it keeps the partial trace separately and reruns that game. Only a complete set of pairs receives a summary. A resumed report includes the number of recovered games and elapsed time including interruptions. `wallSeconds` measures the final process. Keep `--current` to repeat the upstream revision check on restart.

## Local player protocol

Only run trusted programs. A player is a normal local process with your user permissions. Pass an explicit JSON array of executable and arguments to `--a-command` or `--b-command`. No shell evaluates it. Use standard input and output for newline-delimited JSON and standard error for diagnostics.

1. A `start` message has `id`, `op`, `format`, `revision`, `side`, an independent player `seed` and `budgetMs`. Clear all per-match memory. Reply with the same `id` and `ready: true`.
2. A `decide` message provides `id`, `op`, the private `request`, the player's cumulative `events`, a list of `legal` action strings and `budgetMs`. Reply with `id` and one `action`. Optional fields include `reason`, `probability`, `nodes` and `fallback`. A newly discovered trap can cause a corrected request before the turn advances.
3. Return an `error` field to stop the run. Exit on end of input. The runner never reads commands from replay files.

## Search opponents

These adapters run the upstream decision code in isolated local processes. They do not log into Showdown. Use Python 3.12, Git, a C compiler, Rust with Cargo and separate virtual environments. Review third-party code before running it. Put upstream checkouts and temporary environments in a fresh `runs/opponents` directory, ignored by Git. Prepare dependencies while connected to the Internet.

```sh
mkdir -p runs/opponents
D=runs/opponents
git clone https://github.com/pmariglia/foul-play.git "$D/foul"
git -C "$D/foul" checkout --detach 8f541f80f91f960603673796559f796b10ccf0fb
python3.12 -m venv "$D/foul-env"
"$D/foul-env/bin/python" -m pip install --upgrade pip
"$D/foul-env/bin/python" -m pip install --no-binary=poke-engine -r "$D/foul/requirements.txt"
mkdir -p "$D/foul/fp/data/pkmn_sets_cache"
curl -fsSL https://pkmn.github.io/randbats/data/full/gen9randombattle.json \
  -o "$D/foul/fp/data/pkmn_sets_cache/gen9randombattle.json"
shasum -a 256 "$D/foul/fp/data/pkmn_sets_cache/gen9randombattle.json"

git clone https://github.com/influxtion/Laplace-Pokemon-Showdown-AI.git "$D/laplace"
git -C "$D/laplace" checkout --detach 82bf547933f18ff4b4778dc8795e3a33eb860e60
python3.12 -m venv "$D/laplace-env"
"$D/laplace-env/bin/python" -m pip install --upgrade pip
"$D/laplace-env/bin/python" -m pip install 'poke-env==0.15.0' 'numpy==2.5.5' 'torch==2.16.0'
"$D/laplace-env/bin/python" -m pip install --no-binary=poke-engine 'poke-engine==0.0.47' \
  '--config-settings=build-args=--features poke-engine/terastallization --no-default-features'
mkdir -p "$D/laplace/server/data/random-battles/gen9"
cp .showdown/dist/data/random-battles/gen9/sets.json "$D/laplace/server/data/random-battles/gen9/sets.json"
```

- [Foul Play](https://github.com/pmariglia/foul-play/tree/8f541f80f91f960603673796559f796b10ccf0fb) uses poke-engine 0.0.48 with Terastallization. The Random Battle set cache is a moving feed. Our copy had SHA-256 `86d7614621c09ab289cdae6a0f2b45a7d12474d70f25fa114a6b44780fdb1351`. Record differences if the feed changes. The adapter uses the normal protocol handler, mode, datasets, search and move selection. For one worker it substitutes a single thread for creating fresh macOS processes on every move.
- [Laplace 1.1](https://github.com/influxtion/Laplace-Pokemon-Showdown-AI/tree/82bf547933f18ff4b4778dc8795e3a33eb860e60) uses its v5 value model, joint sets, turn-order and item clues, adaptive search and mixed root selection. We verify the model checksum and load weights only. The adapter requests one worker, serial sampled worlds and a single search thread. It can also load the [older flat source tree](https://github.com/philmantatsky/Laplace-Pokemon-Showdown-AI/tree/3fd166f36d3c488d651e384502b257e3c6099ea8), which lacks the adaptive allocation and item scan. Label results with the revision tested.
- Both adapters reserve 26 ms for translation and other overhead. Foul Play divides the remainder between two searches or four half searches. Laplace uses up to eight base samples, doubling the count at half the duration on some low-information turns in 1.1. One available action skips search. These are soft limits. Wall time includes transport, Python work, scheduling, and any overruns. Pinning seeds reproduces the starting teams. Timing and internal sampling can change the game.
- If the upstream policy has no Revival Blessing target action, the adapter selects the first legal target. An impossible Tera order can keep the same move without Tera. Both are marked as fallbacks. The audit also reports the score if every game with an opponent fallback is awarded to that opponent. Laplace exposes failed individual world samples separately from whole-turn fallback.

For **Gen 9 OU**, prepare the [separate OU caches](prepare_ou.py) for Foul Play. These files are pinned by hash and the installer refuses to overwrite different data. If a feed changes, supply a directory of the four original JSON downloads as the second argument, or review and revalidate the new data before updating the pins.

```sh
"$D/foul-env/bin/python" bench/prepare_ou.py "$D/foul"
npm run benchmark -- --format gen9ou --a search --b foul --pairs 1 --budget 1000 --keep all --trace \\
  --b-command '["runs/opponents/foul-env/bin/python","bench/foul_play.py","runs/opponents/foul"]'
```

The OU adapter calls the upstream Standard Battle preview with all six public opponent species, the bot's own private request, and its normal OU datasets. It captures the selected lead in memory. Both players know their own exact stats through the request. The adapter supplies no original import string, opponent set, match seed or other private information. Foul Play uses its normal damage inference and runs one or two searches serially. The adapter splits the remaining allowance between those searches, leaving 20 ms for overhead and requesting at least 8 ms per state. Inference alone can exceed the allowance in some positions. Report wall times alongside results.

### Fouler Play

[Fouler Play](https://github.com/RJW34/fouler-play/tree/d17126135127aac0404c5badf9a7d832ba702375) is a separate fork. Its [local adapter](fouler_play.py) calls the fork's preview selector in memory and its standard `eval` policy on the player's own requests. The fork can use forced lines, an endgame solver, MCTS or a blend of MCTS and a one-turn evaluation. No language model or remote service participates. The adapter blocks outgoing Python sockets, resets the opponent model between games and records the decision mode on each searched turn.

Set up the two Foul Play caches above first. The adapter verifies the prepared files and uses the November 2026 usage snapshot even when run in another month. Use another Python environment for the fork's engine version.

```sh
D=runs/opponents
git clone https://github.com/RJW34/fouler-play.git "$D/fouler"
git -C "$D/fouler" checkout --detach d17126135127aac0404c5badf9a7d832ba702375
python3.12 -m venv "$D/fouler-env"
"$D/fouler-env/bin/python" -m pip install --upgrade pip
"$D/fouler-env/bin/python" -m pip install 'requests==2.33.0' 'websockets==14.1' \
  'python-dateutil==2.8.0' 'psutil==6.1.1' 'aiohttp==3.10.11' \
  'python-dotenv==1.0.1' 'cryptography==49.0.0'
"$D/fouler-env/bin/python" -m pip install --no-binary=poke-engine 'poke-engine==0.0.46' \
  '--config-settings=build-args=--features poke-engine/gen9,poke-engine/terastallization --no-default-features'
mkdir -p "$D/fouler-data/pkmn_sets_cache" "$D/fouler-data/smogon_stats_cache"
cp -R "$D/foul/fp/data/pkmn_sets_cache/gen9ou" "$D/fouler-data/pkmn_sets_cache/"
cp "$D/foul/fp/data/pkmn_sets_cache/gen9randombattle.json" "$D/fouler-data/pkmn_sets_cache/"
cp "$D/foul/fp/data/smogon_stats_cache/gen9ou-0.json" "$D/fouler-data/smogon_stats_cache/2026-11-gen9ou-0.json"
npm run benchmark -- --format gen9ou --a search --b fouler --pairs 1 --budget 1000 --keep all --trace \
  --b-command '["runs/opponents/fouler-env/bin/python","bench/fouler_play.py","runs/opponents/fouler","runs/opponents/fouler-data"]' \
  --out runs/check-fouler
```

The adapter requests one worker. It gives the upstream decision loop the remaining local allowance after 12 ms for transport and the time already spent updating its view. Sampling, evaluation and cleanup sometimes overrun. The adapter counts the fork's own emergency decisions and forced-switch overrides as fallbacks. If the fork orders a disabled move, the adapter asks its own request-aware emergency policy for a replacement and logs the rejected order. The referee still checks the resulting command against the live legal list.

### Example Random Battles

After building the engine, try two local games against each Random Battle opponent. Change the output directory before repeating.

```sh
export PYTHONHASHSEED=0 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
npm run benchmark -- --a search --b foul --pairs 1 --budget 100 --keep all --trace \
  --b-command '["runs/opponents/foul-env/bin/python","bench/foul_play.py","runs/opponents/foul"]' \
  --out runs/check-foul
npm run benchmark -- --a search --b laplace11 --pairs 1 --budget 100 --keep all --trace \
  --b-command '["runs/opponents/laplace-env/bin/python","bench/laplace.py","runs/opponents/laplace"]' \
  --out runs/check-laplace
```

### Japlace with a locally trained policy

The pinned [Xyqc/japlace fork](https://github.com/Xyqc/japlace/tree/bd7e66bab116a34f9f35469770b2a931debf20b6) includes its own Rust engine, a value model and a trainer for an optional policy. This revision leaves out the policy weights. The following experiment uses its training code with our local demonstrations. A score for this setup applies only to the resulting local player.

Build the fork's engine in its own environment to avoid replacing Laplace's engine module. Run the commands in the same shell from this repository's root.

```sh
D=runs/opponents
mkdir -p "$D"
git clone https://github.com/Xyqc/japlace.git "$D/japlace"
git -C "$D/japlace" checkout --detach bd7e66bab116a34f9f35469770b2a931debf20b6
J=$D/japlace/Laplace-Pokemon-Showdown-AI
mkdir -p "$J/server/data/random-battles/gen9"
cp .showdown/data/random-battles/gen9/sets.json "$J/server/data/random-battles/gen9/"
python3.12 -m venv "$D/ja-env"
P=$D/ja-env/bin/python
"$P" -m pip install 'poke-env==0.15.0' 'numpy==2.5.5' 'torch==2.16.0' 'maturin==1.16.0'
(
  . "$D/ja-env/bin/activate"
  cd "$D/japlace/poke-engine-main/poke-engine-py" &&
    maturin develop --release --no-default-features --features poke-engine/gen9,poke-engine/terastallization
)
```

For data collection both players use four sampled teams, two threads and a 60 ms search allowance per sample. Each observer receives only its own player feed. The [collector](../scripts/opponent-selfplay.mjs) verifies each game before saving it. It can resume a run by verifying existing files. The [converter](japlace_dataset.py) assigns both seats of a game to the same split and uses end-of-game reveals only as training targets. The fork's trainer holds out 10% of the games. Wall clocks and sampled teams introduce variation between runs.

```sh
PYTHONHASHSEED=0 node scripts/opponent-selfplay.mjs runs/ja-500 53800000 500 "$P" bench/laplace.py "$J" collect
"$P" bench/japlace_dataset.py runs/ja-500 runs/ja-corpus 53800000 500
PYTHONPATH="$J/src" "$P" -c '
import torch
torch.set_num_threads(2)
import laplace.cli.train_policy as t
t.DATA_GLOB = "runs/ja-corpus/chunk_*.npz"
t.MODEL_PATH = "runs/ja-corpus.pt"
t.main()
' --epochs 30
npm run benchmark -- --a hybrid --b japlace --seed 52136000 --pairs 1 --budget 1000 --trace --keep all \
  --b-command '["runs/opponents/ja-env/bin/python","bench/laplace.py","runs/opponents/japlace/Laplace-Pokemon-Showdown-AI","runs/ja-corpus.pt"]' \
  --out runs/check-japlace
```

During evaluation the fork gets the same one-thread settings and time allocation as Laplace 1.1. The [adapter](japlace_policy.py) disables early resignation for complete games, counts policy evaluations in each trace and stops on policy encoding errors. Use `base` as the last worker argument to play with the fork's value model alone.

## More offline opponents

The following Python adapters use poke-env to read one player's messages with networking disabled. Give each bot a fresh Python 3.12 environment in its own directory. Start with `D=runs/opponents` and create the parent directory as above. All commands run from this project's root.

### ShowdownRL

[ShowdownRL](https://github.com/AnanmayS/ShowdownRL/tree/2f3553e3c6eb85e80f10766801b871c24d06b02e) uses its `search_policy` with the default four sampled teams, visit-share aggregation and zero prior mixing. Search gets a quarter of the remaining time per sample after reserving 26 ms. The adapter checks the packaged `best.zip` digest and loads only the PyTorch policy tensors for the behavior-cloning fallback. Trace output counts failed samples, fallbacks, unmapped choices and engine iterations.

```sh
git clone https://github.com/AnanmayS/ShowdownRL.git "$D/showdownrl"
git -C "$D/showdownrl" checkout --detach 2f3553e3c6eb85e80f10766801b871c24d06b02e
python3.12 -m venv "$D/rl-env"
"$D/rl-env/bin/python" -m pip install 'numpy==2.5.5' 'poke-env==0.17.0' 'torch==2.16.0'
"$D/rl-env/bin/python" -m pip install --no-binary=poke-engine 'poke-engine==0.0.48' \
  '--config-settings=build-args=--features poke-engine/terastallization --no-default-features'
npm run benchmark -- --a search --b showdownrl --budget 1000 --pairs 1 --keep all --trace \
  --b-command '["runs/opponents/rl-env/bin/python","bench/showdown_rl.py","runs/opponents/showdownrl"]' \
  --out runs/check-showdownrl
```

### Showdown Brain

[Showdown Brain](https://github.com/Blueshadow0107/showdown-brain/tree/a8b4e1a6828391150b1655b7f40da1ee98e93d46) uses its singles self-play settings, the v2 LightGBM win model and v2 features. The public checkout omits the optional `data/pi2_*` files. Its upstream agent uses uniform weights over the opposing moves in this case. Trace rows include `pi2`, the number of candidate evaluations and any exceptions caught by the original player. An entire failed decision aborts the run. LightGBM on macOS needs an OpenMP runtime such as libomp.

```sh
git clone https://github.com/Blueshadow0107/showdown-brain.git "$D/brain"
git -C "$D/brain" checkout --detach a8b4e1a6828391150b1655b7f40da1ee98e93d46
python3.12 -m venv "$D/brain-env"
"$D/brain-env/bin/python" -m pip install 'lightgbm==4.7.0' 'scikit-learn==1.10.0' \
  'numpy==2.5.5' 'poke-env==0.17.0'
OMP_NUM_THREADS=1 npm run benchmark -- --a search --b brain --budget 1000 --pairs 1 --keep all --trace \
  --b-command '["runs/opponents/brain-env/bin/python","bench/brain.py","runs/opponents/brain"]' \
  --out runs/check-brain
```

### Chronoquazicalar

[Chronoquazicalar](https://github.com/TurboRx/Chronoquazicalar/tree/c6c636a9abbe8448bddb30ec4e2c66da03627026) runs its ChronosPlayer, [PPO checkpoint](https://huggingface.co/TurboRx/Chronoquazicalar/tree/5eccfc4c936f90df888f0791b218b150a3d6f3a7), built-in knockout checks, early-game bypass, heuristics and belief-world search on JAX CPU. The adapter supplies an independent random seed to the sampler and caps the player's time request at the remaining budget. Its minimum time per sampled world, dispatch and compilation overhead can cause overruns. A decision with zero search iterations can be a normal heuristic or policy decision. JAX compilation is warmed up at startup. The CPU setting disables multithreaded Eigen, though JAX may use additional runtime threads.

```sh
git clone https://github.com/TurboRx/Chronoquazicalar.git "$D/chrono"
git -C "$D/chrono" checkout --detach c6c636a9abbe8448bddb30ec4e2c66da03627026
python3.12 -m venv "$D/chrono-env"
"$D/chrono-env/bin/python" -m pip install 'flax==0.12.12' 'jax==0.12.1' 'jaxlib==0.12.1' \
  'numpy==2.5.5' 'optax==0.2.9' 'scipy==1.18.1' 'poke-env==0.17.0' 'requests==2.34.2'
curl -fsSL https://huggingface.co/TurboRx/Chronoquazicalar/resolve/5eccfc4c936f90df888f0791b218b150a3d6f3a7/checkpoint_latest.pkl \
  -o "$D/chrono.pkl"
npm run benchmark -- --a search --b chrono --budget 1000 --pairs 1 --keep all --trace \
  --b-command '["runs/opponents/chrono-env/bin/python","bench/chrono.py","runs/opponents/chrono","runs/opponents/chrono.pkl"]' \
  --out runs/check-chrono
```

The adapter verifies the file's SHA-256 digest before reading the 137 raw float32 arrays in sorted JAX order. It never executes the serialized commands. A changed digest, wrong tensor count, shape mismatch or nonfinite weight stops startup. Use the exact revision above.

### FutureSightBot

The public [FutureSightBot](https://github.com/prayush-sinha/pokemon-showdown-bot/tree/bf353b2bef43138d8fd2b3bd674606d2062b5b40) uses expectiminimax, damage observations and usage priors. Its optional policy files are absent at this revision. We run its depth-two search, with the lower of its default 500 ms and the benchmark's target. The adapter supplies the bot's default Gen 9 OU priors for Random Battle from two checksum-verified [pkmn/smogon files](https://github.com/pkmn/smogon/tree/d3dba7e6be4c9338dedb1994ab4ade02562b00a7/data). A failed search stops the run. Audit records distinguish an upstream empty result, a Revival Blessing target and an unavailable Tera. All setup downloads happen before the match.

```sh
git clone https://github.com/prayush-sinha/pokemon-showdown-bot.git "$D/future"
git -C "$D/future" checkout --detach bf353b2bef43138d8fd2b3bd674606d2062b5b40
mkdir -p "$D/future/.cache"
for kind in stats sets
do
  curl -fsSL "https://raw.githubusercontent.com/pkmn/smogon/d3dba7e6be4c9338dedb1994ab4ade02562b00a7/data/$kind/gen9ou.json" \
    -o "$D/future/.cache/gen9ou_$kind.json"
done
python3.12 -m venv "$D/future-env"
"$D/future-env/bin/python" -m pip install 'poke-env==0.17.0' 'numpy==2.5.5' 'requests==2.34.2'
PYTHONHASHSEED=0 npm run benchmark -- --a hybrid --b futuresight --budget 500 --pairs 1 --keep all --trace \
  --b-command '["runs/opponents/future-env/bin/python","bench/future_sight.py","runs/opponents/future"]' \
  --out runs/check-future
```

### Deterministic Node.js opponents

The two adapters use the upstream state trackers and decision modules directly. Only the chosen player's request and new messages enter each tracker. Both run without network clients. The verifier replays each match with a fresh player and checks every choice and public event. Use the same opponent command after `b`. It is intended for deterministic workers.

[ps-autobattler](https://github.com/alyxdeburca/ps-autobattler/tree/4666945adca6e858ec8fecb04f80b11852f01cc7) accepts Showdown's Dex through its built-in backend hook. The adapter counts any default action as a fallback.

```sh
git clone https://github.com/alyxdeburca/ps-autobattler.git "$D/auto"
git -C "$D/auto" checkout --detach 4666945adca6e858ec8fecb04f80b11852f01cc7
npm run benchmark -- --a hybrid --b autobattler --budget 100 --pairs 1 --keep all --trace \
  --b-command '["node","bench/autobattler.cjs","runs/opponents/auto"]' \
  --out runs/check-auto
node scripts/verify-player.mjs runs/check-auto b node bench/autobattler.cjs "$D/auto"
```

[taksehi/pokemon-ai](https://github.com/taksehi/pokemon-ai/tree/90c0a247f5d4fc99793a66eb81b84d3cf3a76c99) ships the neural model selected by `active_model.json`. Use `neural` to load the matching local JSON file. Use `rules` for the standalone heuristic selector. Neither uses its external language-model client. Revival Blessing falls back to the first legal target. The checkout is transpiled with its lockfile and without running install scripts.

```sh
git clone https://github.com/taksehi/pokemon-ai.git "$D/pokemon-ai"
git -C "$D/pokemon-ai" checkout --detach 90c0a247f5d4fc99793a66eb81b84d3cf3a76c99
(cd "$D/pokemon-ai" && npm ci --ignore-scripts && node node_modules/typescript/bin/tsc --noCheck)
npm run benchmark -- --a hybrid --b taksehi --budget 100 --pairs 1 --keep all --trace \
  --b-command '["node","bench/pokemon-ai.cjs","runs/opponents/pokemon-ai","neural"]' \
  --out runs/check-neural
node scripts/verify-player.mjs runs/check-neural b node bench/pokemon-ai.cjs "$D/pokemon-ai" neural
```
