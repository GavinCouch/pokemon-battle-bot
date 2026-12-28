# Which Gen 9 OU games teach a better evaluator?

**A small model trained on 4,096 checked games beat the guided player in both short-clock comparisons.** It learned to estimate who ultimately wins from a battle position. Both players used the same move policy, team preview routine and search settings. The new evaluator remains experimental. A short-clock result leaves open how it performs against stronger opponents and under longer clocks.

All games here were local. They contribute zero games to the training league. No online player, rating or ladder position was tested. There is no authorized runnable Pokerus comparison.

The [playing follow-up](ou-teacher-play.md) takes the six depth-study models back into search. It measures wins, draws, losses and paired changes on new teams with a common opponent and equal work.

## Direct play against the guided player

Each row covers 1,000 fixed matchups and two games per matchup. Players swap seats with the same simulator seed and teams. A tie earns half a point. Each 95% interval comes from 10,000 bootstrap draws of whole pairs. The last column assigns a loss to the candidate in **every** game with a late order by either player. A game with two late orders still counts once.

| Training target | Panel | W–L–D | Score and paired 95% interval | With late games charged |
| --- | --- | ---: | ---: | ---: |
| Mostly later estimates | Extended | 1,043–956–1 | 52.175% [50.150, 54.200] | 52.150% [50.150, 54.150] |
| Mostly later estimates | Mixed | 1,038–962–0 | 51.900% [49.900, 53.850] | 51.900% [49.900, 53.850] |
| Final outcome | Extended | 1,048–952–0 | 52.400% [50.450, 54.350] | 52.300% [50.350, 54.250] |
| Final outcome | Mixed | 1,067–932–1 | 53.375% [51.475, 55.275] | 53.325% [51.425, 55.200] |

The first candidate failed. In addition to the mixed interval crossing 50%, 153 extended matchups shared a species preview with earlier work. Excluding those pairs gave 51.33% [49.11, 53.45]. There were three late orders in two extended games and one late order in one mixed game. We retained all original outcomes.

The final-outcome experiment used **new blocks**, screened before play for earlier builds and unordered species previews. The 4,000 team previews in those two blocks were distinct. Three extended and two mixed games had a late choice. The four lower bounds for this candidate stayed above 50%. The comparisons do not reuse the first candidate’s opponents as a control for the second. Differences between their scores cannot isolate the effect of a training target.

Both experiments used an M3 Ultra, 16 workers, one search thread per player, eight sampled worlds and a 50 ms budget per decision. The baseline was [main at d6bee60](https://github.com/GavinCouch/pokemon-battle-bot/commit/d6bee60f6669bc38da39801d438232f429d75fd4). The test referee used [Showdown 3d8b6ce7](https://github.com/smogon/pokemon-showdown/commit/3d8b6ce765e3545403a6f0e69b916681716b59ee) and November 2026 OU usage at 1695. The common compatibility change is in the [referee patch](ou-guided-referee.patch). The candidate also used the [fixed-work evaluator optimizations](https://github.com/GavinCouch/pokemon-battle-bot/pull/47). More simulations can fit into a given clock with different builds. These results measure each complete player.

The final-outcome comparison checked all 4,000 referee replays, 372,357 orders and 1,809,669 public messages. Both native seat checks ran on every game. Private-information perturbations used the first six pairs and each pair at offset 13 modulo 20. There were no fallback or unavailable orders, rejected replays or public message mismatches. The game-weighted Brier scores for live forecasts were 0.15367 versus 0.15853 on extended and 0.15249 versus 0.15881 on mixed. A lower score indicates smaller squared probability errors.

The [direct evidence](ou-teacher.json) records seeds, hashes, settings and ordered W/D/L pairs. Each adjacent pair of letters is one matchup. Late order indices are zero-based game offsets and earlier-matchup indices are zero-based pair offsets. Run `npm test` to recalculate all four rows, both sensitivity checks and the training totals. The private team schedules, game logs and weights are excluded.

## What counted as training data?

The local teacher was the guided player on both sides, with independent player seeds and the pinned training simulator `fffbaec21d70695badea6bdf6b6c2d2747c56954`. Each process saw its own request and legal menu. The referee waited for both choices before advancing the turn. A separate Rust observer could see both teams and the simulator seed **only after all actions were recorded**. It reconstructed the positions for training and checked the actions, public events, winner and final turn. In a match the evaluator sees simulated positions from the player’s hypotheses. It has no access to the opposing request or unsubmitted choice.

The reader requires exact replay, valid menus, complete search budgets, finite values and matching provenance. It keeps team previews and forced choices separate. Training requires a decisive result in 8–200 turns and six recorded KOs on the losing side. It rejects repeated switch cycles of eight consecutive joint switches, unavailable choices and fallbacks. An unfinished game earns no label. These filters cannot identify every strategic error. Some valid games with revival or long defensive lines are outside the sample.

The initial 4,096 accepted games yielded 208,200 positions and 366,430 searched decisions at 6,144 simulations each. There were 6,453 forced orders and 8,192 team previews. All 381,075 orders were checked against their menus. A separate 512-game group selected the stopping point. Re-reading archived games to certify them adds no examples.

## Why use the final result?

The model compares 192 features per team. It starts with the repository value network and initializes the extra input columns to zero. Training reduces the influence of very long games. Validation averages squared error within each game before averaging across games. We selected the lowest validation Brier score over 24 epochs separately for each of three fixed training seeds.

| Target | Validation Brier | Reconstructed practice Brier |
| --- | ---: | ---: |
| 20% outcome, 80% backed-up estimate | 0.152535 | 0.146840 |
| 50% outcome, 50% backed-up estimate | 0.150338 | 0.144086 |
| Final outcome only | **0.149322** | **0.143867** |
| Downweight disagreeing estimates | 0.152466 | 0.147034 |
| Only two-sided estimates | 0.152448 | 0.146438 |

The backed-up estimate starts at the terminal outcome and moves toward later player forecasts with an update rate of 0.22, halved when only one player searched. A prediction at the current position never supplies its own target. The original hypothesis that discounting disagreements would help was inconclusive. The outcome-only change versus the first row was −0.00321 [−0.00571, −0.00070] on standard validation. The 60-game practice check used synthetic games with partially reconstructed human lineups. Its corresponding interval included zero. These were local practice results, with no inference about human player strength.

An earlier 384-pair development screen compared the same fixed training seed, 271227. Only the outcome and 50% targets were eligible under the selection rule. Their scores were 54.69% and 47.66%. The former advanced to the fresh blocks above. The other development scores were 50.33% for the original mixture, 52.60% for discounted disagreement and 54.69% for two-sided estimates. The screen is excluded from the direct comparison.

## Does extra search make better training data?

This separate study used final-outcome supervision throughout. The ordinary teacher attempted 4,096 games with 6,144 simulations per searched decision. One hit the turn limit and one finished with a switch cycle. The deeper teacher replayed the first 2,048 matchups from the same opening seeds with twice the search. It had two turn cuts. We removed both versions of a matchup whenever either failed. That left 2,044 paired matchups. The winning side agreed 63.75% of the time. A single outcome is a noisy target even when both players search deeply.

Each treatment used the same three training seeds, 4,800 optimizer steps per seed and 1,024 observations per batch. All 18 selections were frozen before opening the development outcomes. Of 768 separate games at 16,384 simulations, 767 finished and one was cut. The accepted games contributed 41,634 positions and 76,117 verified orders. All scores below give equal weight to each game.

| Training source | Accepted games | Brier | Log loss | Winner accuracy |
| --- | ---: | ---: | ---: | ---: |
| Original value model | — | 0.16247 | 0.48362 | 74.82% |
| Outcome candidate above | 4,096 | 0.15779 | 0.47112 | 75.39% |
| Ordinary, common matchups | 2,044 | 0.15910 | 0.47365 | 75.17% |
| Deep, common matchups | 2,044 | 0.15836 | 0.47445 | 75.59% |
| Ordinary, wider sample | 4,092 | 0.15734 | 0.46989 | 75.70% |
| Deep common and ordinary remainder | 4,092 | 0.15720 | 0.47120 | 75.74% |
| Refit of original training set | 4,096 | 0.15772 | 0.47117 | 75.47% |
| Combined, distinct matchups | 8,188 | **0.15579** | **0.46596** | **76.06%** |

The main contrast compared the smaller deep set with the wider ordinary set at similar search cost, 2.305 versus 2.282 billion simulations. The Brier change was +0.00102 [−0.00124, +0.00325]. The experiment did not establish an advantage for either. The combined set improved Brier by 0.00199 [0.00049, 0.00347] against the earlier outcome candidate. This is an exploratory comparison among multiple treatments on synthetic data. The smaller ordinary model selected the first epoch in all three fits. Its average validation Brier rose 0.02485 by epoch 24. The combined model selected epochs 5, 6 and 5 and rose 0.00189. Further training can make a model worse.

The [learning curves and aggregate checks](ou-depth.json) include excluded games, all seeds, comparison intervals and independent native numerical checks. The [tests](../test/teacher-evidence.test.ts) check the comparison means, accounting and stopping rules. Private per-game errors are required to reconstruct prediction intervals. More accurate predictions alone cannot qualify any of these fits as a better player.

## Run the local study

Use a clean checkout with Node 22.18 or newer, Rust and the [learning environment](learning.md). Install the pinned dependencies once. The experiment then runs on local files with no account, web match or practice server. Choose a private directory outside the repository. The example assumes a Mac with Metal acceleration. Use `cpu` for a separate CPU study. Changes to hardware or software can change timings, weights and outcomes.

```sh
set -eu
umask 077
npm ci
npm run build
npm run engine:build
work="$(mktemp -d "$HOME/ou-study.XXXXXXXX")"
echo "$work"
target="${CARGO_TARGET_DIR:-$PWD/engine/target}/release"
native="$target/value_check"
base="$PWD/models/random/value.safetensors"
device=mps
mkdir -p "$work/anchor"
```

Generate each group once. Run the same command a second time to verify every file by replay. Each restore must report all games restored. Use a single writer per directory. The worker binds the seed range, simulation settings, binaries, models, referee and roster code to the run. If interrupted, reuse that same command and directory after checking the original worker has exited. A changed input needs a fresh directory.

```sh
generate_anchor() {
  node scripts/ou-teacher.mjs "$work/anchor/$1" "$2" "$3" 20 6144 8
  node scripts/ou-teacher.mjs "$work/anchor/$1" "$2" "$3" 20 6144 8 >"$work/anchor/$1.restore"
}
generate_anchor train 27200000 4096
generate_anchor val 27300000 512
python learning/train_teacher.py "$work/anchor/train" "$work/anchor/val" \
  "$base" "$native" "$work/initial" --device "$device"
python learning/trusted_backup.py "$work/anchor/train" "$work/anchor/val" \
  "$base" "$work/initial/selection.json" "$native" "$work/targets" --device "$device"
```

The first two fitting tools require new output directories. The second runs the five targets across three seeds. It accepts an optional private practice directory after the validation directory. Omitting it skips the supplemental 60-game transfer check. These commands do not need any human replays.

For the depth study, the planner reserves the full teams and species previews before play. Its optional final argument is a private exclusion file with arrays `seeds`, `builds` and `previews`. Supply it to both planning commands when working with an existing local archive. Our original run excluded additional historical lineups and seeds. Generating a new plan without that archive reproduces the method with different lineups. Do not substitute a new schedule into an existing run.

```sh
depth="$work/depth"
node scripts/plan-ou-teacher.mjs plan "$depth" "$work/anchor"
node scripts/plan-ou-teacher.mjs verify "$depth" "$work/anchor"
generate_group() {
  dir="$depth/runs/$1"
  node scripts/ou-teacher.mjs "$dir" "$2" "$3" 20 "$4" 8 "$depth/$1.json"
  node scripts/ou-teacher.mjs "$dir" "$2" "$3" 20 "$4" 8 "$depth/$1.json" >"$depth/$1.restore"
  python learning/seal_teacher.py "$dir" "$depth/$1.restore"
}
generate_group ordinary 28120000 4096 6144
generate_group deliberate 28120000 2048 12288
python learning/quality_fit.py "$depth/runs" "$work/anchor" "$base" "$native" \
  "$work/fits" --device "$device"
generate_group development 28130000 768 16384
python learning/quality_confirmation.py "$depth/runs" "$work/anchor" "$base" \
  "$work/targets" "$work/fits"
```

The depth fit saves a chain of epoch checkpoints. Run its identical command again to continue after an interruption. The reader checks model and optimizer state, moment counts, step counts and the saved selection against prior digests. The one-time confirmation refuses changed inputs and an already completed evaluation. A failed eligibility or parity check calls for an investigation. Do not silently replace a failed matchup.

For a new playing test, use [the local benchmark](ou-guided-field.md#reproducing-the-referee-test). Freeze the competing builds, data pins, schedules, clocks and selection rule first. The candidate uses `--ou-value "$work/targets/271227/outcome.safetensors"` in place of the transferred `--value` argument. Both runs use the guided OU policy, `--stratified --reply-weight 0.72 --ou-guided --ou-beliefs --worlds 8 --threads 1`. The benchmark accepts a private JSON array with one strictly increasing integer team index per pair via `--ou-fixture-seeds`. These indices select teams independently of the battle seeds. Run the complete both-seat audits before interpreting the scores. Never use release blocks for training or choosing a checkpoint.
