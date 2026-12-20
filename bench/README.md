# Local comparisons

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

## Local player protocol

Only run trusted programs. A player is a normal local process with your user permissions. Pass an explicit JSON array of executable and arguments to `--a-command` or `--b-command`. No shell evaluates it. Use standard input and output for newline-delimited JSON and standard error for diagnostics.

1. A `start` message has `id`, `op`, `format`, `revision`, `side`, an independent player `seed` and `budgetMs`. Clear all per-match memory. Reply with the same `id` and `ready: true`.
2. A `decide` message provides `id`, `op`, the private `request`, the player's cumulative `events`, a list of `legal` action strings and `budgetMs`. Reply with `id` and one `action`. Optional fields include `reason`, `probability`, `nodes` and `fallback`. A newly discovered trap can cause a corrected request before the turn advances.
3. Return an `error` field to stop the run. Exit on end of input. The runner never reads commands from replay files.
