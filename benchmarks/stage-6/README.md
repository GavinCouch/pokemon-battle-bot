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

## Doubles follow-up

The [turn evaluator](../../src/tactics/order.ts) compares each legal pair of commands against up to three likely attacks or targets per opponent. It picks those responses from the original board, before considering our choices. For each combination it estimates which actions happen first and which attackers survive to move. It accounts for partner protection, redirection, priority blocking, Fake Out, Helping Hand, speed changes and opposing speed ties. [Tests](../../test/order.test.ts) isolate these interactions. This is a one-turn estimate. Opposing switches, defensive moves, uncertain abilities and events after the turn remain limitations.

Two development runs used 500 and 600 games. The four separate comparisons below each used 1,000 fresh team pairs and a one-second target per side. All 8,000 games replayed, with no ties or fallback decisions. The direct opponent was the earlier player from [ce68dd0](https://github.com/GavinCouch/pokemon-battle-bot/tree/ce68dd0).

| Format | Opponent | Wins | Losses | Score | Paired 95% interval |
| --- | --- | ---: | ---: | ---: | ---: |
| Random Doubles | [Previous Tactical](doubles/gen9-previous/) | 1,181 | 819 | 59.05% | 57.15–60.90% |
| Champions Random Doubles | [Previous Tactical](doubles/champions-previous/) | 1,173 | 827 | 58.65% | 56.65–60.60% |
| Random Doubles | [Damage](doubles/gen9-damage/) | 1,657 | 343 | 82.85% | 81.25–84.40% |
| Champions Random Doubles | [Damage](doubles/champions-damage/) | 1,721 | 279 | 86.05% | 84.50–87.55% |

To reproduce these results, build a separate checkout of `ce68dd0` as in the Gen 1 example. Use the format and seed from each report, one worker and a new output directory. For example, with that checkout at `runs/doubles-previous`,

```sh
npm run benchmark -- --format gen9randomdoublesbattle --pairs 1000 --workers 1 --budget 1000 \
  --seed 65410000 --a tactical --b previous --keep all --trace --out runs/doubles-test \
  --b-command '["node","bench/previous-tactical.mjs","runs/doubles-previous/dist/src"]'
```

## Gen 9 doubles against public players

[Tactical](https://github.com/GavinCouch/pokemon-battle-bot/tree/d1df61d) played 1,000 seat-swapped pairs per comparison. Each row links to every paired outcome, including all losses and decisions left to a fallback. Each side had a one-second allowance on the same CPU and returned much sooner. No games tied. The last two rows use the same 1,000 matchups so their scores must not be pooled.

| Opponent | Wins | Losses | Score | Paired 95% interval | Opponent fallback games | Score if those games count as losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [poke-env SimpleHeuristics](doubles/simple/) | 1,748 | 252 | 87.40% | 85.95–88.75% | 189 | 79.00% |
| [Showdown Brain, published player](doubles/brain/) | 1,885 | 115 | 94.25% | 93.25–95.20% | 1,444 | 23.35% |
| [Showdown Brain, local patch](doubles/brain-pass/) | 1,864 | 136 | 93.20% | 92.10–94.25% | 0 | 93.20% |

**Why run the third comparison?** In the [published doubles player](https://github.com/Blueshadow0107/showdown-brain/blob/a8b4e1a6828391150b1655b7f40da1ee98e93d46/src/sb/agent_doubles.py), an empty slot triggered 2,487 random orders for both slots. Another 367 orders went to random selection when both slots wanted the same last reserve. These choices occurred in more than 70% of the games. Our [local patch](../../bench/brain-pass.patch) passes in empty slots, skips moves that require a missing teammate when an alternative exists and sends the last reserve to the first slot after a double knockout. It leaves the scoring model unchanged. This is an experiment with a modified opponent. The authors did not publish that version.

The [adapter](../../bench/doubles.py) records calls to the upstream random-order function. It counted 257,066 candidate evaluations in the published player and 267,096 with the patch. Neither run logged a candidate scoring error. Both loaded the public doubles value model. The optional doubles opponent policy was absent, so the agent averaged the opposing move pool uniformly. It does not plan Tera. SimpleHeuristics occasionally asked Showdown to choose a default action. We counted all 189 cases with more than one legal completion. Tactical used zero fallbacks throughout. Each audit records losses with `noEstimate` because the tactical player does not report win probabilities.

### Reproduce the doubles comparisons

From a built checkout, prepare Python 3.12 with a working OpenMP runtime for LightGBM. Use a fresh output directory and leave the original opponent unchanged.

```sh
D=runs/opponents
mkdir -p "$D"
git clone https://github.com/Blueshadow0107/showdown-brain.git "$D/brain"
git -C "$D/brain" checkout --detach a8b4e1a6828391150b1655b7f40da1ee98e93d46
git -C "$D/brain" worktree add --detach ../brain-pass HEAD
git -C "$D/brain-pass" apply "$PWD/bench/brain-pass.patch"
python3.12 -m venv "$D/brain-env"
"$D/brain-env/bin/python" -m pip install 'lightgbm==4.7.0' 'scikit-learn==1.10.0' \
  'numpy==2.5.5' 'poke-env==0.17.0'
export PYTHONHASHSEED=0 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
for player in brain brain-pass simple; do
  seed=65510000
  if [ "$player" = simple ]; then seed=65520000; fi
  npm run benchmark -- --format gen9randomdoublesbattle --pairs 1000 --workers 1 \
    --seed "$seed" --budget 1000 --a tactical --b "$player" --trace --keep all \
    --b-command "[\"$D/brain-env/bin/python\",\"bench/doubles.py\",\"$player\",\"$D/$player\"]" \
    --out "runs/doubles-$player" --current
  node scripts/audit.mjs "runs/doubles-$player"
done
```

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

## Search after OU preview

[Search beat Tactical 1,773–227](ou/search/) on 1,000 new pairs with no ties. The score was **88.65%** with a paired 95% interval of **87.25–90.00%**. Both players used the same preview code and neither received the selected tournament lineup by design. The score describes the [validated Factory pool](../../docs/formats.md), which is narrower than the range of human-built OU teams.

The players had a soft 100 ms target per decision, with one search thread and eight sampled sets of opponents per turn. Search used a median of 100.07 ms and a 95th percentile of 125.46 ms. Of 63,824 decisions, 32,246 exceeded the target. Neither player used a fallback. Replaying all 2,000 games through a second Showdown interface matched 663,925 public messages. The native checks covered 61,824 post-preview requests and 357,003 move types.

The [audit](ou/search/audit.json) groups the largest decline in each lost game by visible event. The raw search scores underestimate outcomes against this weaker opponent. For example, the 11,940 estimates between 0.50 and 0.60 averaged 0.548, and their games scored 0.852. Repeated turns in the same game are correlated.

To repeat with [the search implementation used here](https://github.com/GavinCouch/pokemon-battle-bot/tree/c543546) after building both parts, run the following from the repo root. Later versions can change play. A time limit allows the number of explored positions to vary between runs.

```sh
npm run benchmark -- --format gen9ou --a search --b tactical --pairs 1000 --workers 2 \
  --a-command '["engine/target/release/search","--worlds","8"]' \
  --budget 100 --seed 8194048 --keep all --trace --out runs/ou-search
node scripts/audit.mjs runs/ou-search
node scripts/parity.mjs --replays runs/ou-search
node scripts/check-native.mjs --replays runs/ou-search
```
