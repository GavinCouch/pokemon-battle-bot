# Focused replies with the trap correction on both sides

These local tests on December 21, 2026 isolate the decision change. They use the same [corrected engine](https://github.com/GavinCouch/pokemon-battle-bot/tree/f7410d75d3703452d7533c0ccd8e4a8d42e43734), models, team draws, one search thread, eight worlds and a soft 50 ms target on both sides. The only extra argument for A was `--focus-replies`. Five matchup workers ran per block on one M3 Ultra. The branch proposes this setting for guided Gen 9 OU. The Random Battle settings stay unchanged.

| First seed | W–L | Score and paired 95% interval | A / B p95 in ms | Public events | A / B state checks |
| --- | --- | --- | --- | ---: | --- |
| [112010000](isolate-a.json) | 1,131–869 | 56.55% (54.60–58.50%) | 60.861 / 60.924 | 863,642 | 85,681 / 86,379 |
| [113010000](isolate-b.json) | 1,095–905 | 54.75% (52.80–56.70%) | 60.606 / 60.739 | 880,596 | 87,413 / 88,051 |

All 4,000 local Showdown games replayed. The second simulator matched every public event. Neither player had rejected orders or fallbacks. Each state pass covered all post-preview requests for that player in both seats, including additional type, boost and hidden-data checks. Median times were below 49 ms. Both sides exceeded the target on some decisions. These tests cannot establish performance at different clocks, against an untested rival or on a live ladder.

## Regression review

- Each block contains 1,000 disjoint Gen 9 OU extended matchups. Within a pair, the same seed and teams were used with the players swapped. Full team fingerprints include species, moves, ability, item, nature, level, EVs, IVs and Tera type. No team repeated or appeared among 26,810 distinct full fingerprints checked across six prior training and evaluation pools. The same species combinations recurred 67 and 71 times with changed sets. These are unfamiliar draws from one generator.
- The two seat advantages were +7.1 and +6.0 percentage points in the first block, +3.1 and +6.4 in the second. After omitting any one consecutive 100-pair section, the smallest remaining gains were +6.11 and +4.33 points. Two pairs and one pair respectively produced identical action sequences across distinct assignments. Excluding those complete pairs leaves 998 and 999 pairs scoring 56.56% and 54.75%, with both lower limits above even.
- In an exploratory subgroup where one team carried same-type Ground, Fighting and Fairy attacks, scores were 54.48% and 53.76% on 201 and 186 pairs. The second interval includes even. The remaining pairs scored 57.07% and 54.98%. Prediction Brier scores were 0.16597 and 0.16705. Repeated decisions in a game are correlated.
- The earlier [diagnosis](../traps/) and [comparison against unchanged main](https://github.com/GavinCouch/pokemon-battle-bot/pull/35) retain the original results. Main failed state reconstruction at seed 110010596. Those matches cannot qualify a corrected release. A separate 128-pair correction-only pilot had a 49.61–58.98% interval. The two blocks above test only focused replies after correction.
- The upstream data check found unchanged simulator inputs at 92cb81761aa1b00f6d1a5f9d768f4168fa5404b2. The experiments retained Showdown fffbaec21d70695badea6bdf6b6c2d2747c56954 and November 2026 OU usage at 1695. Integrate and retest if the baseline changes. Keep roster and pilot comparisons separate.

## Other independent screens

The [paired rollout](paired-root.json) scored 1,026–974, 51.30% (49.40–53.20%). The [reply adjustment](reply-adjust.json) scored 1,007–993, 50.35% (48.45–52.25%). Both used the same resources against 58d10e4, each on a separate set of 1,000 swapped matchups. The main-based builds retained their original state logic. The two blocks had zero rejections, mismatches and fallbacks across 855,294 and 851,215 public events. Both state passes completed. Neither trial supports promotion. The same-input sensitivity results are in each file.

## Reproduction

Run `npm test` after dependency setup. The [evidence tests](../../../test/ou-focused-evidence.test.ts) regenerate all 4,000 focused teams and check both draw digests and the selected model hashes. Each two-letter score gives A's result as P1 then as P2. W, D and L score 1, ½ and 0. Tests recompute the 10,000-resample paired bootstrap, seat effects, leave-one-section-out effects and filtered intervals from the recorded outcomes. Tests check reported audit coverage. The underlying private replay logs remain local.

For a new measurement on the same fixtures, build the native binaries, run the following from the project root and repeat with seed 113010000. Choose new output paths. Time-limited search can produce different orders on replaying a benchmark. Replaying recorded orders is deterministic.

```sh
set -eu
seed=112010000
out="runs/focus-check-$seed"
test ! -e "$out"
a=$(node -e 'const a=require("./dist/src/models.js").nativeCommand("hybrid","gen9ou"); console.log(JSON.stringify([a[0],"--worlds","8","--threads","1",...a.slice(1)]))')
b=$(node -e 'const a=JSON.parse(process.argv[1]); if(a.pop()!=="--focus-replies")process.exit(1); console.log(JSON.stringify(a))' "$a")
node dist/src/benchmark.js --format gen9ou --ou-teams extended --pairs 1000 --workers 5 --budget 50 --seed "$seed" --out "$out" --trace --keep all --a search --b search-reference --a-command "$a" --b-command "$b"
node scripts/audit.mjs "$out" --planning
node scripts/parity.mjs --replays "$out" --save
node scripts/check-native.mjs --replays "$out" --save
node scripts/check-native.mjs --replays "$out" --other-seat --save
```
