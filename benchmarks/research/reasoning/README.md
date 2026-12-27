# Gen 9 OU decision experiment

**Experimental, December 21, 2026.** Keep the current player. The revised candidate scored 187 wins in 384 games across eight stress tests, against 212 in 384 for its control. Against the noisy and conservative variants the paired intervals for the change were entirely negative. No opponent had a strictly positive lower bound. Repeated exploratory tests have no multiplicity correction. These results do not qualify for release.

This branch builds on [the focused reply proposal](../retest-20261221/). Its corrected trap handling, OU policy, transferred Random Battle value model and focused replies are common to both arms. Previous behavior, risk, Tera, matrix, paired rollout and reply adjustments had negative or inconclusive results. See [the experiments](../RESULTS.md) and [the retests](../retest-20261221/). This study uses the proposal as its control, without changing the default on that branch. It makes no claim against unchanged main or a current ladder.

## What changed

- The planner estimates primary and alternate routes for both sides, which answers are scarce, opposing blockers, entry damage, potential setup, Tera resistance loss and a possible sacrifice. It recomputes on each request using available moves and estimates. The plan influences time allocation. It does not prove a forced win or directly optimize a long sequence of sacrifices.
- Existing joint OU samples keep moves, Tera, EVs, items and abilities together. Public hazards, revealed equipment and move changes inform the samples. A new soft likelihood uses a rounded passive HP change. Move order is a separate speed ablation. Exact inversion of arbitrary attack damage remains open.
- Within-battle counts decay and shrink toward priors. Voluntary switches, simultaneous and consecutive switches, attack use, Tera and visible pressure adjust the modeled response. Two bounded responses to a tactical prior use a short list of up to three orders per side and one sampled chance draw per cell. Our team is redrawn from the projected opponent’s view. A uniform component preserves surprise mass. Unknown or unavailable projections do not establish a reliable read.
- The root solver uses one player strategy shared across hypotheses. An opponent can condition on its own set. Natural simulator rolls contribute to the cell estimates. The solver finds a two-column optimum for a single world or uses 64 regret-matching iterations with a worst reply per world. It caps deviation toward the forecast best response using history and observed support. Security bounds describe the estimated matrix only. They do not include model error or sampling uncertainty.
- The search still uses separate sampled-state continuation trees and learned leaf estimates. Later simulated choices can exploit details of a hypothetical world. The search lacks a full information-set solution and a proven transposition key. The normal depth cap doubles up to 64 with three or fewer survivors. Exact endgame solving remains open. An early cutoff requires prior worlds in a lane to agree, low downside and a nonpivotal plan. Forced orders skip search.
- The companion can render an explicitly supplied experimental result. It labels modeled scores as uncalibrated, distinguishes reply forecasts from trial counts and shows coverage, immediate faint risk, an alternative and an available finisher. Unknown or invalid data suppress estimates. The installed app, website controls, launch flow, team review, history and practice server are unchanged. Unauthorized online automation risks an account ban. All tests use local fixtures.

For the three-row synthetic case the expected scores are 0.90 − 0.70p, 0.81 − 0.10p and 0.45 + 0.50p. Intersecting the leading rows gives ties at 0.15 and 0.60. Equalizing the two response scores gives 5/6 cover and 1/6 counterread for 0.75 in either column. Tests perturb the payoffs and check a critical-hit gamble, an ordinary safe line and two simulated endgames. None of these crossover numbers controls real play.

## Matched tests

The [compact results](scores.json) include every scored seat. Each matchup has two seats for the control and two for the candidate against the same rival. The 95% intervals for the change bootstrap the whole four-game unit 10,000 times. Positive values favor the candidate. A tie counts half. All runs used the pinned Showdown revision fffbaec21d70695badea6bdf6b6c2d2747c56954, November 2026 OU usage at 1695, Node 26.10.0 on one M3 Ultra, three workers per block, four worlds and one search thread per player. No roster selection changed.

The first screen used 32 extended matchup pairs per arm. Static removes contextual planning and reads. Speed adds order inference. Both reuse the same conventional control. The follow-up used 16 mixed pairs per arm with a longer clock. Both used the initial version with independent reply widening, a partially normalized first tactical pass and cell-specific shrinkage. These two screens are historical diagnostics.

The revised version uses 24 fresh extended pairs per arm. It normalizes each tactical shortlist, declines projections on a shown-mask mismatch, breaks exact security ties by expectation and spends every fourth root visit cycling through our rows for a common response. It shrinks each column by its least-supported row. Unobserved comparisons revert to row means. The sampled rows are still subject to selection bias. With missing rows the engine retains the ordinary ranking from that search. Changes in draws, time, load and several code paths prevent attributing the differences between screens to a specific fix.

Each block had the same soft target for both players. The machine was shared with training and other local checks. The extra rival process costs time. In the revised run the experimental player exceeded 25 ms on 4,265 of 16,913 decisions. Its matched controls exceeded it on 6,322 of 17,201. Games per second include replay checks and depend on game length. They measure development match throughput only.

Conventional uses the unchanged pilot. The seven stress policies rerank the pilot’s visited shortlist. Deceptive favors switches, especially consecutive switches. Noisy sometimes samples a different action. Desperate favors immediate KO chances and Tera when losing. Adaptive responds to repeated attacks. Conservative avoids early Tera and faint risk. Trap and stall prefer a limited list of related moves. These are artificial stress tests. Their labels do not imply human ratings, confirmed exploitation or specialist strength.

Score Brier is mean squared error for eventual score on each pilot’s own eligible paths, including the ordinary ranking when joint support was insufficient. Reply Brier sums the squared errors for three exclusive classes, ordinary move, Tera move and switch. Only simultaneous normal decisions with choices on both sides qualify. The control emits no comparable reply forecast. Revised coverage was 13,975 of 14,542 eligible decisions. The other 567 lacked shared support. Decisions in a game are correlated. Lower Brier is better. No recalibration was fitted.

### First screen at 20 ms

| Opponent | Seed | Control / trial % | Change in points (95%) | Score Brier, control / trial | Reply Brier | Games/s, control / trial | Trial p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| conventional | 211010000 | 50.00 / 48.44 | -1.56 (-20.31, +17.19) | 0.1684 / 0.1672 | 0.3837 | 1.67 / 1.85 | 23.89 |
| conventional (static) | 211010000 | 50.00 / 43.75 | -6.25 (-25.00, +14.06) | 0.1684 / 0.1781 | 0.5318 | 1.67 / 1.67 | 23.60 |
| conventional (speed) | 211010000 | 50.00 / 35.94 | -14.06 (-31.25, +3.12) | 0.1684 / 0.1765 | 0.4049 | 1.67 / 1.70 | 23.73 |
| deceptive | 211011000 | 81.25 / 60.94 | -20.31 (-39.06, -1.56) | 0.1486 / 0.1657 | 0.4473 | 1.16 / 1.36 | 32.39 |
| noisy | 211012000 | 50.00 / 56.25 | +6.25 (-6.25, +18.75) | 0.1672 / 0.1409 | 0.4010 | 1.32 / 1.46 | 32.41 |
| desperate | 211013000 | 56.25 / 32.81 | -23.44 (-35.94, -10.94) | 0.1478 / 0.1570 | 0.3972 | 1.39 / 1.38 | 32.49 |

### Follow-up on mixed teams at 40 ms

| Opponent | Seed | Control / trial % | Change in points (95%) | Score Brier, control / trial | Reply Brier | Games/s, control / trial | Trial p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| conventional | 211021000 | 50.00 / 37.50 | -12.50 (-31.25, +6.25) | 0.1338 / 0.1964 | 0.4101 | 0.69 / 0.91 | 43.09 |
| deceptive | 211022000 | 71.88 / 65.62 | -6.25 (-31.25, +18.75) | 0.1204 / 0.1364 | 0.4341 | 0.56 / 0.58 | 41.89 |
| noisy | 211023000 | 65.62 / 50.00 | -15.62 (-37.50, +6.25) | 0.1810 / 0.1354 | 0.4159 | 0.87 / 0.86 | 41.82 |
| desperate | 211024000 | 40.62 / 50.00 | +9.38 (-15.62, +34.38) | 0.1742 / 0.1388 | 0.3978 | 0.74 / 0.92 | 42.65 |
| adaptive | 211025000 | 59.38 / 53.12 | -6.25 (-21.88, +9.38) | 0.1592 / 0.1906 | 0.4167 | 0.81 / 0.61 | 45.12 |

### Revised search at 25 ms

| Opponent | Seed | Control / trial % | Change in points (95%) | Score Brier, control / trial | Reply Brier | Games/s, control / trial | Trial p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| conventional | 211031000 | 56.25 / 41.67 | -14.58 (-31.25, +2.08) | 0.1745 / 0.1728 | 0.3828 | 1.24 / 1.39 | 30.76 |
| deceptive | 211032000 | 64.58 / 75.00 | +10.42 (-8.33, +29.17) | 0.1517 / 0.1392 | 0.4314 | 1.14 / 1.00 | 29.19 |
| noisy | 211033000 | 68.75 / 47.92 | -20.83 (-37.50, -4.17) | 0.1698 / 0.1747 | 0.4082 | 1.27 / 1.30 | 34.13 |
| desperate | 211034000 | 45.83 / 43.75 | -2.08 (-18.75, +16.67) | 0.1689 / 0.1670 | 0.4224 | 1.08 / 1.17 | 34.93 |
| adaptive | 211035000 | 43.75 / 50.00 | +6.25 (-6.25, +18.75) | 0.1538 / 0.1544 | 0.3861 | 1.04 / 1.06 | 34.28 |
| conservative | 211036000 | 62.50 / 33.33 | -29.17 (-43.75, -14.58) | 0.1383 / 0.1805 | 0.4103 | 1.02 / 1.00 | 34.05 |
| trap | 211037000 | 45.83 / 41.67 | -4.17 (-16.67, +8.33) | 0.1608 / 0.1315 | 0.3983 | 1.03 / 1.39 | 33.01 |
| stall | 211038000 | 54.17 / 56.25 | +2.08 (-14.58, +18.75) | 0.1470 / 0.1645 | 0.4179 | 0.98 / 1.04 | 31.68 |

## Checks and replay alternatives

Across the 36 distinct blocks, 1,728 games replayed, with 732,430 matching public messages and 146,625 post-preview state checks across both seats. No rejected orders or player fallbacks occurred. A return to the ordinary search ranking for sparse evidence is tracked separately. Fixed-simulation checks perturb the other seat’s private request and compare one versus three search threads on a subset. A native test also changes unrevealed moves, Tera and the simulator seed while holding the player view and its random stream fixed.

Each record stores two letters per seed, first and second seat, with W/D/L worth 1/½/0. The control is shared for the two ablations. The evidence test recomputes both score intervals and matched changes. The a and b arrays give decisions, overruns, median ms, p95 ms and fallbacks. Changes give altered orders and eligible rival shortlists. Forecast gives count and Brier. Strategy gives supported count, score Brier on those decisions, mean weighted support, fraction of observed cells and fraction of sample worlds with complete tactical probes when measured. The summaries exclude raw traces, command lines, sets, models and input files.

The initial conventional screen supplied an offline diagnostic on the first 12 pairs. Decision selection used the first qualifying turn from a rotating schedule of 1, 8, 16 and 24. It used only the decision-time view and rankings. This was a retrospective application of an outcome-blind rule. A future confirmatory protocol needs prospective registration.

- 24 decisions from 13 wins and 11 losses produced 336 verified continuations with zero corrections. The alternative’s mean score change was −0.167 with the actual reply and original chance, −0.083 with resampled chance, and −0.097 after drawing tactical replies as well. Twelve decisions were sensitive to chance and nine to reply draws. A changed result alone does not identify a mistake.
- On the first four pairs, 21 of 192 candidate seed pairs showed a critical hit or miss in at least one arm. The sample included 14 such pairs among 48. Reweighting each stratum to its finite population share gave +0.0092 across eight starts with 96 verified continuations and no corrections. Full paralysis was eligible but absent. Actual hidden teams were held fixed. Continuations used a damage policy. The result cannot be extrapolated to the full search player. These forks do not add to benchmark or training totals.
- The separate [lineup generator](../../../src/lineup-evolution.ts) produced 14 distinct, Showdown-validated candidate recipes in a seeded test. It keeps parents, uses training IDs only, checks round trips and computes static coverage, hazard, role and speed diagnostics. Ranking requires matched development results under a single frozen pilot. Native import, actual promotion trials and multi-generation selection remain open.
- [Cohort analysis](../../../learning/visible_cohorts.py) accepts only a pinned, independently approved, sanitized local label export. It checks player, lineup and chronological separation, rejects conflicting duplicates and reports shrunk opponent frequencies by rating band and tournament metadata. All eight tests used synthetic labels. No new human data or imitation player was used.

## Reproduction

Use the pinned dependencies and models, then run these commands from the project root. Choose an unused output directory. This example measures the revised conventional screen. Repeat the two benchmark commands with the other revised styles and starting seeds in the table. Timing-dependent decisions can vary. A replay of saved orders must reproduce exactly.

```sh
set -eu
npm test
npm run engine:build
npm run engine:test
node scripts/check-native.mjs 12 --ou --reasoning
node scripts/check-reasoning.mjs
python3 -B -m unittest discover -s learning -p 'test_visible_cohorts.py'
out=runs/reasoning-pilot
node scripts/reasoning-study.mjs "$out" conventional base 211031000 24 25 3 extended
node scripts/reasoning-study.mjs "$out" conventional reason 211031000 24 25 3 extended
for arm in base reason
do
  d="$out/$arm-conventional"
  node scripts/parity.mjs --replays "$d" --save
  node scripts/check-native.mjs --replays "$d" --reasoning --save
  node scripts/check-native.mjs --replays "$d" --reasoning --other-seat --save
done
node scripts/reasoning-score.mjs "$out/base-conventional" "$out/reason-conventional"
node scripts/reasoning-forks.mjs "$out/reason-conventional" 12 "$out/forks" 3
node scripts/reasoning-strata.mjs "$out/reason-conventional" 4 "$out/strata" 24 6
```

An interrupted benchmark accepts the same study command with a final `--resume` if the manifest and engine still match. The study runner is independent of the league. Keep diagnostic traces private. No automatic restarts.

Before considering a release, isolate the sparse-response and forecasting effects, improve timing, repeat simulator checks and compare against the current integrated player. Require two independent 1,000-pair blocks with fresh held-out teams, fixed seeds, swapped seats, equal clocks and hardware, paired 95% lower bounds strictly above 50% in each direct comparison, legal orders, replay and state parity, regression review, data freshness review and passing CI. Reserve public opponents for authorized runnable copies. Pokerus remains unverified.
