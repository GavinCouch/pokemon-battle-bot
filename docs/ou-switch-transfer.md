# Does the switch forecast carry over?

**The independent check was inconclusive.** Adjusting the odds of switching using one previous decision per side helped on the development games. On the separately screened replays the changes in log loss and Brier loss were small, their directions differed, and all primary intervals included zero. The experimental forecast remains offline.

## How the idea arose

The [history study](ou-history.md) found a switch signal without proving that longer histories helped overall. We fitted a separate linear correction to switch odds from 76,653 eligible training decisions. The correction considered each side's last known order, age of the observation, visible move properties, active slot changes and HP changes. It preserved the relative odds of moves, Tera use and switch destinations within their groups. The joint log loss change versus the calibrated forecast was −0.00134 [−0.00293, +0.00020] and the Brier change was −0.00030 [−0.00076, +0.00015]. These did not meet the planned criteria.

One control looked more promising. We kept the weights of the earlier single-step neural model, using only its adjustment to switch odds. This was an exploratory choice after examining development results. We then froze it for a separate check. Both comparisons use the same three training seeds. The current board is visible when the player acts. Histories from both players become available only after the turn resolves.

## How much evidence survived

We examined only the same eight pinned local shards. No extra downloads or fits were needed. Both training ratings were at least 1800. For evaluation we chose September through December 2025, after the fitting months and in the same period as development. The lower of the two pregame ratings had to be 1700–1799. The higher rating had to be below 3000. This is a check of transfer to a nearby rating group. In 20 of the 21 retained games both players were below 1800.

After screening 466,408 headers, 1,910 replays met the candidate conditions. The existing checks for legal identities, sufficient play, continuity and verified winners retained 1,568. We used pregame headers to protect earlier cohorts, including both-1800+ games and the separate 2026 rating group. Prior identities and six-species rosters ruled out 1,543 candidates. Three reused a player or roster within the new group, and one was a mirror. The remaining **21 games** gave 1,035 eligible decisions, including 219 switches. Another 135 choices were ambiguous. Neither the 380 original test games nor the earlier 54-game check supplied decision rows.

## What we measured

The [numeric record](ou-switch-transfer.json) keeps both experiments and their separate controls. Each battle receives equal weight. The reported changes average across seeds before 10,000 bootstrap resamples of whole matched battles. The table compares switch-only neural corrections with the original calibrated probabilities. Lower is better.

| Loss | Development, 144 games | Independent group, 21 games |
| --- | ---: | ---: |
| Binary switch log loss | −0.00285 [−0.00414, −0.00159] | −0.00023 [−0.00364, +0.00350] |
| Binary switch Brier | −0.00082 [−0.00133, −0.00032] | +0.00017 [−0.00120, +0.00171] |
| Full order log loss | −0.00272 [−0.00396, −0.00151] | −0.00011 [−0.00338, +0.00349] |
| Full order Brier | −0.00061 [−0.00104, −0.00020] | +0.00015 [−0.00080, +0.00121] |

The four intervals also included zero against a separately trained current-board control in the independent sample. We required all eight upper limits to be below zero and at least 20 games. This small group cannot distinguish a weak transfer effect from a shift in competition, the unusual rosters that survive the filter, or sampling variation. We leave the question open. Neither experiment counts toward training games or establishes playing strength.

## Reproduction

Finish the [history experiment](ou-history.md#reproduce-locally) with the same locally authorized shards and a private output directory. Keep the evaluation groups isolated. The first two commands use only the training and development stream. The final two prepare and score the separate evaluation group. Reproduction uses fixed methods and inputs. Do not tune against its scores.

```sh
umask 077
bin="${CARGO_TARGET_DIR:-engine/target}/release"
input=("$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/bases.json")
paths=("$STUDY/cpu" "$STUDY/calibration" "$STUDY/history")
for step in fit evaluate
do
  python3 learning/study_recent_switch.py "$step" "${input[@]}" "$STUDY/cross" "${paths[@]}" "$STUDY/switches"
done
python3 learning/switch_verification.py validate "$STUDY/development.bin" "${paths[@]}" "$STUDY/validation.json"
python3 learning/replay_transfer.py "$SHARDS" "$STUDY/dex.json" "$bin/expert_rows" "$STUDY/switch-check" --switch-transfer
python3 learning/switch_verification.py score "$STUDY/switch-check" "${paths[@]}" "$STUDY/switch-result.json"
```
