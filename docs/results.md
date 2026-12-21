# Compare local battle results

Build an offline report from this checkout. After installing dependencies, these commands work without a network connection.

```sh
npm run build
npm run results -- runs/results.html
```

Open `runs/results.html` in your browser. Use a new filename to keep an earlier report. The report needs no server, app, account or extension. Only opening a link to the recorded pairs on GitHub leaves the file.

Start with **Gen 9 OU**. Choose **Public bots** to see locally runnable opponents, **Internal tests** to compare versions of our player, or **Baselines** to see results against simpler players. Additional experiment and team filters appear once those archives are available. Use **Clear filters** before searching across formats. Select any row to inspect wins, ties, losses, fallback orders, seats and latencies. Unreleased players are identified separately.

The [generator](../scripts/results.mjs) validates complete seat pairs, consecutive seeds, counts and recorded replay totals. It recomputes the score and 95% interval from the raw pair outcomes. Building this page does not rerun the games. Use the linked source directories to examine replay checks and experiment settings. This view covers selected archived comparisons with at least 1,000 pairs. Policy-training diagnostics, repeated practice positions and small pilots are separate.

The [OU and public opponent audit](ou-evidence.md) covers separate local runs, including unfinished trials. The chart uses only complete pair archives present in this checkout. Where a fallback log is available, the generator checks both players’ totals and identifies each affected game by seed and seat. The detail view also shows the score and paired interval if every game with an opponent fallback counts as a loss. Several fallback orders in one game count once.

### What the numbers mean

- Score is the win fraction plus half the tie fraction. The interval resamples pairs with replacement 10,000 times. A 100% score against random choices describes a particular sample with no bootstrap variation.
- A soft time target can be exceeded. Compare both players' median, 95th percentile and overrun counts. A fixed simulation count can cost very different amounts of time across players.
- For roster tests we hold the player fixed. Each observation contains all four games against one opponent. The change in percentage points is the evolved roster's score less that of the original selection.
- A strong result in one format, team pool or budget does not establish strength in others. This report does not estimate ladder rank. **Pokerus is unverified.** Testing other players on its public teams cannot establish a direct result.

All results are from local simulations. **Unauthorized online automation can get your account banned.**
