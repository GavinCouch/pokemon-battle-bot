# Can an OU teacher improve the next learner?

The [8,188-game estimator](ou-teacher-direct.md) won two direct short-clock blocks. Its [longer-clock results](ou-combined-field.md) were mixed. This experiment asks two separate questions. If the stronger short-clock evaluator generates new teaching games, does a learner trained on those games forecast outcomes better? Once the data are fixed, can we learn more by giving extra weight to positions where search and a frozen board evaluator disagree?

The experiment runs offline. It leaves the shipped adviser, browser controls, installed models, opponent files and league checkpoints alone. Forecasts on generated games are development measurements. Stronger play requires fresh games against independent opponents.

## Controlled data

Use the existing guided policy for every decision on both sides. In one treatment the teacher uses the original transferred value function. In the other it uses the previously selected Gen 9 OU checkpoint from seed 271227. Bind its exact digest, source, format, architecture, generation, fit identity, training set and parent. All other settings, including the visible information barrier, fixed 6,144 simulations over eight worlds and a single CPU search thread, are identical.

| Partition | Original evaluator | OU evaluator | Use |
| --- | ---: | ---: | --- |
| Smoke | 8 | 8 | Check paired execution and restoration only |
| Matched | 4,096 | 4,096 | Same matchups and seeds, admit the intersection |
| Additional | 0 | 8,192 | Distinct training games for the scale comparison |
| Internal evaluation | 1,024 | 1,024 | Disjoint populations opened only after every model is frozen |

These numbers specify a design. Report actual attempts, completed games and eligible recordings separately. Each row in the matched training split is an entire game. A rejected recording removes both versions from the comparison. Never include both versions in a training arm. Use a single held-out selection set of 512 previous validation games. Keep the old qualification and evaluation games closed.

Before generation, reserve fresh training fixture indices, roster identities, species previews and battle seeds against previous studies. Audit the full plan independently. Include all prior rejected attempts in the exclusions. Require distinct full rosters and six-species lineups even for different builds of the same six. Keep the resulting plan, team hashes and model files locally.

## Recording quality

The player receives its own view and legal choices. It submits an order without seeing the other current choice. Only after orders are fixed may the independent simulator reconstruct the hypothetical boards used for training. Its full state must never cross the player's input boundary.

* Check each decision as it happens, including decisions in games that later end early. Stop on fallback, missing search, invalid order, inconsistent labels or simulator failure. Preserve technical incidents for review.
* Remove cuts, ties, games outside 8 to 200 turns, endings without six opposing knockouts and sustained simultaneous switch cycles. Require at least 95% eligible per source and across the paired intersection. Never replace an exclusion with a new matchup.
* Reopen the saved games. Match requests, legal menus, submitted orders, every event, and the independent observer output against the original. Check the full recording and the plan hashes before admitting any example.
* Count no diagnostics, generated training examples, validations or assessments in the transferred league.

## What each comparison measures

| Arm | Training source | What changes |
| --- | --- | --- |
| Anchor | Earlier screened pool | Reuse three frozen reference fits |
| Baseline | Pool plus matched original | More games from the first teacher |
| Renewed | Pool plus matched OU | New teacher at matched game count |
| Broad | Renewed plus additional OU | Wider training sample |
| Emphasis | Exact broad sample | Greater loss weight on search disagreement |
| Permuted | Exact broad sample | Shuffle the same weights within games |

Initialize every new model from the same value checkpoint used in the prior fit. Train on game outcomes. Each fit uses 24 epochs, 200 optimizer steps per epoch and batches of 1,024. Select the earliest validation minimum. The number of unique states and their expected repetitions can differ across corpora. Reuse the exact ordered batches for all three broad-data arms. Use three fixed seeds, report every one and retain the first seed for any future playing test.

For the weighting hypothesis, [Braun](https://arxiv.org/abs/2609.37447) discusses preferential replay of search corrections in chess. This study uses a different target. On each searched position compute the absolute difference between the frozen board forecast and the seat-aligned average of the players' available search estimates. Give the position weight 1 plus four times that difference. Divide these weights by their mean among searched states of the same game. Keep other states at one. The placebo permutes these factors among searched states of the same game. Preserve each game's total weight. An outcome, future estimate or later move never determines this factor. The original pool was seen by the frozen estimator, so report disagreement separately on old and fresh games.

The factor vector, sample order, data identities and recipe are included in restoration checks. Every epoch is an atomic save of weights, optimizer state and the best model so far. A changed input must reject a continuation. Verify the full chain, update counts, moment arrays and exported weights. Compare Python and native values on each seat orientation.

## Reproducing an authorized local run

Start with the pinned source, built native executables, the prior fit directory and the separate local reservations. The published source contains no private models or teams. A valid reservation has a full.json schedule with one record per arm, its independent recheck.json digest and a sorted array of fixture indices per arm. Reuse the same seed and array in both matched conditions. First run the disjoint smoke check. Substitute the reserved seed, label and worker count for each stage.

~~~sh
npm run build
node scripts/ou-teacher.mjs "$RUNS/baseline" "$SEED" 4096 "$WORKERS" 6144 8 "$PLAN/baseline.json"
node scripts/ou-teacher.mjs "$RUNS/renewed" "$SEED" 4096 "$WORKERS" 6144 8 "$PLAN/renewed.json" \
  --teacher-value "$FITS/271227/pooled/value.safetensors" "$TEACHER_SHA"
~~~

Run the identical command a second time on each saved source and capture its output in a separate restore log. Stop on any failure. For each successful arm certify the replay and order alignment.

~~~sh
python3 learning/seal_teacher.py "$RUNS/$ARM" "$PLAN/$ARM.restore"
~~~

After all training data pass, run the fit once. An interruption can be resumed with the exact same verified inputs and output path. A prior complete epoch must match before any new training step. Only after the freeze should the two new internal evaluation sets be generated and verified.

~~~sh
python3 learning/train_renewal.py "$DEPTH_RUNS" "$ORIGINAL" "$FITS" "$RUNS" \
  "$BASE" "$NATIVE_CHECK" "$OUT" --teacher-sha "$TEACHER_SHA" --device mps
python3 learning/assess_renewal.py "$DEPTH_RUNS" "$ORIGINAL" "$FITS" "$RUNS" \
  "$BASE" "$NATIVE_CHECK" "$OUT" --teacher-sha "$TEACHER_SHA" --device mps
~~~

## Decision rule

The primary comparison is broad against anchor. Study the change of teacher separately using renewed against baseline. Emphasis must improve on both broad and permuted. In each of the two internal populations require lower game-averaged Brier loss in all three seeds, an upper endpoint strictly below zero for the paired 95% interval, no higher average log loss, and no increase in ten-bin calibration error over 0.001. Average across seeds within each game and resample whole games 10,000 times. These checks have no family-wide guarantee. Report inconclusive results and regressions. Passing earns a new playing test only.

## Checking an older training archive

The combined benchmark signature includes the paired-game command, even though the offline teacher uses its own schedule. For the archive comparison only, if the benchmark command has changed, pass two compiled source directories with `--offline-builds OLD_DIST_SRC NEW_DIST_SRC` during both fitting and assessment. Recreate both recorded aggregate signatures. Require byte-for-byte equality for battle simulation, the competitor, format and choice modules and both tactical modules. Save the two command digests and all six shared file digests in the fit. If the builds are unavailable the comparison requires identical aggregate signatures. Independently verify that the teacher never executes the benchmark command and that every pair has its prescribed teams. Both teachers in the new comparison must always have the same complete signature.
