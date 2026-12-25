# Gen 9 OU research review • December 24, 2026

## Which version should play?

Keep the experimental v3 bundle out of automatic selection. In a short-clock retest the interval included even on standard teams and fell below even on the mixed pool. This comparison used a research engine with the partial-trap correction and focused replies on **both** sides. It does not measure the change from public main or isolate one neural network.

| First seed | Pool | v3 wins / ties / losses | Score | Paired 95% interval |
| --- | --- | ---: | ---: | ---: |
| 243110000 | Extended Battle Factory | 970 / 0 / 1,030 | 48.50% | 46.50–50.50% |
| 243120000 | Mixed | 949 / 1 / 1,050 | 47.475% | 45.55–49.425% |

Each block contains 1,000 distinct matchups with seats swapped. The teams and battle RNG seed remain fixed within a pair. There were 4,000 distinct full team builds across the two blocks. Two species combinations repeated with different sets. These generated teams do not represent a curated tournament field.

The same M3 Ultra ran both players locally with one thread, eight sampled worlds, the same preview logic and a soft 20 ms target per decision. Eighteen matchup workers ran concurrently. The candidate exceeded that target on 447 and 517 decisions, the control on 441 and 566. Neither used a fallback. The 20 ms results cannot resolve performance at 200 ms. Earlier favorable 200 ms runs lacked retained inputs for independent model and state verification.

The experimental actor sees the bench and the dedicated residual evaluator scores OU positions. The candidate also enabled speed inference and interleaved search. These additions were intended to improve coverage of reserves, hidden sets and simultaneous replies. Together they explored fewer nodes at equal time. Separate ablations are needed to identify causes. The candidate has 319,517 actor and 32,337 evaluator parameters. The separate 28,034,199-parameter Apex Transformer was absent from both players.

Both blocks had zero unavailable orders and zero fallbacks. All 4,000 replays matched across 1,785,822 public messages. The player-state checks covered 356,769 non-preview requests across both seats. The v3 predictions had slightly lower decision-level Brier scores on the extended (0.16803 vs 0.17171) and mixed (0.16576 vs 0.16789) pools. Better estimates on the visited positions did not translate into more wins.

### Evidence and limitations

The [score records](ou-review.json) give two symbols per matchup in increasing seed order. W, T and L mean a win, tie or loss for v3. The test suite recomputes each score and 95% interval by resampling whole pairs 10,000 times. The report includes player input digests, measured timings and per-decision Brier scores where estimates were returned. Decisions within a game are correlated. Results can be checked without publishing private replays, model files or third-party datasets. The research binaries and data are not distributed here.

The simulator pin was `fffbaec21d70695badea6bdf6b6c2d2747c56954`. A separate December 24 check found upstream Showdown at `54ec6f0868122a11932f820f89494ad6acb0f733`. November 2026 OU statistics at cutoff 1695 remained the latest paired usage and lead tables found. Revalidate rules, team generation and models together before making a current competitive claim.

## Follow-up checks

These [paired diagnostics](ou-diagnostics.json) used the repaired local research build, the previous v2 actor, the extended team pool and both seats. The two trials answer different questions. Neither counts toward training or promotion.

- **Endgame search** • At seed 243130000, keeping exact active HP separate late in the game scored 129–127 over 128 pairs against the same engine without this option. Both sides used the same 2,048-node setting and eight worlds. The paired interval was 49.22–51.56% and 125 pairs split. Leave it off by default.
- **Public opponent** • At seed 243140000, the repaired search won 100 of 128 games against the local CPU adapter for Metamon Alakazam with a strict legal mask and random lead. The 64-pair interval was 71.09–84.38%. Both had a soft 50 ms target. Search exceeded it zero times and Alakazam 12 times. The result applies only to this adapter, pool and clock. It cannot measure progress since earlier tests with other settings.

All 384 games passed replay and state checks with zero fallbacks and zero unavailable orders. The separate player verifier previously rebuilt default teams for extended matches. It now validates the fixture against the recorded seed and pool, then uses it to reconstruct each request. All 5,559 Alakazam decisions reproduced from that player's own information. The original games and outcomes are unchanged.

## Training quality

The separate local CPU league was last verified at **311,178,405 completed games** including the parent once. Its 311,427,072 attempts included 248,667 cuts. The count excludes all evaluation games and unsaved work. It describes saved volume only. There is no retrospective certification of every training example.

The experimental training audit found cuts scored as draws, opponent changes within games, future information in replay observations and iterations called promoted without a gate. Local repairs filter incomplete trajectories, keep rivals stable, guard labels and split replay examples by time, player and roster. The revised generator retained 4,094 of 4,096 attempts in a diagnostic. A separate tiny training trial failed its development check. Both have zero league credit. Keep these pipelines experimental pending further validation. Historical data must be regenerated before reuse with these safeguards.

## What would establish a lead over Pokerus?

The [author describes a private player](https://www.smogon.com/forums/threads/pokerus-selfplay-teambuilder-bot-reached-1-on-gen9-ou-ladder.3790884/). No authorized runnable opponent was available. The old 34–26 portfolio result used one local player on both sides and six opposing teams seen during selection. Its runner could expose private events and score unfinished games as ties. Discard it as competitive evidence.

For a direct comparison, verify the opponent version and authorization first. Freeze both players, clocks, hardware, a meaningful target margin and two fresh 1,000-pair blocks before looking at outcomes. Require both paired lower bounds above even, a meaningful effect, valid orders, replay and state parity, equal resource accounting, regression checks and passing CI. Test team generation separately with a common player. No online games or ladder claims.

## Reproduction safeguards

- The benchmark now records hashes of the compiled referee modules, worker commands and direct file arguments. A changed input blocks resume. Old unsealed runs remain historical records. Keep any wrapper dependencies and environment pins separately.
- The local lineup evaluator in `learning/team_tournament.cjs` accepts validated packed teams and a trusted local command. It isolates private channels, swaps both teams over a common seed, replays every result and aborts on unfinished games, invalid choices or fallback. It measures lineups only.
- The extension can reconnect after in-page navigation when the selected tab, current document and binding agree. The stop control remains available after navigation. No automatic online play is part of testing.
