# Does repeating a small high-rated replay set hurt prediction?

**The full 1,415-game sample predicted later decisions better than the 255 games with two 1900+ players.** With comparable exposure per observed choice, the change in log loss for 1900+ versus all games was +0.3567 [+0.3090, +0.4120]. Lower is better. The task is to predict the public choice a player made. These scores cannot tell us whether imitating it would improve our chance of winning.

## What changed

The [first comparison](ou-expert.md#how-much-should-we-filter-by-rating) gave every group 1,600 updates. The average 1900+ decision was seen 82.1 times. The broader sample averaged 15.6. We reran the full-budget controls and varied the amount of repetition. Every result below comes from the same CPU protocol. The earlier study used Apple’s MPS backend. Its full-budget 1900+ minus broad result of +0.7571 [+0.6862, +0.8341] remains separate.

| Selection | Games | Choices | Distinct lineups | Species | Short steps | Full exposures | Matched exposures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All 1800+ | 1,415 | 78,769 | 1,524 | 223 | 1,600 | 15.60 | 15.60 |
| Both 1900+ | 255 | 14,966 | 356 | 136 | 304 | 82.11 | 15.60 |
| Random 1800+ | 255 | 13,588–14,826 | 411–416 | 149–151 | 276–301 | 82.88–90.43 | 15.59–15.61 |
| Varied 1800+ | 255 | 14,275–14,355 | 510 | 221–223 | 290–292 | 85.60–86.08 | 15.58–15.62 |

* **Earlier stop** keeps the original order, learning-rate path, dropout stream and initialization. Save at 1,600 times the fraction of retained decisions, rounded to the nearest step.
* **Shortened schedule** uses the same batch prefix and initial weights. The learning rate decays over the smaller number of updates. The full cohort keeps 1,600 steps.
* **Random** selects the same 255 source games as the original equal-count control within each seed.
* **Varied** selects by team previews only. The first appearance of a lineup earns half a point, and each species earns one twelfth. Each later occurrence earns the reciprocal of its appearance number times that amount. Pick the highest remaining total and use a fixed seeded order to resolve ties. Mirror teams and species on both teams count twice, with the second occurrence discounted.

Every model used the same architecture and optimizer settings. Each pregame rating was at least 1,800. The stricter group required both to be at least 1,900. Eligible choices include unambiguous decisions from forfeited games. No filtering by winner. Ratings, identities, current private orders, unseen sets and results are excluded from the forecast inputs. The move prior is assembled from each training subset alone.

## How well the models predicted observed choices

| Selection | 1,600 steps | Earlier stop | Shortened schedule | Short Brier |
| --- | ---: | ---: | ---: | ---: |
| All 1800+ | 1.9985 | Same | Same | 0.7515 |
| Both 1900+ | 2.7221 | 2.4079 | 2.3553 | 0.8018 |
| Random 1800+ | 2.6827 | 2.3186 | 2.2777 | 0.7930 |
| Varied 1800+ | 2.6543 | 2.2681 | 2.2335 | 0.7933 |

Each entry gives the mean across three training seeds and 144 later games, with equal weight for every game. Loss is the negative natural log of the joint probability of the observed action. The last column is the mean sum of squared probability errors across ordinary moves, Tera moves and switch destinations. Lower is better for both measures.

| Comparison | Log loss change, paired 95% | Same change, grouped by lineup | Brier change, paired 95% |
| --- | ---: | ---: | ---: |
| 1900+ earlier stop vs full | −0.3142 [−0.3449, −0.2844] | −0.3142 [−0.3341, −0.2741] | −0.0526 [−0.0580, −0.0473] |
| 1900+ shortened schedule vs earlier stop | −0.0527 [−0.0637, −0.0419] | −0.0527 [−0.0602, −0.0378] | −0.0096 [−0.0124, −0.0068] |
| 1900+ shortened schedule vs full | −0.3668 [−0.4048, −0.3303] | −0.3668 [−0.3880, −0.3185] | −0.0622 [−0.0687, −0.0559] |
| 1900+ vs random at 255 games | +0.0775 [+0.0392, +0.1216] | +0.0775 [+0.0305, +0.1343] | +0.0088 [+0.0048, +0.0129] |
| 1900+ vs all | +0.3567 [+0.3090, +0.4120] | +0.3567 [+0.3100, +0.4186] | +0.0503 [+0.0457, +0.0551] |
| Varied vs random at 255 games | −0.0443 [−0.0760, −0.0135] | −0.0443 [−0.0699, +0.0080] | +0.0003 [−0.0043, +0.0048] |
| Varied vs all | +0.2349 [+0.2099, +0.2611] | +0.2349 [+0.2130, +0.2851] | +0.0418 [+0.0367, +0.0469] |
| Random vs all | +0.2792 [+0.2541, +0.3061] | +0.2792 [+0.2613, +0.3037] | +0.0415 [+0.0372, +0.0459] |

The last five rows use matched exposure and the shortened learning-rate schedule. Differences are first group minus second. For 1900+ play alone, stopping earlier changed loss by −0.3142 [−0.3449, −0.2844]. At equal game counts and matched exposure, the difference between the strict and random samples was +0.0775 [+0.0392, +0.1216].

## How much do lineups matter?

Choosing varied lineups at 255 games looked promising on log loss. The gain became uncertain when we resampled groups of games sharing a lineup. The 95% interval for varied minus random ran from −0.0699 to +0.0080. The interval for joint Brier change also included zero. For predicting whether a player would use Tera, Brier error increased by 0.00047 [0.00002, 0.00092]. This small adverse result is one of many exploratory comparisons. The varied selection has no demonstrated advantage for play.

With the training and validation streams fixed, 17 of the 144 later matchups included a species missing from the entire training set. For the 36 games with the rarest minimum species frequency, varied minus random log loss was −0.0985 [−0.1807, −0.0179]. For the other 108 it was −0.0262 [−0.0571, +0.0036]. We counted appearances in training previews, using zero for unseen species and breaking ties by the preexisting game key. The final included game had a least frequent species with 7 appearances. These subgroup estimates are exploratory.

The same caution applies to the rare-species result. Resampling lineup groups gave an interval of −0.1526 to +0.0204. The broad sample continued to outperform the varied subset in this subgroup, with a log loss advantage of 0.2315 [0.1689, 0.2993] using whole-game resampling.

## Checks and limits

* Three training seeds, 279005 through 279007, give 21 fits and 30 saved endpoints including early stops. All 30 optimizer restores on the same Mac reproduced the next step. All 253,440 model and position combinations agreed with Rust on the top category, move, destination and family. Maximum absolute logit discrepancy was 1.14e-05.
* We compared a portable and a local implementation of the assessment on the same snapshots. A further calculation used only native logits, explicitly enumerating the joint action probabilities. Across 1,202 reported statistics, its largest discrepancy from the Python calculations was 4.76e-08.
* The 8,448 eligible decisions came from a later, player-disjoint and lineup-disjoint development group. We averaged paired changes across seeds within each game before resampling 10,000 times with seed 291002. The sensitivity column resamples 51 connected components of games sharing either lineup, retaining equal weight per game. The largest component had 65 games.
* Only 12 development games had both ratings at or above 1,900. The same development games have supported earlier experiments. Repeated players within this group, historical metagame changes, replay publication bias and multiple comparisons limit interpretation. No final holdout, new collection, live matches, release qualification or league progress.

## Reproduce locally

Use the existing corrected training and development stream, public vocabulary and species map from the [calibration procedure](ou-forecast.md). Use only data you have permission to process. None of the commands fetches replays. The final test partition stays closed.

Use a prepared checkout with the [pinned software](ou-expert.md#reproduce-the-prior-comparisons), Python 3.11 or later, PyTorch, NumPy, PyArrow and safetensors. Build the Rust checker with the same toolchain for the entire run. From the repository root, set `STUDY` to the prepared private directory outside this checkout. The commands below use Bash arrays.

~~~bash
set -euo pipefail
umask 077
export PYTHONDONTWRITEBYTECODE=1 PYTHONHASHSEED=0
export OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 MKL_NUM_THREADS=3 OMP_NUM_THREADS=3
cargo build --locked --release --manifest-path engine/Cargo.toml --bin expert_check
bin="${CARGO_TARGET_DIR:-engine/target}/release"
export OU_EXPOSURE_ROWS="$STUDY/development.bin"
export OU_EXPOSURE_VOCABULARY="$STUDY/vocabulary.json"
export OU_EXPOSURE_BASES="$STUDY/bases.json"
export OU_EXPOSURE_NATIVE="$bin/expert_check"
OU_EXPOSURE_TEST_INPUTS=1 python3 learning/test_replay_exposure.py -v
args=(--rows "$OU_EXPOSURE_ROWS" --vocabulary "$OU_EXPOSURE_VOCABULARY"
      --bases "$OU_EXPOSURE_BASES" --native "$OU_EXPOSURE_NATIVE"
      --out "$STUDY/exposure")
for stage in plan train restore assess
do
  python3 learning/replay_exposure.py "$stage" "${args[@]}"
done
~~~

The planner checks source digests, builds fixed schedules and records the native binary and Python code identities. The trainer receives only selected training rows. Each run starts from a fresh initialization and constructs its move prior from that cohort alone. Training saves a digest of the next optimizer update separately from the exported state. Restoration verifies all 30 saved states and reproduces each next update before assessment. The extra update is a disposable check. It never enters the exported predictor.

Use an empty output directory for a new run. Keep interrupted artifacts. Check that no process is writing before any recovery. The trainer can reuse complete records from the same plan. If an individual model directory is incomplete or a digest changes, start a separately named run. Keep every dataset, weight file and optimizer snapshot private. The [published results](ou-exposure.json) contain aggregate checks only. The extra rare-species analysis used a second implementation of the probability calculations. The portable script reproduces the core comparison, including the lineup sensitivity.
