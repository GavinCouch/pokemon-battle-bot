# Compare local battle results

[Controlled opening alternatives](ou-openings.md) tested 4,046 disagreements from 1,137 high-rated public games. Substituting the recorded order changed the simulated score by +0.04 percentage points [−1.61, +1.72]. All 16,196 continuations matched native replay. The analysis reports the original failed switch, recovery, unsupported orders and two quarantined conditions.

[Training exposure](ou-exposure.md) compared all 1,415 games with 255 where both players were rated 1900+ and two equal-count controls. The strict subset changed joint prediction loss by +0.3567 [+0.3090, +0.4120] versus all games at similar exposure per decision. No player changes.

[Switch prediction transfer](ou-switch-transfer.md) tested a development signal on 1,035 decisions in 21 separately screened games. All primary intervals included zero. Neither experiment changed the player.

[High-rated OU replay study](ou-expert.md) separates held-out prediction from playing strength. It includes the selection filters, five training comparisons, paired battle outcomes and simulator checks. Across [21 additional fits](ou-expert.md#how-much-should-we-filter-by-rating), game-weighted validation loss rose from 1.996 to 2.753 when the minimum rating for both players increased from 1800 to 1900. The experimental forecast stays off in the companion. The [Encore correction](ou-expert.md#correction-to-the-replay-labels) removed 182 ambiguous training and validation labels. The historical test remains closed.

[Two follow-up studies](ou-history.md) tested earlier decisions and move-specific Tera odds. The most useful hint was an improvement in switch prediction from each side’s last public action. Both full-order tests fell short.

[Thirty matched replay training runs](ou-expert.md#what-does-a-species-usually-carry) tested position filters and move frequencies. The Gen 9 move pool reduced mean validation loss by 0.03974 nats [0.02844, 0.05198]. [Frozen forecasts](ou-expert.md#can-the-prior-help-with-the-weights-frozen) recovered most of that change with no parameter updates. These comparisons leave the installed player and the historical human test untouched.

[Move pairs](ou-expert.md#what-does-a-revealed-move-tell-us) improved the 1800+ replay forecast on a separate 54-game sample in which one or both players were below the training floor. Joint loss fell from 1.98689 to 1.97441 nats, a reduction of 0.01248 [0.00680, 0.01825]. All nine fixed models and controls matched native top choices across all 2,255 decisions.

[Teammate evidence and play tests](ou-expert.md#can-teammates-predict-a-hidden-move) lowered validation log loss by 0.00617. The same adjustment scored 48.05% against the guided player, compared with 50.91% for its move-pair parent. The paired difference was −2.86 percentage points [−5.99, +0.26]. All seven comparisons with their respective controls include zero. The [scores by seed](ou-partners.json) cover 6,912 game results on 768 mixed matchups after excluding one repeated control.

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
