# Does a better team help the same player?

This branch evolves rosters offline. It leaves the app, stock team and trainer unchanged. Every promotion is subject to a separate trial with the same engine on both sides.

## Selection

In each generation, 48 distinct species combinations face the same 24 new training teams in both seats. Keep the top quarter, cross complete sets and occasionally redraw a species' build from the usage model. Some initial candidates use weather, terrain or defensive cores. Both the simulator validator and the native importer must accept the resulting team. Repeat for eight generations. The best two lineups from each round advance to validation, with duplicate finalists removed.

The frozen OU actor played 18,432 screening games including two turn cuts. Fifteen finalists and the original selection (index 83) then faced the same 256 development teams twice, another 8,192 games with no cuts. The winner scored 361–151 against the previous selection's 244–268. These development scores reflect selection among many teams. The [frozen lineup](../../models/evolution.json) and [per-opponent scores](../../benchmarks/research/evolution) identify the exact roster and trace the selection. Opponent scores are in half points over two games.

## Reproduction

Follow the [OU training setup](../ou-learning.md) to build the native engines and two pools. Run in a clean output directory. Compare the resulting team file with the frozen artifact. The freeze script refuses to overwrite it.

```sh
BIN=engine/target/release
node scripts/evolve-ou.mjs "$BIN/selfplay" runs/ou-train.json.gz runs/ou-dev.json.gz runs/league 48 8 24 256 2
node -e "require('node:assert').equal(require('./models/evolution.json').text,require('node:fs').readFileSync('runs/league/team.txt','utf8'))"
```

## Independent team trial

Build the reference hybrid player from [main at a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) and place it at `runs/reference`. Freeze all flags, the one-thread CPU budget and the opponent draws. In each trial player A keeps the specified lineup in both seats. Each opponent comes from the extended OU pool. Replaying the same seeds in both trials gives four games per opponent. Resample those groups of four for the 95% interval on the difference. Require a positive lower bound and repeat on fresh seeds before promotion.

```sh
PLAYER='["runs/reference","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
for pool in selected evolved
do
  npm run benchmark -- --format gen9ou --ou-teams "$pool" --seed 92009000 --pairs 1000 \
    --workers 1 --budget 50 --keep all --trace --out "runs/$pool" \
    --a search --b search-reference --a-command "$PLAYER" --b-command "$PLAYER"
  node scripts/audit.mjs "runs/$pool"
done
node scripts/team-effect.mjs runs/selected runs/evolved
```

The sampled distribution and fixed pilot policy can favor certain teams. Results transfer imperfectly to unfamiliar builds and other pilots. The metric measures team quality under a particular engine and opponent pool. Only a separate controlled player comparison can establish playing strength.
