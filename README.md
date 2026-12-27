# Pokémon Battle Bot

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

**Battle Studio** brings a local battle AI to your selected [Pokémon Showdown](https://play.pokemonshowdown.com/) tab. [Install or update the Mac companion](docs/mac.md), open the extension in your battle and choose **Connect to battle**. The browser starts the AI on your Mac. There is no separate Showdown server to run. Training is focused on **Gen 9 OU**. The engine also supports Random Battles and [other battle formats](docs/formats.md), including doubles, triples and four-player matches.

<img src="docs/showdown-panel.png" alt="The Battle Studio extension in a Gen 9 OU match shows a recommended move, alternatives, simulated replies and manual controls" width="338">

Use **Suggest** for advice or **Suggest each turn** to keep it current without submitting anything. **Play one turn** submits the current decision and pauses. **Autoplay** is off until you enable it and stays with that seat in that tab. Press **Escape** or **Pause** to take over. **Stop** releases the connection. [See how the extension handles your battle](docs/website.md).

Before a battle, [review a Gen 9 OU team](docs/mac.md#review-a-gen-9-ou-team) from the extension. Paste a Showdown export to check legality, coverage, entry damage and Speed. Change the Tera user to see how the matchup changes.

To track completed games, open **[Battle history](docs/website.md#battle-history)** before connecting. Recording is off by default. You can filter summaries by format and whether the AI sent orders.

All automated tests and benchmarks run in local simulations. Training also uses locally stored public replays for the experimental opponent model. **Local practice** is optional.

## Measured results

**[Gen 9 OU guided search](docs/ou-guided-field.md)** is now the default for the native OU hybrid and the packaged companion. It beat the previous policy in two fresh 1,000-pair comparisons on Showdown revision `3d8b6ce7`. The scores were **55.00% [53.05–56.85%]** on extended teams and **53.95% [52.10–55.90%]** on mixed teams. Both paired intervals remained positive after excluding pairs with late decisions. The [original pinned study](docs/ou-guided.md) and the old policy remain reproducible.

The 6,704 local test games included longer clocks, independent public opponents and seven simulated play styles. The smaller rival comparisons had wide intervals. Several public adapters exceeded their clocks or used fallback orders. These tests do not establish a general advantage over other bots. The installer keeps the original simulator and trained weights. [Review the limits and exact settings](docs/ou-guided-field.md#independent-rivals-and-longer-clocks).

### What high-rated replays taught us

**A strong player's recorded choice is a hypothesis worth testing.** In [1,137 high-rated games with comparable opening decisions](docs/ou-openings.md), replacing the guided choice with the recorded choice changed the simulated score by **+0.04 percentage points**. The paired 95% interval was −1.61 to +1.72. These are conditional simulations with plausible sets. The released player and weights are unchanged.

We trained a separate [opponent forecaster](docs/ou-expert.md) on 1,415 local Gen 9 OU replays with both reported pregame ratings at least 1,800. We screen for identifiable decisions, separate players and rosters across splits, and remove ambiguous labels such as moves [forced by a faster Encore](docs/ou-expert.md#correction-to-the-replay-labels).

| Question | What the evidence supports |
| --- | --- |
| Should both players be rated 1,900 or higher? | The broader 1,800+ cohort predicted unfamiliar decisions better in [21 controlled fits](docs/ou-expert.md#how-much-should-we-filter-by-rating). |
| Does repeating a smaller corpus change the answer? | [Match the exposure per decision](docs/ou-exposure.md) across 21 new fits. The full 1,415-game sample predicted later decisions better than the 255 games with two 1900+ players. |
| What moves might a Pokémon carry? | [Species move pools](docs/ou-expert.md#what-does-a-species-usually-carry) reduced validation loss from 2.0004 to 1.9607. [Move pairs](docs/ou-expert.md#what-does-a-revealed-move-tell-us) improved top-choice accuracy for unfamiliar moves after a reveal from 31.37% to 32.63% on a separate 54-game sample. |
| Will the opponent switch or use Tera? | [Calibrating probabilities](docs/ou-forecast.md) helped on 144 later games. [Recent choices](docs/ou-history.md) helped switch prediction in development. A separate [21-game transfer check](docs/ou-switch-transfer.md) was inconclusive. |
| Did better predictions improve play? | [Teammate context](docs/ou-expert.md#can-teammates-predict-a-hidden-move) improved some forecasts. Its local battle comparisons did not establish a win-rate gain. |

### Earlier research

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

The [OU reasoning experiment](benchmarks/research/reasoning/) tests mixed strategies, opponent forecasts, win conditions and replay alternatives. The control led in several local screens. The prototype remains off by default. No training volume, lineup changes or diagnostic games count as evidence of better decisions.

The [experiment register](benchmarks/research/) links to each branch and its local test. It covers transformer policies, simultaneous search, opponent modeling, hidden sets, Tera timing, unusual EV spreads, population training, learned dynamics and team building. The checkpoints in the first comparison account for **1,413,731 local training games**, including 590 cut short at the turn limit. The shared starting run counts once. A candidate needs two independently positive 1,000-pair comparisons and a regression review before release.

**Pokerus remains unverified.** The [author describes a private player](https://www.smogon.com/forums/threads/pokerus-selfplay-teambuilder-bot-reached-1-on-gen9-ou-ladder.3790884/). We can test published teams against available players, but we have no runnable copy for a direct local comparison.

## How it works

- **TypeScript and Node.js** run the pinned Showdown simulator, split private messages between players, enforce legal choices and verify replays. No account is required.
- **Rust and Rayon** sample plausible teams and explore simultaneous decisions through a pinned Pikapro build. The Monte Carlo search tests both sides' moves, switches and Tera options under different damage rolls, then combines results across hidden teams. The [search guide](docs/search.md) covers the algorithm, build, time controls and debugging.
- **Python, PyTorch and NumPy** train on local self-play. A policy network ranks choices and forecasts the opponent's next action category. A second model estimates the chance of winning from sampled positions. The [reply predictor](benchmarks/stage-5/replies/) also estimates exact moves, Tera and switches from the opponent’s perspective using sampled sets. The [learning guide](docs/learning.md) covers PPO, search guidance, model verification and training. Rust runs the [Gen 9 OU](docs/ou-learning.md) and [Random Battle](models/random/) models directly.
- **Offline replay analysis** uses a Rust encoder for public observations, TypeScript for decisions and controlled branches, and NumPy for uncertainty estimates that group all alternatives from a source game together.

- **Swift and a Manifest V3 extension** connect a selected browser tab to the engine using native messaging. Showdown handles the match. A separate loopback HTTP and WebSocket service starts only for local practice.

### Limitations

Public uploads are a selected sample. Hidden moves, spreads, private knowledge and tactical goals can explain an unusual order. The opening experiment tests only supported actions under sampled sets. Rating, model size, prediction accuracy and training volume alone cannot establish a better player.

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
