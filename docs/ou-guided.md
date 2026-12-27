# Guided Gen 9 OU search

The guided configuration adds `--ou-guided --ou-beliefs` to the native OU hybrid. These trials used the V2 policy, the transferred value model and the pinned simulator. They earn zero training credit. The companion keeps its existing time presets.

The reproduction commands select the exact comparison arms independently of the shipping default. Use `ouBaselineCommand()` for the original OU hybrid and for experiments that add their own search mode. Use `guidedOUCommand()` for the repaired player. The native worker still accepts the original explicit command without either flag.

## Two independent paired blocks

The candidate and control used the [same executable source](https://github.com/GavinCouch/pokemon-battle-bot/tree/8a6df09b5fd321d98fd81c6ce653df384707ed38), including the trap correction and startup initialization. The control used the OU policy command from main `f0e4583`. Both used one thread per player, eight worlds, identical weights, a 50 ms soft target and 19 concurrent pair workers on one M3 Ultra. Each seed supplied one matchup, replayed with the seats exchanged. Both players used the same team preview selector. No lineup was optimized for either arm.

[Seat outcomes, digests and audit totals](ou-guided.json) cover all 4,000 completed games. The 4,000 full rosters are unique. None matched 17,552 checked training and earlier research rosters. One species combination repeated with different sets. Fixtures were locked before starting. The seed ranges, inputs and both blocks were fixed together.

| Pool and first seed | Wins and losses | Score | Paired 95% interval | P1 / P2 score |
| --- | ---: | ---: | ---: | ---: |
| Extended 260210000 | 1,127 / 873 | 56.35% | 54.45–58.20% | 55.4% / 57.3% |
| Mixed 260220000 | 1,039 / 961 | 51.95% | 50.10–53.80% | 51.1% / 52.8% |

Both intervals cleared 50% using 10,000 whole-pair resamples per block. There were no ties. Removing four extended and ten mixed pairs with identical order sequences left intervals of 54.47–58.18% and 50.10–53.89%. Omitting any one worker left the extended score in 56.07–56.76% and the mixed score in 51.53–52.16%. Each comparison counts a draw as half a win.

Both blocks passed replay checks with no fallback orders or corrections. The simulators matched on 1,758,408 public events. Independent state checks covered 350,964 non-preview requests across both seats. Fixed-budget checks changed the opponent's private request and thread count on a subset of those requests. The policy returned identical outputs. Other diagnostic processes shared the Mac during parts of these blocks.

| Metric, candidate / control | Extended | Mixed |
| --- | ---: | ---: |
| Decision time, median ms | 48.395 / 48.358 | 48.388 / 48.355 |
| 95th percentile ms | 48.493 / 48.445 | 48.498 / 48.445 |
| Decisions over target | 19 / 17 | 25 / 10 |
| Decision-weighted outcome Brier | 0.16660 / 0.16854 | 0.16267 / 0.16341 |

Lower Brier values mean smaller squared prediction errors. Multiple predictions from one battle are correlated. The timing sensitivity check omits entire pairs if either player exceeded the target. The extended score remained 56.29% [54.38%, 58.14%] after omitting 30 pairs. The mixed score was 51.59% [49.74%, 53.48%] after omitting 23. This retrospective filter changes the sample and cannot establish a causal effect. It weakens confidence in the mixed result. All pairs remain in the primary comparisons.

The mixed block's NU guest slice was weakest at 48.20% [43.71%, 52.40%] over 167 pairs. In a separate exploratory grouping, 393 of 12,000 preview slots lacked a matching OU prior. The reserve contained a proposal for 316 of them. In the 732 pairs that already had full OU coverage the score was 50.55%. It was 55.47% across 192 pairs where the reserve covered all gaps and 56.58% across 76 pairs with remaining gaps. These are preview counts. They do not show which sampled moves were used or establish that the reserve caused the gains.

The separate freshness check found upstream Showdown revision `54ec6f08` changed formats, data, simulator and library inputs. The November 2026 OU usage listing at 1695 passed. Preserve `fffbaec2` for reproduction. The [later compatibility study](ou-guided-field.md) separately tested the upstream team generator, simulator and a broader selection of opponents. These matches establish no result against Pokerus, a high-rated imitation player or the live ladder.

## Additional mixed confirmation

The original mixed interval barely cleared even, and its time-filtered interval included even. After seeing those results we locked a third block starting at seed 260230000. No competing tests or training ran during this local benchmark. The engine, control, weights, 50 ms target, hardware and worker count remained unchanged. The 2,000 new rosters had no matches among 21,552 earlier rosters. This additional test leaves the two original results intact.

Guided search won **1,076 of 2,000** games for **53.80% [51.85%, 55.85%]**. The player scored 53.90% in the first seat and 53.70% in the second. Removing three pairs with identical orders left a 51.86–55.82% interval. Removing all five pairs containing a decision over target left **53.77% [51.76%, 55.83%]**. Median decision times were 48.377 and 48.348 ms and overrun counts were four and two, candidate first. The mixed RU guest slice scored 50.75% [47.31%, 54.19%]. In the 90 matchups with remaining gaps in preview coverage the score was 50.00% [43.89%, 56.11%]. These are exploratory slices.

The additional block passed all 2,000 replay checks, 877,442 public events and 175,444 non-preview state checks. Decision-weighted outcome Brier was 0.17057 versus 0.17117. Omitting any one worker left 53.33–54.22%. Across the three blocks the candidate won 3,242 of 6,000 with no ties, fallback orders, rejections or simulator discrepancies. No diagnostic game contributed to the league.

Use `pool=mixed` and `seed=260230000` with the reproduction commands below for this separate check. The original and extra blocks evaluate the full configuration. The contribution of each change remains uncertain.

## Why the table search struggled

In the original [development screen](ou-apex-screen.json), the combined engine won 22 of 96 games. Its control won 55. A review of 96 matching first turns found four problems.

* The complete rectangular solver used the trained root to initialize action priors, then visited each action pair equally. Its final choice came from a separate heuristic forecast. The learned root policy and projected reply had no direct influence on the normal final ranking.
* The median selected opening action received only 156 visits, against 1,660 for the control. The median search reached four decisions instead of six. The table reused the initial response distribution after the position changed and sampled uniformly after a switch.
* Across 3,020 supported simultaneous decisions it expected 36.65% switches and 9.78% Tera. Opponents actually switched 20.17% of the time and used Tera 2.35%. This was a deliberately varied stress field.
* A newly seen form or contradictory item observation could trigger first use of a compressed usage table inside a timed decision. Six of the nine saved fallbacks followed Ogerpon-Wellspring changing form. Three followed a transferred item on Tinkaton. All nine consumed the 40 ms target without finishing a usable table.

The first three findings are plausible sources of losses. Only the timeout failure was directly reproduced and isolated on all nine affected positions. Separate cold processes replayed the historical inputs up to each decision. The original source rebuilt locally missed all nine. The table policy with preloading and the repaired policy each missed zero. For the guided worker the median decision took 38.44 ms. Median startup rose from 9.03 ms to 83.52 ms. Each arm covered 214 legal requests. Launch work still costs time, particularly on first connection.

## How decisions changed

The guided mode retains the learned policy and opponent projection. It spends more simulations on promising responses, recomputes continuation choices in the simulated tree, and ranks actions using their advantage relative to the same sampled world. The opponent model uses completed public turns and shrinks sparse observations toward the population prior. Initial switch and Tera weights are multiplied by 0.70 and 0.40 relative to ordinary moves, then normalized within each available menu. These are development settings. They preserve support for surprises. They have no direct effect on a simulated outcome.

The strategic planner can shorten later time slices on stable, low-risk positions. The optional beliefs flag uses move-order and item evidence to refine joint sets. Shared continuation policies remain a separate experiment. The repaired mode still evaluates deeper nodes within a sampled world, so it can overestimate what a player could know later. The original complete-table and robust modes remain available for research.

For species missing from both OU sources, the earlier sampler could simulate Struggle as the sole move before a reveal. The guided mode can instead propose a compatible set from the pinned Random Battle prior, adjusted to level 100 and a neutral nature. The pinned Showdown validator checks each of 6,078 proposals individually. The repository stores one eligibility bit per proposal. A proposal must agree with the known species and revealed facts. This is a fallback assumption with incomplete coverage. It does not establish OU usage frequencies, replace an existing OU bucket or read a fixture. Some rare or conflicting sets still have no proposal.

## Development checks

[Recorded controls and diagnostic scores](ou-guided-development.json) keep the intermediate results separate from the qualification blocks.

| Experiment | Games | Score | Paired 95% interval |
| --- | ---: | ---: | ---: |
| Pooled history search with focused replies and beliefs, 25 ms | 288 | 50.69% | 45.83–55.90% |
| Initial guided search with beliefs on the same mixed matchups, 25 ms | 288 | 56.25% | 51.04–61.11% |
| Initial guided search alone on new mixed matchups, 50 ms | 336 | 54.76% | 50.30–59.52% |
| Public-pressure revision with beliefs against focused replies alone, 50 ms | 320 | 51.56% | 46.56–56.56% |

Only the last experiment used a focused control. It gives insufficient evidence of an incremental gain beyond focusing. The first two pilots reuse matchups. None is release evidence. The history experiment lives on a separate local research branch.

Before adding the alternate set proposals, the public-pressure revision won 52 of 96 games with no fallback on the original stress fixtures. The rerun control won 57. Conservative and desperation responses merit further work. This is a small reused development screen with soft clocks. Each specialist faced six matchups in both seats.

With the final candidate, replaying the original 96 combined games at 1,024 simulations and four worlds yielded 3,020 common simultaneous views. The repaired model's starting weights averaged 74.07% ordinary moves, 3.85% Tera and 22.08% switches. Its multiclass Brier score was 0.26525 versus 0.39737 for the original archived forecast. Lower is better. The repaired player chose a different order from the control in 402 views. Decisions within games are correlated. The stored actions continued each replay, so these numbers cannot show how many more games the repaired choices would win.

On another 96 control replays, a fixed 768 simulations and eight worlds gave identical orders and estimates to the earlier trap-corrected baseline on all 4,456 post-preview requests. The new preload applies to both players. A time-limited search can vary even on the same machine.

## Local reproduction

After installing the pinned dependencies, run from the checkout root. These commands operate offline once the native dependencies are present. Supply a new private path for every new experiment. Reusing a published seed is reproduction only.

```sh
npm run build && npm run engine:build
node scripts/check-ou-reserve.mjs
node scripts/check-native.mjs 12 --ou --guided
node scripts/check-traps.mjs
node scripts/check-magma-storm.mjs
```

To reproduce a development screen or check the original stored simultaneous decisions, use the following commands. The second requires the eight original combined study directories. The decision audit never supplies future orders or hidden enemy requests to a policy.

```sh
node scripts/reasoning-study.mjs "$HOME/ou-guided-pilot" conventional guided 251140000 6 40 5 extended
node scripts/guided-replay.mjs "$HOME/ou-archived-screen"
```

To replay the benchmark protocol, set a fresh output folder, pool and first seed. The script keeps both sides on one binary. Using the same original hardware and clock can still produce different decisions. Recorded orders are deterministic on replay.

```sh
set -eu
pool=extended
seed=260210000
out="$HOME/ou-reproduction-$seed"
test ! -e "$out"
a=$(node -e "const a=require('./dist/src/models').guidedOUCommand(); console.log(JSON.stringify([...a,'--worlds','8','--threads','1']))")
b=$(node -e "const b=require('./dist/src/models').ouBaselineCommand(); console.log(JSON.stringify([...b,'--worlds','8','--threads','1']))")
node dist/src/benchmark.js --format gen9ou --ou-teams "$pool" --pairs 1000 --workers 19 --seed "$seed" --budget 50 --trace --keep all --out "$out" --a search --a-command "$a" --b search-reference --b-command "$b"
node scripts/parity.mjs --replays "$out" --save
node scripts/check-native.mjs --replays "$out" --guided --save
node scripts/check-native.mjs --replays "$out" --guided --other-seat --save
node scripts/audit.mjs "$out" --save
```

For the second block use `pool=mixed` and `seed=260220000`. To continue an interrupted benchmark with identical inputs, retain the output path, omit the fresh-directory check and append `--resume` to the benchmark command. Keep the pinned weights, simulator, referee, search arguments, CPU, workers and Node version unchanged.
