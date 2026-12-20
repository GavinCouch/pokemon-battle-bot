# Sampling the opposing team

Both sides use the same policy and value files. Each game samples eight teams per search. Each row uses a separate block of 1,000 team pairs and swaps seats within each pair. The 95% intervals resample whole pairs. All 6,000 games replayed and both players recorded zero fallbacks.

| Change being tested | Search limit | Wins–losses | Score | 95% interval |
| --- | --- | ---: | ---: | ---: |
| [Stratified sets and item clues vs independent samples](g9-strata/summary.json) | 1,024 simulations | 1,078–922 | 53.90% | 51.95–55.85% |
| [Stratified sets and item clues vs independent samples](timed/summary.json) | 100 ms | 1,018–982 | 50.90% | 48.90–52.95% |
| [Additional roster constraints vs stratified sets alone](g13b-roster/summary.json) | 1,024 simulations | 992–1,008 | 49.60% | 47.60–51.60% |

The first and third rows are development comparisons at a fixed amount of work on the pinned simulator. The timed test checked the upstream revision before play. Each side used four single-threaded workers across games in the timed test and two in the fixed tests. The timed run used the later Transform handling. Median decision times were 98.590 and 98.591 ms. Replay checks matched 690,813 public messages. The sampler check covered 71,660 requests, 404,340 type checks and 613 Speed boost checks.

**What changed.** The [set sampler](../../../engine/src/evidence.rs) weighs sets using visible clues such as missed item effects, groups similar sets and divides their cumulative probability into eight equal intervals. It draws once per interval and shuffles the assignments independently for different Pokémon. This reduces the chance of drawing the same kind of set eight times. Adding `--composition` applies the [team filter](../../../engine/src/composition.rs) to unrevealed teammates.

The improvement at 1,024 simulations did not establish a gain under a 100 ms clock. The roster filter [improved prediction](../#which-pokémon-could-still-be-hidden) but its full-game interval includes a loss. Both settings remain available for experiments.

### Repeat the timed comparison

Follow the [build steps](../../../docs/learning.md). To repeat either fixed test, start with the same two commands, add `"--nodes","1024"` to both JSON arrays and set `--workers 2`. Use seed 51027000 for the first row. For the third, use seed 51040000 and add `"--stratified"` to the control and `"--composition"` to the trial. Later changes to sampled positions can affect the results.

```sh
BASE='["engine/target/release/hybrid","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors"]'
TRIAL='["engine/target/release/hybrid","--worlds","8","--policy","models/random/policy.safetensors","--value","models/random/value.safetensors","--stratified"]'
npm run benchmark -- --pairs 1000 --seed 52108000 --budget 100 --workers 4 \
  --a stratified --a-command "$TRIAL" --b guided --b-command "$BASE" \
  --keep all --trace --out runs/strata
node scripts/score-coverage.mjs runs/strata
```
