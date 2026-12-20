# Local comparisons

See [Metamon on CPU](metamon.md) for the Alakazam and Kadabra4 checkpoints and the test for the CPU attention port.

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
