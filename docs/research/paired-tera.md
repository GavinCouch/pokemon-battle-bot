# Is it worth spending Tera on this move?

Search sometimes agrees on a move but ranks the regular and Terastallized versions nearly equally. This experiment learns to break that tie from matched, entirely local games. It is separate from the [short rollout approach](https://github.com/GavinCouch/pokemon-battle-bot/tree/stage-6-tera-timing).

## What changes

1. In the fast OU simulator, select a player and an earliest turn from a separate random stream. The earliest turn is sampled uniformly within one of four windows ending on turns 5, 12, 20 and 34. The recorder waits for the first simultaneous decision after the threshold where both versions of the selected move are legal.
2. Play once with the chosen move and no Tera on that turn. If the turn exists, replay the opening with identical random streams. Require identical recorded features, turn, seat, intended move and simultaneous opposing action before forcing Tera. Both policies remain free to adapt afterward. If either game hits the turn limit, keep neither label.
3. Record the difference between the two terminal scores in the selected player's perspective. A win counts as one, a tie as half and a loss as zero. Holding now preserves the option to spend later. A different result in one pair can reflect randomness after the intervention. It does not establish that either choice was optimal.
4. Predict the expected score difference from the [512 player-view features](../../engine/src/tera_value.rs) of the position and two move variants. Unknown opponent sets, both terminal outcomes, the opposing command, numeric categorical IDs and auxiliary class labels are excluded from the input. Both outcomes belong to one row. A fixed permutation separates 80% training, 10% validation and 10% test by attempt. A roster can appear in different attempts.
5. The [trainer](../../learning/train_tera.py) uses a 32-unit hidden layer with SiLU and a scalar tanh output. It minimizes squared error and selects an epoch using validation error. The [Rust loader](../../engine/src/bin/hybrid/tera_rank.rs) checks eight reference predictions from the training partition before using the weights.

The optional worker evaluates this model only after search. It can only flip Tera for the same legal move. Search must have shortlisted both versions and visited the alternative at least four times. The predicted advantage must reach four percentage points, and the search gap must be at most 3.5 percentage points and at most 40% of the predicted advantage. The thresholds are fixed in advance. Switches and unambiguous choices stay with search. Only the OU worker accepts `--tera-value`. The app has no dependency on this experiment.

## Reproduce

Build the workers and OU training split using [the setup guide](../ou-learning.md). The pilot with 512 attempts and seed 94500000 produced byte-identical data with one and two threads. There were 899 games and 387 matched positions. Tera improved the recorded result in 53 pairs and hurt it in 79. The larger collection uses a new seed.

```sh
cargo build --manifest-path engine/Cargo.toml --locked --release --bin selfplay --bin hybrid
engine/target/release/selfplay models/ou/policy.safetensors runs/paired-ou.bin \
  131072 94600000 2 8 0 8 --ou-pool runs/ou-train.json.gz --paired-tera > runs/pairs.jsonl
count=$(node -e "console.log(JSON.parse(require('fs').readFileSync('runs/pairs.jsonl','utf8').trim().split('\\n').pop()).paired)")
python learning/train_tera.py runs/paired-ou.bin runs/spend.json --expected-pairs "$count"
python -m unittest discover -s learning -p test_tera.py
cargo test --manifest-path engine/Cargo.toml --locked --release --lib --bin selfplay --bin hybrid
```

Use new output paths for every attempt. The [collector](../../engine/src/bin/selfplay/paired.rs) never overwrites an existing binary. Verify the final number of attempts and game cuts before training. The test statistics compare predictions to outcomes under two raw policies in the fast simulator. The [promotion checks](../../benchmarks/research/) use full local Showdown games against the current player under equal clocks and hardware.
