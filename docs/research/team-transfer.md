# Test the same lineups against unfamiliar teams

The [evolution experiment](evolution.md) compares one selected and one evolved lineup. A gain against generated Battle Factory opposition may reflect a narrow choice of opponents. This separate check uses a held-out archive. No weight, set, EV spread, move, item or pilot changes after the original choice.

## Opponents and controls

Prepare the pinned May 2026 Gen 9 OU archive with the [field instructions at 228a3ed](https://github.com/GavinCouch/pokemon-battle-bot/tree/228a3ed/benchmarks/research/field). Put the verified `field.json.gz` in `runs/archetypes/`. The loader checks the digest after decompression. Some replay teams include reconstructed sets.

Use seeds **96001000 to 96001999**. For each seed, take the first opponent from the second block of 2,000 reserved teams. Each six-species roster must be distinct from both candidate teams and every other opponent. The archive selection already excludes training and development rosters. Every lineup must pass the local Showdown OU validator.

Play four games for each seed. The selected team takes each seat once. The evolved team takes each seat once. Across all four, the opponent uses the same team, and the same executable, policy, evaluator, flags and soft time target apply to both sides. This measures lineup quality for that particular player.

## Results on the held-out archive

We paired [2,000 games with the selected team](../../benchmarks/research/transfer/selected/) with [2,000 games using the evolved team](../../benchmarks/research/transfer/evolved/). The [matched comparison](../../benchmarks/research/transfer/report.json) estimates a **15.55 percentage point gain** against the archived teams. Each opponent faced the same fixed player in all four games. No fallback actions were needed.

| Opposing roster | Opponents | Selected | Evolved | Change in points and paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| All | 1,000 | 53.80% | 69.35% | +15.55 [12.55, 18.55] |
| Balance | 232 | 55.17% | 70.47% | +15.30 [9.27, 21.12] |
| Offense | 262 | 52.10% | 68.51% | +16.41 [10.31, 22.52] |
| Stall | 39 | 60.26% | 75.64% | +15.38 [0.00, 29.49] |
| Weather | 240 | 55.63% | 65.42% | +9.79 [3.54, 16.25] |
| Terrain | 227 | 51.32% | 72.25% | +20.93 [14.54, 27.31] |

The stall subgroup is small and inconclusive. The two arms ran on the same busy CPU with the same soft target. The median per-order times for our player and opponent were 57.53 / 57.43 ms with the selected lineup and 58.61 / 58.74 ms with the evolved lineup. These times exceeded the target. The two checks reproduced 698,653 and 517,972 public messages.

### Corrected requests

The original strict report stopped because it required zero corrected orders. Showdown revealed traps after a switch request on seeds 96001411 in both arms and 96001461 in the evolved arm. We retained every recorded game and the original strict check. A second diagnostic mode replays the errors, confirms that a now-trapped player lost the switch option and checks the corrected orders, full public events and winner against each recording. Removing all four games from each affected seed left 998 comparisons and a **15.53 point** difference [12.42, 18.54]. Treat this as a transfer diagnostic. The [decision protocol](https://github.com/GavinCouch/pokemon-battle-bot/blob/main/benchmarks/research/README.md) separately requires two successful tests and a review against the integrated player.

## Run the comparison

Build this checkout and the [reference player](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) from the [OU instructions](../ou-learning.md). Keep the worker available as `runs/reference`.

```sh
PLAYER='["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
for team in selected evolved
do
  DIR="runs/archive-$team"
  npm run benchmark -- --format gen9ou --ou-teams "field-$team" --seed 96001000 --pairs 1000 \
    --workers 1 --budget 50 --keep all --trace --out "$DIR" \
    --a search --b search-reference --a-command "$PLAYER" --b-command "$PLAYER"
  node scripts/audit.mjs "$DIR"
  node scripts/parity.mjs --replays "$DIR" --save
  node scripts/check-native.mjs --replays "$DIR" --save
done
node scripts/team-transfer.mjs runs/archive-selected runs/archive-evolved "$PLAYER" --inspect-traps
```

Omit `--inspect-traps` to require no corrected orders. For a quick setup check use a separate output location, one pair at seed 96007999 and `--pilot` on the last command. A pilot result does not count toward the comparison.

The [report](../../scripts/team-transfer.mjs) checks the settings digests, both seats, every fixture, winner, turn count and overall paired score against the stored logs. It resamples 1,000 four-game groups 10,000 times to obtain an interval for the change in score. Style groups are secondary comparisons. Weather and terrain setters take priority in classification. Investment, moves and recovery help separate offense, stall and balance. These groupings describe opposing rosters, and the same engine controls each of them.
