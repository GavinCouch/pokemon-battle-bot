# Compare local battle results

**[Forecasts and playing outcomes](ou-renewal-results.md)** · The 20,468-game fit changed the score against the same guided opponent by +1.76 and -0.44 percentage points compared with the 8,188-game fit. The wider pool did not show a clear improvement over the earlier fit in both panels. See [all seed metrics](ou-renewal-results.json) and [the paired playing results](ou-teacher-play-screen.json).

[Training quality and playing strength](ou-teacher.md) records the two OU value model trials, schedule overlap, late choices, both-seat replay checks and a separate training depth comparison. The [pair scores](ou-teacher.json) and [learning curves](ou-depth.json) can be checked with `npm test`.

[Training depth in actual play](ou-teacher-play.md) covers 18,432 local games, including the control and an unequal-search diagnostic. At similar training cost, the deeper model changed the score against guided play by −5.52 [−9.47, −1.56] percentage points on extended teams and 0.00 [−3.52, +3.52] on mixed teams. The brackets show 95% intervals resampled by matchup. The [seat outcomes](ou-teacher-play.json) retain every draw. A separate repeat checks reproducibility and adds no games.

[Combined value model](ou-teacher-direct.md) · The 8,188-game model **cleared both direct blocks** with scores of 53.700% and 53.400% against the guided player at 50 ms. The [250 ms follow-up](ou-combined-field.md) scored 54.69% on extended teams and 50.39% on mixed teams. The mixed result is inconclusive. An earlier Alakazam block stopped when the rival adapter could not map a switch. Guided search remains the default.

**[Independent opponents](ou-teacher-rivals.md)** · In 4,736 additional local games the combined player scored 79.69% against Alakazam and 74.22% against Foul Play. Guided search scored 77.08% and 68.55%. Both intervals for the change include zero. None of the five rivals showed a clear gain in both blocks. Foul Play used its timing buffer in every game. No result is available for Pokerus.

**[Training and search controls](ou-teacher-controls.md)** · Using high-rated players’ opening choices in synthetic training hurt on extended teams and gave an uncertain change on mixed teams. Splitting search equally among all legal choices hurt both pools. These tests hold the search budget fixed and check both seats with two simulator revisions.

[December 27 OU qualification](ou-guided-field.md) records two positive direct comparisons on a newer simulator, separate opponent regressions, clock exceptions and the selected-tab checks. The two direct scores were 55.00% and 53.95%.

[Guided OU follow-up](ou-guided.md) documents the response bias, startup delay, fixed-position comparisons, independent paired blocks and remaining limitations.

[December 25 OU development screen](ou-apex.md) includes the paired search regression, diagnostic teacher and lineup checks, scope and reproduction steps.

[December 24 OU audit and paired results](ou-review.md) covers the experimental v3 retest, calibration, team selection and why the model did not advance. These development matches have zero training credit.

Build an offline report from this checkout. After installing dependencies, these commands work without a network connection.

```sh
npm run build
npm run results -- runs/results.html
```

Open `runs/results.html` in your browser. Use a new filename to keep an earlier report. The report needs no server, app, account or extension. Only opening a link to the recorded pairs on GitHub leaves the file.

Start with **Gen 9 OU**. Choose **Public bots** to see locally runnable opponents, **Internal tests** to compare versions of our player, or **Baselines** to see results against simpler players. Additional experiment and team filters appear once those archives are available. Use **Clear filters** before searching across formats. Select any row to inspect wins, ties, losses, fallback orders, seats and latencies. Unreleased players are identified separately.

The [generator](../scripts/results.mjs) validates complete seat pairs, consecutive seeds, counts and recorded replay totals. It recomputes the score and 95% interval from the raw pair outcomes. Building this page does not rerun the games. Use the linked source directories to examine replay checks and experiment settings. This view covers selected archived comparisons with at least 1,000 pairs. Policy-training diagnostics, repeated practice positions and small pilots are separate.

The [Gen 9 OU reasoning pilots](../benchmarks/research/reasoning/) use smaller development blocks. Their score changes, calibration and timing are reported separately.

### What the numbers mean

- Score is the win fraction plus half the tie fraction. The interval resamples pairs with replacement 10,000 times. A 100% score against random choices describes a particular sample with no bootstrap variation.
- A soft time target can be exceeded. Compare both players' median, 95th percentile and overrun counts. A fixed simulation count can cost very different amounts of time across players.
- For roster tests we hold the player fixed. Each observation contains all four games against one opponent. The change in percentage points is the evolved roster's score less that of the original selection.
- A strong result in one format, team pool or budget does not establish strength in others. This report does not estimate ladder rank. **Pokerus is unverified.** Testing other players on its public teams cannot establish a direct result.

All results are from local simulations. **Unauthorized online automation can get your account banned.**
