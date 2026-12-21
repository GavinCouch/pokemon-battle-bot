# Test the same lineups against unfamiliar teams

The [evolution experiment](evolution.md) compares one selected and one evolved lineup. A gain against generated Battle Factory opposition may reflect a narrow choice of opponents. This separate check uses a held-out archive. No weight, set, EV spread, move, item or pilot changes after the original choice.

## Opponents and controls

Prepare the pinned May 2026 Gen 9 OU archive with the [field instructions at 228a3ed](https://github.com/GavinCouch/pokemon-battle-bot/tree/228a3ed/benchmarks/research/field). Put the verified `field.json.gz` in `runs/archetypes/`. The loader checks the digest after decompression. Some replay teams include reconstructed sets.

Use seeds **96001000 to 96001999**. For each seed, take the first opponent from the second block of 2,000 reserved teams. Each six-species roster must be distinct from both candidate teams and every other opponent. The archive selection already excludes training and development rosters. Every lineup must pass the local Showdown OU validator.

Play four games for each seed. The selected team takes each seat once. The evolved team takes each seat once. Across all four, the opponent uses the same team, and the same executable, policy, evaluator, flags and soft time target apply to both sides. This measures lineup quality for that particular player.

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
node scripts/team-transfer.mjs runs/archive-selected runs/archive-evolved "$PLAYER"
```

For a quick setup check use a separate output location, one pair at seed 96007999 and `--pilot` on the last command. A pilot result does not count toward the comparison.

The [report](../../scripts/team-transfer.mjs) checks the settings digests, both seats, every fixture, winner, turn count and overall paired score against the stored logs. It resamples 1,000 four-game groups 10,000 times to obtain an interval for the change in score. Style groups are secondary comparisons. Weather and terrain setters take priority in classification. Investment, moves and recovery help separate offense, stall and balance. These groupings describe opposing rosters, and the same engine controls each of them.
