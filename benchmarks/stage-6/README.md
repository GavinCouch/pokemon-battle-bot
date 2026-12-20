# Format checks and OU team trials

Each row below uses 1,000 freshly seeded pairs. The two players exchange seats for the second game with the same teams and initial randomness. **Tactical** scores one turn ahead. **Damage** tries to maximize immediate damage. These are local comparisons with a simple opponent. They do not estimate ladder performance.

The 24,000 games produced 20,093 wins, 37 ties and 3,870 losses in 474,543 turns. Every recording replayed to the same result. Both players recorded zero fallbacks. Showdown rejected 178 attempts after revealing a previously hidden restriction. The runner required a corrected request and an accepted replacement before continuing.

## Tactical results by format

Wins and losses are from Tactical's perspective. Score counts ties as half a point. The intervals use 10,000 resamples of whole pairs and are rounded here. Each link has the raw interval, timing, seed, revision and a row per matchup. See also [the original Gen 9 singles result](../stage-2/).

| Format | Wins | Ties | Losses | Score | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Gen 9 OU](formats/gen9ou/) | 1,737 | 0 | 263 | 86.85% | 85.45–88.20% |
| [Gen 9 Champions Random Battle](formats/gen9championsrandombattle/) | 1,733 | 0 | 267 | 86.65% | 85.15–88.15% |
| [Gen 9 Random Doubles](formats/gen9randomdoublesbattle/) | 1,606 | 0 | 394 | 80.30% | 78.65–81.95% |
| [Gen 9 Champions Random Doubles](formats/gen9championsrandomdoublesbattle/) | 1,607 | 0 | 393 | 80.35% | 78.70–82.00% |
| [Gen 8](formats/gen8randombattle/) | 1,740 | 0 | 260 | 87.00% | 85.60–88.40% |
| [Gen 7](formats/gen7randombattle/) | 1,788 | 0 | 212 | 89.40% | 88.05–90.75% |
| [Gen 6](formats/gen6randombattle/) | 1,767 | 0 | 233 | 88.35% | 86.90–89.70% |
| [Gen 5](formats/gen5randombattle/) | 1,706 | 0 | 294 | 85.30% | 83.75–86.80% |
| [Gen 4](formats/gen4randombattle/) | 1,709 | 16 | 275 | 85.85% | 84.38–87.30% |
| [Gen 3](formats/gen3randombattle/) | 1,698 | 2 | 300 | 84.95% | 83.40–86.43% |
| [Gen 2](formats/gen2randombattle/) | 1,604 | 5 | 391 | 80.33% | 78.63–81.93% |
| [Gen 1](formats/gen1randombattle/) | 1,398 | 14 | 588 | 70.25% | 68.30–72.15% |

The first 11 comparisons outside OU used the tactics at [79f7bb7](https://github.com/GavinCouch/pokemon-battle-bot/tree/79f7bb7). The OU results use the team pool and preview logic at [3ec26e2](https://github.com/GavinCouch/pokemon-battle-bot/tree/3ec26e2). All used the [pinned Showdown revision](https://github.com/smogon/pokemon-showdown/tree/fffbaec21d70695badea6bdf6b6c2d2747c56954), two workers, one second per decision and local play. Each format has an independent seed range.

To repeat one comparison after `npm ci && npm run build`, use its format and first seed from `summary.json`. Set a new output directory each time. Add `--current` to require the installed revision to still match upstream before starting.

```sh
npm run benchmark -- --format gen9ou --a tactical --b damage --pairs 1000 \
  --seed 8192000 --workers 2 --budget 1000 --keep all --trace --out runs/format-ou
```

## Gen 1 follow-up

In the first 2,000 games, Tactical saw 359 failed Reflect events and lost 1,168 turns to freeze. Gen 1 Reflect protects the active Pokémon, and a frozen Pokémon cannot expect to thaw on its own. We changed the treatment of those positions and the value of Hyper Beam on a knockout. We also sample entire movesets, estimate Gen 1 stat investment and account for speed-based critical hits, integer rounding and both critical and ordinary rolls. The [damage checks](../../test/rby.test.ts) compare expected damage and KO chances against 39 rolls in both branches for ten attacks. The estimates still approximate unrevealed stats, rounded HP, volatile effects and unusual moves.

| Opponent | Wins | Ties | Losses | Score | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Damage, new seeds](gen1/damage/) | 1,638 | 2 | 360 | 81.95% | 80.35–83.50% |
| [Previous Tactical, same teams on both sides](gen1/previous/) | 1,321 | 5 | 674 | 66.18% | 64.28–68.13% |

Each matchup used 1,000 pairs and the current-revision check. The previous player comes from [ce1ef3f](https://github.com/GavinCouch/pokemon-battle-bot/tree/ce1ef3f). The direct comparison is the better test of the changes because comparing the two Damage scores also changes the teams. A separate 300-pair development run was excluded from this table.

```sh
mkdir -p runs
node scripts/rby-sets.mjs runs/first-gen.json
cmp runs/first-gen.json models/gen1.json
git worktree add --detach runs/previous ce1ef3f
(cd runs/previous && npm ci && npm run build)
npm run benchmark -- --format gen1randombattle --pairs 1000 --workers 2 --trace --keep all \
  --seed 65316000 --a tactical --b previous --out runs/gen1-head-to-head \
  --b-command '["node","bench/previous-tactical.mjs","runs/previous/dist/src"]'
npm run benchmark -- --format gen1randombattle --pairs 1000 --workers 2 --trace --keep all \
  --seed 65312000 --a tactical --b damage --out runs/gen1-damage
```

## Gen 2 follow-up

The older-generation stat estimate also affects Gen 2. We tested it on fresh matchups after an exploratory 300-pair run. A tie counts as half a point.

| Opponent | Wins | Draws | Losses | Score | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Damage](gen2/damage/) | 1,696 | 3 | 301 | 84.88% | 83.40–86.38% |
| [Previous Tactical](gen2/previous/) | 1,037 | 6 | 957 | 52.00% | 50.08–53.95% |

The direct edge over the previous version is small. The lower bound is close to 50% and the intervals do not adjust for multiple comparisons. To repeat the tests, use the Gen 1 commands with `--format gen2randombattle`, seed 65330000 for the previous player and 65342000 for Damage. Assign new output directories.

## Does choosing a team help in OU?

The [tournament](ou/ou-cup.json) compared 128 legal lineups. Each faced the same 15 opponents. The 12 finalists faced 108 different opponents. Each opponent group contained equal numbers from the offensive, balanced and defensive thirds of the comparison pool, ranked by bulk, investment, speed and recovery. All 6,432 games used the same tactical policy on both sides. Team 83 won the trial with Ting-Lu, Clodsire, Darkrai, Dragapult, Ogerpon-Wellspring and Iron Crown.

The [fresh comparison](ou/ou-team-test.json) used 1,000 new opponent teams and 1,000 new controls. For each opponent we kept the side, opponent and starting rolls fixed, first with team 83 and then with a rotating control lineup. We alternated sides across opponents. Team 83 scored **61.9%** and the controls scored **51.6%**, a gain of **10.3 percentage points** with a paired 95% interval of **6.2–14.4**. This estimates the value of the lineup in this pool with this policy. Standard benchmarks draw both teams independently of the tournament. The app offers the selected lineup as an option.

The [lead experiment](ou/ou-fit-32k.json) changed the opening member for 32,000 pairs with the same opposing lead. A [separate head-to-head](ou/ou-compare.json) on 64 reserved validation teams scored 49.52% for the fitted lead selector in 4,800 games, with a 95% interval of 48.38–50.69%. The evidence was inconclusive, so the bot keeps the original preview score. The 64 teams recur across many trials. That interval describes matchups in this validation pool.

```sh
mkdir -p runs
node scripts/learn-lead.mjs runs/ou-fit.json 32000 2 7065000
node scripts/ou-experiment.mjs --out runs/leads.json --weights runs/ou-fit.json --pairs 2400 --seed 7299990
node scripts/ou-experiment.mjs --out runs/cup.json --seed 7400000
node scripts/ou-experiment.mjs --out runs/teams.json --selection runs/cup.json --pairs 1000 --seed 7450000
```

The [evidence tests](../../test/format-results.test.ts) verify disjoint pool indices, the winning lineup, selection scores, trial intervals and lead comparison. The [benchmark tests](../../test/results.test.ts) recalculate all paired results from the individual game scores.
