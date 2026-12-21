# Learning when to switch or use Tera from public Gen 9 OU games

This is an optional search prior. The [checkpoint](../../../models/research/ladder-prior.json) contains 12,189 parameters. It predicts three public action groups and 26 move families. It can influence which legal actions the engine investigates. The simulator, evaluator, masked action checks and opponent prediction remain unchanged.

## Data and limitations

We sampled the first eight shards from Jake Grigsby’s [Metamon raw replay dataset](https://huggingface.co/datasets/jakegrigsby/metamon-raw-replays/tree/792a86b5cdbcab9696032e947483b218453a0d4f), with all [input digests](sources.json) pinned. We read 466,408 rows. The filter requires Gen 9 OU, rated singles and both pregame ratings at least 1,700. Deduplication checks both replay ID and the projected event stream. Public uploads are selective. Ratings do not certify who played, whether a bot was involved, or whether any particular move was optimal. Older teams and past rules differ from today’s metagame.

The [reader](../../../learning/ladder_logs.py) discards chat, player fields, nicknames, replay IDs and results. Only the input hashes, checkpoint and aggregate metrics are published. Upload month determines the split. Both perspectives of every turn remain in the same game and partition.

| Partition | Uploads in UTC | Games | Decisions |
| --- | --- | ---: | ---: |
| Train | Jan 2024 through Dec 2025 | 20,461 | 1,165,634 |
| Select checkpoint | Jan through Feb 2026 | 980 | 54,498 |
| Test | Mar through May 2026 | 1,460 | 82,804 |

## Forecast quality

On the [held-out games](report.json), 62,753 actions stayed in without Tera, 2,148 spent Tera and 17,903 switched. Compare with always using the training frequencies. Family metrics cover only the 57,975 requests where a directly selected move was visible.

| Measure | Training frequencies | Learned prior |
| --- | ---: | ---: |
| Correct action group | 75.78% | 78.78% |
| Group Brier score, lower is better | 0.37832 | 0.30306 |
| Correct move family when seen | 9.88% | 46.81% |
| Mean Tera estimate | 2.61% | 2.41% |
| Mean switch estimate | 22.23% | 21.30% |

Observed Tera use was 2.59%. The total loss improved by 0.603, with a 95% bootstrap interval of 0.594 to 0.611 over whole games. The baseline is deliberately simple. Predicting the move family does not identify the exact move. Evaluate actual playing strength separately with both seats, controlled budgets, independent matchups and the current engine.

The [shared extractor](../../../engine/src/ladder.rs) freezes both sides’ observations at the turn marker. It reads current HP, publicly visible status and boosts, how long each active has stayed, typing, basic type matchups, species base stats, hazards, past attacks, Tera usage and faint counts. The observations exclude private teams, preview ratings and all subsequent actions. The three-way label considers an opening switch voluntary, and excludes later pivots and replacements. A move that could not be seen incurs no move-family loss. Forced actions at the start of a turn, transformations, revivals, indirect moves and partially observed sets limit what can be reconstructed from public messages.

The [two-head learner](../../../learning/train_ladder.py) uses 160 features, 64 ReLU units, 12% dropout and AdamW. The loss is action group cross-entropy plus 0.45 times observed family cross-entropy. The selection set chose epoch 12 of 12. In 1,024 independent [conversion checks](inference.json) across 29,696 logits, the largest absolute error was below 0.000004 and both heads agreed on every top class.

The [root scorer](../../../engine/src/ladder_policy.rs) adjusts ordinary move and Tera logits by 20% of their distance from the most likely legal family, clamped to four log units. It then compares total prior mass in each available group with the model’s estimate and applies 40% of the log difference, bounded to ±0.8. Reserves keep their relative ordering. The learned prior never chooses an order directly. It stays off for a forced switch, a mid-turn request, an incomplete state or an unsupported format.

## Repeat locally

Use the [pinned build](../../../docs/learning.md), Python 3.12, PyArrow 26.0.1 and the NumPy and PyTorch versions in the [manifest](manifest.json). Place the verified shards in `runs/shards`. The script reads local files only. Use a new destination each time.

```sh
cargo build --manifest-path engine/Cargo.toml --release --locked --bin ladder_steps --bin ladder_check --bin hybrid
cargo test --manifest-path engine/Cargo.toml --locked --release --lib
python -m unittest discover -s learning -p 'test_ladder.py'
python learning/ladder_logs.py runs/shards runs/public1
gzip -dc runs/public1/public.gz | engine/target/release/ladder_steps > runs/public1/decisions.bin
python learning/train_ladder.py runs/public1 runs/ladder1 --epochs 12
python learning/check_ladder.py engine/target/release/ladder_check runs/public1 runs/ladder1
```

Only load a trusted `latest.pt`. To continue one saved epoch, specify `--resume runs/ladder1/latest.pt --epochs 13` with a new output directory. Keep the original test partition sealed when making a new model-selection decision.

For the timed branch test, add `--ou-imitation models/research/ladder-prior.json` to the OU hybrid command. We assigned seeds 92028000 through 92028999. The engine uses its ordinary policy without this flag.
