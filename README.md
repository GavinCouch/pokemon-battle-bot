# Pokémon Battle Bot

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

**Battle Studio** brings a local battle AI to your selected [Pokémon Showdown](https://play.pokemonshowdown.com/) tab. [Install or update the Mac companion](docs/mac.md), open the extension in your battle and choose **Connect to battle**. The browser starts the AI on your Mac. There is no separate Showdown server to run. Training is focused on **Gen 9 OU**. The engine also supports Random Battles and [other battle formats](docs/formats.md), including doubles, triples and four-player matches.

<img src="docs/showdown-panel.png" alt="The Battle Studio extension in a Gen 9 OU match shows a recommended move, alternatives, simulated replies and manual controls" width="338">

Use **Suggest** for advice or **Suggest each turn** to keep it current without submitting anything. **Play one turn** submits the current decision and pauses. **Autoplay** is off until you enable it and stays with that seat in that tab. Press **Escape** or **Pause** to take over. **Stop** releases the connection. [See how the extension handles your battle](docs/website.md).

Before a battle, [review a Gen 9 OU team](docs/mac.md#review-a-gen-9-ou-team) from the extension. Paste a Showdown export to check legality, coverage, entry damage and Speed. Change the Tera user to see how the matchup changes.

To track completed games, open **[Battle history](docs/website.md#battle-history)** before connecting. Recording is off by default. You can filter summaries by format and whether the AI sent orders.

All automated tests, training and benchmarks use local simulations. **Local practice** is optional.

## Measured results

**[Learning from checked Gen 9 OU games](docs/ou-teacher.md)** · A local model trained to predict final outcomes scored **52.40%** and **53.38%** against the guided player in separate 1,000-pair tests at 50 ms. The paired intervals stayed above even after counting games with a late choice as losses. The earlier model missed that standard. The new evaluator is experimental and the default player is unchanged.

**[Gen 9 OU guided search](docs/ou-guided-field.md)** is now the default for the native OU hybrid and the packaged companion. It beat the previous policy in two fresh 1,000-pair comparisons on Showdown revision `3d8b6ce7`. The scores were **55.00% [53.05–56.85%]** on extended teams and **53.95% [52.10–55.90%]** on mixed teams. Both paired intervals remained positive after excluding pairs with late decisions. The [original pinned study](docs/ou-guided.md) and the old policy remain reproducible.

The 6,704 local test games included longer clocks, independent public opponents and seven simulated play styles. The smaller rival comparisons had wide intervals. Several public adapters exceeded their clocks or used fallback orders. These tests do not establish a general advantage over other bots. The installer keeps the original simulator and trained weights. [Review the limits and exact settings](docs/ou-guided-field.md#independent-rivals-and-longer-clocks).

**[December 25 OU research build](docs/ou-apex.md)** · The local experiments cover shared decisions across hidden sets, Tera timing, opponent forecasts, endgame bounds, team selection and filtered training data. The combined search regressed in a small adversarial screen. The combined solver stays experimental. The guided configuration keeps the V2 actor and the transferred value network.

**[December 24 Gen 9 OU review](docs/ou-review.md)** · The experimental v3 setup scored **48.50%** and **47.475%** in two new 1,000-pair local comparisons at 20 ms per decision. It failed the promotion criteria. All 4,000 games passed replay and state checks. The larger Apex model was a separate experiment. No direct Pokerus comparison was possible.

In [two smaller follow-up tests](docs/ou-review.md#follow-up-checks), the repaired research build won 100 of 128 games against a specific offline Metamon Alakazam configuration. A separate endgame change scored 129–127 against the same build with that option disabled and remains experimental.

The [training quality review](docs/ou-review.md#training-quality) explains why 311,178,405 verified league completions cannot establish strength. The new lineup evaluator isolates each player's private information. Benchmarks record input digests to prevent mixing different builds after a restart.

[Explore the local results](docs/results.md) by format, opponent and search budget. The report shows each build separately and recomputes uncertainty from the recorded pairs.

**Gen 9 OU** uses a [dedicated policy](models/ou/) trained by playing both sides of local matches. The packaged checkpoint learned from 43,008,000 positions and won [1,972 of 2,048 development games](benchmarks/stage-6/ou/learning/) against Pikapro’s Simple player without search. In a separate [local Showdown experiment](benchmarks/stage-6/ou/guidance/), adding guidance from the earlier Random Battle models to OU search won 1,294 of 2,000 games against plain search (64.70%, paired 95% interval 62.70–66.60%). The two tests used different opponents and engines.

Against [Metamon Alakazam in Gen 9 OU](benchmarks/stage-6/ou/public/), the earlier search engine won **1,177 of 2,000 games** (58.85%, paired 95% interval 56.80–60.85%) with both sides using a soft 100 ms target. This CPU configuration used a strict legal-action mask and random leads for Alakazam. Neither player needed a fallback. Pokerus remains unverified.

Focused replies remain experimental for guided Gen 9 OU. The [new integrated comparison](docs/ou-apex.md#integrated-focused-replies) scored **54.30%** and **51.675%**. The second paired 95% interval included 50%, so the two-block requirement failed. In [two earlier local comparisons](benchmarks/research/retest-20261221/) with the same trap correction, rosters and soft 50 ms clock on each side, focused replies scored **56.55%** and **54.75%**. Both paired 95% intervals were above even. Some decisions exceeded the target. These tests measure a search change with fixed models.

**Gen 9 Random Battle** uses focused replies. The new player beat the previous version in [two independent sets of 2,000 games](benchmarks/stage-5/replies/#release-check-on-two-new-sets-of-teams), scoring **58.60%** and **59.30%**. Both players used identical models and a soft 100 ms target. Neither needed a fallback.

**69.85% against Foul Play.** The guided player won [1,397 of 2,000 Gen 9 Random Battles](benchmarks/stage-5/foul/summary.json) with no ties or fallback choices. The paired 95% interval was **67.95–71.85%**. Each player had a soft 100 ms target on the same CPU. Median time was 98.60 ms for guided search and 92.08 ms for Foul Play. See [the comparison](benchmarks/stage-5/#guided-search-against-foul-play) for overruns, rules and limitations. At a [one-second target](benchmarks/stage-5/timed/#foul-play), guided search won 1,290 of 2,000 games (64.50%). Counting all three opponent fallback games as losses gives 64.35%.

In [6,000 seat-swapped battles](benchmarks/stage-5/README.md), the learned player with search won **1,109 of 2,000 against search alone** (55.45%, paired 95% interval 53.40–57.45%) and **1,367 of 2,000 against the neural policy alone** (68.35%, 66.40–70.25%). The neural policy by itself won 38.85% against search. The hybrid was the strongest of those three at the tested 100 ms target. A [wider policy](benchmarks/stage-5/policy-upgrade/) later won 56.10% against the original in 4,000 games without search. With search, the two policies split 2,000 games evenly. The report includes the training logs, calibration errors, prediction accuracy and every paired outcome.

In [14,000 games against faster opponents](benchmarks/stage-5/fixed/), guided search won **99.05% against ps-autobattler**, **98.30% against Showdown Brain**, **97.75% against taksehi/pokemon-ai** and **97.10% against poke-env SimpleHeuristicsPlayer**. It also won all 2,000 games against a random player. This last result describes a deliberately weak opponent on those teams. Each search had a fixed simulation count.

The [disguise detector](benchmarks/stage-5/illusion/) improved win rate by 4.9 and 7.5 percentage points in two tests restricted to teams with an opposing Illusion user. The [repeat-attack model](benchmarks/stage-5/habits/) improved play against a predictable bot. Its benefit against more flexible play is uncertain.

In earlier local tests the search player won **1,237 of 2,000 games against Foul Play** (61.85%, paired 95% interval 59.75–63.90%), **1,521 of 2,000 against Laplace 1.1** (76.05%, 74.25–77.85%) and **1,689 of 2,000 against our one-turn player** (84.45%). Each player in the public-bot comparisons had a soft 100 ms target. All sometimes exceeded it. The [benchmark report](benchmarks/stage-4/README.md) includes matchup data, latency, adapter settings, fallbacks and examples of losses. These scores apply only to the opponents and configurations tested.

In [Gen 9 OU](benchmarks/stage-6/#search-after-ou-preview), search won **1,773 of 2,000** against Tactical after team preview. The [doubles tests](benchmarks/stage-6/#gen-9-doubles-against-public-players) include a separate comparison after correcting the opposing player's empty-slot behavior. Those results measure specific matchups on local teams.

### Current Gen 9 OU experiments

**[Which training games helped?](docs/ou-renewal-results.md)** The 20,468-game fit changed the score against the same guided opponent by +1.76 and -0.44 percentage points compared with the 8,188-game fit. The wider pool did not show a clear improvement over the earlier fit in both panels. Guided search remains the default.

[Training quality and search depth](docs/ou-teacher.md#does-extra-search-make-better-training-data) compares fewer deeply searched games with a wider range of matchups. On 767 unseen local games, extra depth alone gave no clear advantage. Combining screened games from distinct matchups improved outcome prediction. That measure alone cannot establish better play.

**[Does it win more often?](docs/ou-teacher-play.md)** At similar training search cost, 4,092 ordinary games produced a 56.49% score against guided search on extended teams. The model trained on 2,044 deeply searched games scored 50.98%. On mixed teams, both scored 51.76%. Each figure covers 512 matchups played in both seats. These development results leave the default unchanged.

**[Equal-clock check](docs/ou-teacher-direct.md)** · The 8,188-game model **cleared both direct blocks** with scores of 53.700% and 53.400% against the guided player at 50 ms. The [250 ms follow-up](docs/ou-combined-field.md) scored 54.69% on extended teams and 50.39% on mixed teams. The mixed result is inconclusive. An earlier Alakazam block stopped when the rival adapter could not map a switch. Guided search remains the default.

**[Independent opponents](docs/ou-teacher-rivals.md)** · In 4,736 additional local games the combined player scored 79.69% against Alakazam and 74.22% against Foul Play. Guided search scored 77.08% and 68.55%. Both intervals for the change include zero. None of the five rivals showed a clear gain in both blocks. Foul Play used its timing buffer in every game. No result is available for Pokerus.

**[Training and search controls](docs/ou-teacher-controls.md)** · Using high-rated players’ opening choices in synthetic training hurt on extended teams and gave an uncertain change on mixed teams. Splitting search equally among all legal choices hurt both pools. These tests hold the search budget fixed and check both seats with two simulator revisions.

The [OU reasoning experiment](benchmarks/research/reasoning/) tests mixed strategies, opponent forecasts, win conditions and replay alternatives. The control led in several local screens. The prototype remains off by default. No training volume, lineup changes or diagnostic games count as evidence of better decisions.

The [experiment register](benchmarks/research/) links to each branch and its local test. It covers transformer policies, simultaneous search, opponent modeling, hidden sets, Tera timing, unusual EV spreads, population training, learned dynamics and team building. The checkpoints in the first comparison account for **1,413,731 local training games**, including 590 cut short at the turn limit. The shared starting run counts once. A candidate needs two independently positive 1,000-pair comparisons and a regression review before release.

**Pokerus remains unverified.** The [author describes a private player](https://www.smogon.com/forums/threads/pokerus-selfplay-teambuilder-bot-reached-1-on-gen9-ou-ladder.3790884/). We can test published teams against available players, but we have no runnable copy for a direct local comparison.

## How it works

The [offline teacher study](docs/ou-renewal.md) binds each saved game to its simulator, policy, value weights and order checks. We varied the value model while holding matchups, seeds and search budgets fixed. The private rosters, recordings, optimizer saves and new weights stay local.

- **Local training data** can come from complete, fixed-budget OU games. TypeScript checks the legal menu at every step, a separate Rust observer checks battle outcomes and public events, and PyTorch trains the optional evaluator. The [reproduction guide](docs/ou-teacher.md#run-the-local-study) includes checksums, restart rules and result checks.
- **Training checkpoints** include AdamW moments, optimizer steps and input digests. The depth study used PyTorch on Apple’s Metal Performance Shaders backend. The playing tests used one CPU thread per player. The [comparison tests](test/teacher-play.test.ts) rebuild every score and paired interval from the published seat outcomes.

- **Paired evaluation** keeps both seats of a matchup together when estimating the score difference. [Control tests](test/teacher-controls.test.ts) and [rival tests](test/teacher-rivals.test.ts) rebuild the comparisons from the recorded seat outcomes, including the effect of late orders.
- **TypeScript and Node.js** run the pinned Showdown simulator, split private messages between players, enforce legal choices and verify replays. No account is required.
- **Rust and Rayon** sample plausible teams and explore simultaneous decisions through a pinned Pikapro build. The Monte Carlo search tests both sides' moves, switches and Tera options under different damage rolls, then combines results across hidden teams. The [search guide](docs/search.md) covers the algorithm, build, time controls and debugging.
- **Python, PyTorch and NumPy** train on local self-play. A policy network ranks choices and forecasts the opponent's next action category. A second model estimates the chance of winning from sampled positions. The [reply predictor](benchmarks/stage-5/replies/) also estimates exact moves, Tera and switches from the opponent’s perspective using sampled sets. The [learning guide](docs/learning.md) covers PPO, search guidance, model verification and training. Rust runs the [Gen 9 OU](docs/ou-learning.md) and [Random Battle](models/random/) models directly.
- **Swift and a Manifest V3 extension** connect a selected browser tab to the engine using native messaging. Showdown handles the match. A separate loopback HTTP and WebSocket service starts only for local practice.

### Limitations

A successful replay checks mechanics and legal orders. A player can still make a strategic mistake. A lower prediction error on self-play can also fail to produce more wins against a different opponent. The [independent comparisons](docs/ou-teacher-rivals.md) and [forecast checks](docs/ou-renewal-results.md) measure different questions.

A player can spend hundreds of turns switching with its opponent. The rival tests keep the resulting turn-limit draw and show the effect of charging it against the experimental player. Such a game is excluded from learning. The tests use specific local implementations and patched rival adapters. An untested version may behave differently.

Self-play labels inherit the players’ strategic mistakes. Quality checks detect corrupt or incomplete examples and some repetitive play. They cannot certify that every choice was good. Controlled local wins do not predict a ladder rank. Teams, initialization, the opponent and the decision budget can change which training approach looks strongest. The two team pools are reported separately.

Guided OU search uses observed turns to adjust opponent forecasts and spends more time on promising replies. Its hidden sets can miss rare combinations. Deeper simulations may assume too much information about the opposing set. The percentages are estimates and show [calibration error](docs/ou-guided-field.md).

The optional Rust decision solver estimates a score from sampled play. Its bounds apply to that table alone. A Python cohort checker accepts reviewed public decision labels offline. It cannot establish permissions or identify human players. TypeScript replay forks and team generation operate separately from the installed companion. [See the coverage and failure cases](benchmarks/research/reasoning/).

The extension works with an existing player seat. It cannot sign you in, queue for battles or play console games. Changes to Showdown’s client or rules may break the integration. Search covers Gen 9 OU and Random Battle. Most other formats use tactical scoring. [Experimental layouts](benchmarks/website/) have less testing, and custom rules may require manual play. OU and Random Battle each have their own action model. Both use a position evaluator trained on Random Battle. The OU training teams cover only a sample of possible lineups. The sampled teams can be wrong. Unknown abilities, item swaps, Illusion and pending effects can change an evaluation. The search has finite depth, uses approximate values for unfinished lines and can overestimate a predictable opponent. Prediction scores are imperfectly calibrated. Random teams, misses, critical hits and opposing decisions can all turn a game. The project has no verified global ranking or guarantee of a particular win rate.


## Run a pair of battles

On Windows, follow the [PowerShell setup and replay guide](docs/windows.md). The browser extension’s packaged native host and installer remain Mac-only.

Use Node.js 22.18 or newer, npm, and tar. The first install downloads a pinned Showdown source archive, verifies its checksum, and builds the simulator. Subsequent battles work offline.

```sh
npm ci
npm test
npm run battles -- --games 2 --seed 1 --out runs/first-pair
npm run replay -- runs/first-pair/match-0001.json
```

The test command also builds the TypeScript project. After editing source files, run `npm run build` or `npm test` before playing again.

Each matchup runs twice. The policies switch sides while both starting teams and the initial battle randomness stay fixed. Use an even game count and a new output directory, or leave out `--out` for a timestamped directory. The runner saves a JSON recording per match, replays each from disk, and writes `summary.json` only after the full batch passes.

- **Random** samples the actions offered to its player, including switches and Terastallization. Both policies remember when an opponent reveals a trapping effect.
- **Damage** ranks immediate attacks using visible stats, estimated defenses, accuracy, power, typing, and multihit estimates. It chooses randomly on forced switches or when no attack scores positively. It omits abilities, items, boosts, and many conditional effects.

Only the referee knows both teams and the simulator seed. Each player receives its own choice request and filtered battle events. Replays include the matchup seed, ordered choices, outcome, and spectator log. They omit wall-clock timestamps. Invalid actions, unresolved requests, and replay differences stop the run with a nonzero exit status.

## Use guided search for Gen 9 OU or Random Battle

With Rust and Cargo installed, build the native engine and run a small local comparison. The trained model files are included. Training is optional.

```sh
npm run engine:build
npm run engine:test
npm run benchmark -- --format gen9ou --a hybrid --b search --pairs 10 --workers 2 --budget 100 --seed 90254 --out runs/ou-guided
npm run benchmark -- --format gen9randombattle --a hybrid --b search --pairs 10 --workers 2 --budget 100 --seed 90274 --out runs/guided
```

In Gen 9 OU both players choose a lead from team preview. The other 11 [practice presets](docs/formats.md) use generation-specific tactical estimates or joint actions for doubles. The [local compatibility checks](benchmarks/website/) cover all 349 formats listed by the installed simulator. Across the 297 formats where players supply teams, the extension submitted 10,415 accepted orders in 594 offline games through the current and classic clients. These checks measure compatibility. Win rates apply only to the named matchups.

## Tactical play

Run `npm run benchmark -- --a tactical --b damage --pairs 10` after building. The one-turn policy estimates incoming attacks, scores knockouts and support moves, compares switches and saves Tera for matchups where it changes the outcome. It won **87.35% against Damage** and **87.05% against poke-env SimpleHeuristics**. See [the 6,000-game evaluation](benchmarks/stage-2/README.md) for results, methods, and limitations.

## Practice offline on a Mac

Select **Local practice** in the extension to start the bundled simulator and practice room. Play either side, watch the bots or grant control with **Control this tab**. Only practice needs this service. [Mac setup and verification](docs/mac.md) cover Chrome, Brave, Edge and the temporary Firefox add-on. Builds are ad hoc signed.

## Check the data

The offline checks verify the installed revision, format rules, and a generated team against Showdown's Dex. Run `npm run check:data` with Git installed to compare the pin against the upstream branch, scan for a newer generation, check all 13 formats and confirm the latest complete OU usage and lead tables. Add `--current` to require the relevant checks for a batch or to mark the [Mac build](docs/mac.md) with a successful check date. A daily GitHub Actions check flags [changes to the simulator inputs](docs/formats.md#keeping-rules-and-estimates-current). Updates require reviewing the new pin and archive checksum in `package.json`, reinstalling, and retesting. Keep the old revision available for earlier recordings.

## Stage 1 results

[1,000 battles and 1,000 verified replays](benchmarks/stage-1/summary.json) across 500 matchups on December 20, 2026. Damage won 987 games, Random won 13, and none ended in a tie. Damage won both games in 487 pairs and split the other 13. This measures performance against a random player in Random Battle. OU uses separate teams and separate comparisons.

The run covered 21,716 turns, 50,908 accepted decisions, and 1,192 critical hits. Eight previously hidden trapping effects prompted a corrected request. All eight were resolved. There were zero crashes, unresolved requests, or invalid choices.

To reproduce the run or replay [a recorded trapping case](benchmarks/stage-1/match-0509.json), use the same project revision and run these commands after setup.

```sh
npm run battles -- --games 1000 --seed 20261220 --out runs/stage-1
npm run replay -- benchmarks/stage-1/match-0509.json
```

A [parallel benchmark runner](bench/README.md) now measures decision time, memory, and paired 95% intervals. With 1,000 fresh matchups per opponent, Damage won [1,967 of 2,000 against Random](benchmarks/baselines/damage-random.json) and [894 of 2,000 against poke-env SimpleHeuristics](benchmarks/baselines/damage-simple.json). All 4,000 replays verified.

See [PLAN.md](PLAN.md) for the development stages, learning experiments and additional formats.
