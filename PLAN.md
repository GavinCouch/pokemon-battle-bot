# Pokémon Battle Bot

**Development plan · December 27, 2026 · Primary format · Gen 9 OU**

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

The product is a companion for **[play.pokemonshowdown.com](https://play.pokemonshowdown.com/)**. Select a battle in the website you already use. The extension asks an engine on your Mac for a recommendation and, only when requested, submits a legal choice through the selected room. You can leave Terminal closed. Website analysis needs no local web server.

## December 27 replay quality study

[Matched training exposure](docs/ou-exposure.md) separates the rating filter from repeated learning on the same games. Require a held-out gain in play before using any new opponent forecast in the companion.

[Forecasting high-rated decisions](docs/ou-expert.md) improved prediction on a later, player-disjoint and roster-disjoint test. Requiring 1900+ for the acting player or six opposing knockouts increased validation loss for the joint forecast. Preserve these comparisons. The updated reader filters same-turn Encore overrides. Validate later label changes against known local orders and reserve a fresh human evaluation before making another prediction claim. Keep replay forecasts separate from the action policy and outcome estimator. Score changes in local play under fixed teams, swapped seats and equal resources before considering them for release.

Test [recent public choices](docs/ou-history.md) on the switch decision alone. Compare both players’ last observed actions with the same model using only the current board. Require held-out prediction gains, player-view parity and independent playing evidence before considering any change to the default.

Keep the 1800+ floor for the current action forecast. [Matched training controls](docs/ou-expert.md#how-much-should-we-filter-by-rating) showed early overfitting on the 255 games with both players rated at least 1900. Test whether a larger independent high-rated pool changes this result.

[Move-pool smoothing](docs/ou-expert.md#what-does-a-species-usually-carry) reduced validation loss with and without retraining. Keep the repeated decisions and the current player. Compare the frozen prior with the refitted predictor on the same unfamiliar lineups. Check move legality, generalization and actual play before changing a default. Review rare and unusual responses separately.

[Move pairs](docs/ou-expert.md#what-does-a-revealed-move-tell-us) improved a frozen forecast on an independent adjacent rating group. Keep the 54-game evaluation closed. Measure the search effect under equal clocks and on stronger opponents before considering any change to the player.

[Teammate context](docs/ou-expert.md#can-teammates-predict-a-hidden-move) improved the probability estimates on exposed development games. Keep this forecast experimental. Test whether a change to the forecast reaches the simulated replies and improves the final choice. Check the effect of sampling noise separately before spending new human test data.

The [opening intervention](docs/ou-openings.md) found no reliable advantage from copying recorded orders. Preserve all original and recovered outcomes. Assess whether a reply changes the ranking of our legal alternatives across independent chance draws. A signed interaction averaged across both seats cancels by construction. Test decisions in new positions before using any rule learned from this work.

Keep the [switch transfer sample](docs/ou-switch-transfer.md) closed. Only 21 games passed its overlap checks. Seek more independent, authorized examples for future transfer tests. Retain the 1,800+ training floor until a matched comparison supports a different choice.

Prioritize quality at the decision level. Retain only unambiguous labels available from a legal player view. Preserve disagreement between plausible hidden sets, and evaluate alternatives using the same opposing order before sampling new responses. Count games and training decisions separately. Keep team evolution independent from play experiments. Require a fresh test set for the next model selection cycle.

## December 27 guided search

[Gen 9 OU guided search](docs/ou-guided-field.md) passed both 1,000-pair direct comparisons on the upstream test revision and the isolated companion checks. The native OU hybrid now defaults to `--ou-guided --ou-beliefs`. The earlier command remains available as `ouBaselineCommand()`. Keep other research modes explicit. Preserve the original production pin and separate model provenance from subsequent simulator tests.

Continue testing at longer clocks, especially the 750 ms preset. Investigate public adapter clock overruns and invalid proposals before making broader claims. Validate high-rated imitation independently before computing the proposed weighted field. Separate the effects of focused replies, the opponent model and added set coverage. Check how much future knowledge the per-world search assumes. Keep league training stopped.

## December 25 integration

[Local implementation and results](docs/ou-apex.md) preserve the failed trials. Keep all research flags opt-in. Resolve hidden trap masks and shallow continuation bias first. Retest focused replies and the learned actor independently against frozen opponents on isolated hardware. Build a verified high-rated imitation opponent before running the full weighted field. Resolve the upstream simulator change separately. Continue bounded analysis of PP, recovery, residuals, Tera and multi-Pokémon endgames. Evaluate team preview, information value and deception through controlled forks. Leave the transferred league stopped.

## December 24 research decisions

1. Retain the previous model selection. [Review the paired retest](docs/ou-review.md) before trying v3 again. Isolate policy, value, speed inference and scheduling under equal resources. Check slow and fast clocks separately.
2. Regenerate experimental teachers with complete games, legal orders and decision-time observations. Keep validation separate by time, player, team and matchup. Track calibration and regressions against a frozen parent.
3. Test both players’ remaining win conditions, hidden sets, endgame survival rolls and Tera opportunity costs. Evaluate team changes separately with a fixed player and fresh opponents.
4. Use independent, authorized opponents. A direct Pokerus claim requires an authorized runnable build and new paired evidence. No online testing.

## How the bot connects

| Use | Connection | What runs |
| --- | --- | --- |
| **Selected website battle** | The extension reads the current room through temporary [active tab access](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab). Native messaging carries a filtered player view to the Mac. | The existing site owns the battle and connection. Only the decision engine starts on the Mac. |
| Local simulations | A match runner uses Showdown’s [battle simulator](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIMULATOR.md) and separate player views. | Training, regression tests, replay verification, benchmark matches and search simulations all stay local. |
| Optional practice | **Local practice** starts an isolated loopback session on demand. | Play a local opponent, watch two agents or exercise the controls offline. This is a test and practice tool. |

### Mac companion and extension

1. **Set up once.** Install the Mac companion, register the native helper for your chosen browser and enable its extension. The [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) host accepts the shipped extension IDs. A persistent connection keeps the engine available after the popup closes.
2. **Select a battle.** Click **Connect to battle** on a player tab. Check the exact HTTPS origin, Showdown server, active room, player side, connection and format. Decline spectators and detached or completed rooms. Start the right engine for that format. Never sign in, send chat or join a queue for the user.
3. **Read the position.** Take the current player's choice request and visible battle log, including the history before connection. Retain the battle identifier, player side and request number. Exclude chat, login data, room passwords, unrelated rooms and hidden teams. Rebuild available choices from the request on the Mac.
4. **Choose a mode.** **Suggest** shows the recommended order and explanation. **Play one turn** submits one decision and pauses. A forced replacement can be another decision on the same turn. **Autoplay** is opt-in for this battle only. Offer Eco, Balanced and Maximum search budgets.
5. **Recheck before submitting.** Compare the selected tab, active room, seat, current request, battle history and partial manual choices again. Submit through the client's own battle controls and wait for a fresh request. Discard stale responses. Stop on a changed room, lost connection, reload, tab closure or battle end. Pause on manual input or a tab switch. Keep **Pause** and **Stop** available.
6. **Keep practice independent.** Open the optional local server only from its own control. A practice room uses a separate session and controller. A website decision must work with the practice server stopped. Closing a browser connection releases only its seats.

### Verification

Run browser checks on local fixtures and a pinned, locally built [official client](https://github.com/smogon/pokemon-showdown-client). Deny outbound connections. Cover old and new clients, both player sides, delayed actions, altered requests, hidden traps, team preview, switches, special mechanics and doubles targets. Confirm that a spectator, inactive tab or mismatched room never receives an order. Verify the Mac helper starts from a cold launch, the website path opens no HTTP listener and **Stop** interrupts a search. Record browser-specific test coverage in [the Mac guide](docs/mac.md). No test uses a real account or an online match.

### What happens on a turn

1. **Read the latest [choice request](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIM-PROTOCOL.md#choice-requests).** Track our full team, revealed opponent information, HP ranges, status, boosts, weather, terrain, hazards, remaining turns of effects, and available special mechanics. Handle waiting, forced switches, moves, and Terastallization separately.
2. **Estimate what is hidden.** Build a weighted collection of plausible opposing teams. Keep moves, items, abilities, stats, and Tera types together in combinations the format can produce. Update the weights after each reveal. Check move priority, speed ties, and damage ranges before ruling a possibility out.
3. **Compare the legal choices.** Simulate each promising move or switch against multiple plausible opponent actions. Both sides commit independently on simultaneous turns. Sample accuracy, damage rolls, critical hits, and secondary effects. Use fresh randomness in simulations.
4. **Look ahead.** Start with one turn, then use Monte Carlo tree search to spend more time on close decisions. Compare actions across the same possible teams. Keep decisions identical for indistinguishable positions until a new observation justifies a change. Search small endgames to completion when practical.
5. **Choose and explain.** Return the action with the best estimated chance to win, allowing a mix of actions in predictable guessing games. Keep a quick legal fallback ready if time runs short. Discard stale requests and reconsider when Showdown reveals a hidden restriction. Save the leading alternatives, their estimates, and the key uncertainty for review.

**An endgame test.** Both sides have one Pokémon left and we move first. A big attack wins immediately 80% of the time and loses on a miss. A weaker attack always hits and wins in two turns if we survive one reply. At 95% survival, use the weaker move twice. At 30%, take the immediate shot. The same damage numbers call for different plays because the chances of winning changed.

## Keeping the battle data current

On December 24, 2026, Showdown’s [base data](https://github.com/smogon/pokemon-showdown/blob/master/sim/dex.ts) uses Gen 9. Its [format list](https://github.com/smogon/pokemon-showdown/blob/master/config/formats.ts) also includes separate Gen 9 Champions rules. Record the exact format, rules module, and simulator revision for every battle. A generation number alone cannot identify the rules.

| Source | What to update | When |
| --- | --- | --- |
| Showdown [Dex](https://github.com/smogon/pokemon-showdown/blob/master/sim/DEX.md), [rules](https://github.com/smogon/pokemon-showdown/blob/master/data/rulesets.ts), and [team validator](https://github.com/smogon/pokemon-showdown/blob/master/sim/TEAMS.md) | Mechanics, move effects, species, abilities, items, legal teams, and bans. Validate constructed teams before sending them to the simulator. | Check upstream daily and before a benchmark labeled current. |
| Showdown [Random Battle generator and sets](https://github.com/smogon/pokemon-showdown/tree/master/data/random-battles/gen9) | Generate independent sample teams to estimate likely sets and teammates. Rebuild these estimates when the generator, set pools, or relevant rules change. | Use the exact revision that runs the match. |
| [Smogon usage statistics](https://www.smogon.com/stats/) | For constructed formats such as OverUsed (OU), estimate likely choices by format, month, and rating group. Treat popularity as evidence. Enforce legality through Showdown. | Refresh when a complete month appears. [November 2026](https://www.smogon.com/stats/2026-11/chaos/) was the latest posted at review. |

**Update procedure.** Compare the installed Showdown revision with upstream and scan for new generations, formats, and mechanics. When the commits differ, [verify the exact simulator inputs](docs/formats.md#keeping-rules-and-estimates-current) and report both revisions. Changes outside those inputs can leave the tested rules intact. Test each candidate revision separately. Check representative mechanics, team legality, choice handling, and a fixed match suite. Rebuild affected predictions and retest learned models on the new rules. Switch versions between runs and keep the previous version for reproducing results. Record the rules revision, statistics date, model version, and last successful check.

**If data falls behind.** Show a stale status when a check fails or a newer revision is pending. Allow explicitly dated runs on the last verified version. Mark new formats or mechanics unsupported until their choices and effects pass tests. A new generation may require new decision logic and training, even when its species data is already available.

## Build order and success tests

| Stage | Work | Evidence to move forward |
| --- | --- | --- |
| 1. Reliable local play | Build the match runner, data checks, player views, replay logs, and simple opponents that pick random actions or maximize immediate damage. | Finish 1,000 seeded battles with no crashes, unresolved requests, or avoidable illegal choices. Reproduce a saved match from its recorded inputs. |
| 2. Tactical play | Score one turn ahead. Include safe switches, priority, knockouts, setup, recovery, hazards, and the cost of spending Tera. Identify which teammate can still win the endgame. | Beat the damage baseline on unseen matchups. Pass targeted tests for immunities, forced switches, hidden trapping, and preserving a critical teammate. |
| 3. Mac companion and browser control | Connect one official Showdown battle to an automatically launched Mac engine. Keep the practice server optional. | Pass the startup, shutdown, tab isolation, and manual takeover tests. Exercise the real client interfaces offline. Complete local matches in each supported browser. |
| 4. Opponent inference and search | Add weighted team samples and simultaneous decisions. First test inference alone, then deeper search. | Beat the one-turn player. Compare with [Foul Play](https://github.com/pmariglia/foul-play) in local matches under a fixed time budget. Record losses by cause. |
| 5. Learning from play | Train a compact model in Python with PyTorch. Predict promising actions, win probability, and the opponent’s next choice from each player’s own observations. Train against current and older versions plus different play styles. | Test the model alone, search alone, and both together. Keep each addition only if it improves full-game results at equal time. Target a statistically supported advantage over Foul Play. |
| 6. Broader coverage | Prioritize Gen 9 OU training. Preserve Gen 9 Random Battle, Champions, older generations and doubles. | Require rules tests and a fresh benchmark for each strength claim. Verify that identical player observations produce equivalent choices across all three modes under controlled randomness. |

### Where to spend training time

**Gen 9 OU is the main training target.** The browser companion now selects a [dedicated OU policy](models/ou/) and a transferred position evaluator on OU turns. The [training report](benchmarks/stage-6/ou/learning/) separates fast development games from [local Showdown benchmarks](benchmarks/stage-6/ou/guidance/). Compare subsequent policies and OU-trained values with the same preview logic, simulation counts and time settings before switching defaults.

Use separate Showdown-validated training and development lineups, train post-preview moves and switches with self-play, and evaluate team selection and leads separately. Keep the Random Battle checkpoints and comparisons as benchmarks for transfer. Start on CPU with Showdown as the match referee. Create **separate hypothetical battles** from the player view and sampled opposing sets. Only the runner may access the actual opponent team, match seed, or unrevealed choices. Test that changing a hidden item while keeping the visible history and bot randomness fixed leaves the bot’s decision unchanged.

Once search works, collect local games and train the first model to imitate good search decisions and predict outcomes. Then compare that starting point with reinforcement learning through self-play, rewarding final wins. Try using the model first to rank choices on the current turn, then to evaluate positions deeper in the search. If using historical replays, reconstruct only what was knowable at each turn and exclude ambiguous examples. [Metamon](https://metamon.tech/) explains the limitations of spectator logs.

Train in Python and deploy verified weights to a persistent local Rust worker. Match training rules and inputs to the current format. If it is missing or out of date, use the tested search player on its own.

Measure games per second before scaling training. If simulation becomes the bottleneck, test a faster engine against Showdown on identical positions and action pairs, including chance outcomes. Disable acceleration for mechanics that disagree. Keep final benchmarks on Showdown.

This sequence draws on [Foul Play’s Gen 9 OU results](https://arxiv.org/html/2603.15563v2) and [Jaxcalibur’s Random Battle design](https://jaxcalibur.github.io/). Jaxcalibur’s author reports almost 100 million training games on an H100 GPU. That illustrates the cost of one high-end approach. The first milestones require no rented hardware.

### Gen 9 OU experiments

Use the [experiment register](benchmarks/research/) to follow each candidate from its own branch through local verification. Keep the selected-tab extension and Mac host independent of research dependencies. A promoted model or search setting must also pass the local browser and native messaging checks before becoming a default.

- Train an OU transformer to predict our action, the winner, the opponent's action and hidden attributes. Continue population self-play against older checkpoints and varied styles. Count new games and cuts per run, excluding inherited games, evaluations and replayed positions. Track the goal of 5,000,000,000 completed league games by cumulative verified attempts less cuts. Count the parent once and exclude diagnostics, holdouts, duplicates and unsaved work. Publish aggregate evidence only. Evaluate strength separately.
- Compare neural PUCT, regret matching, information-set search, opponent modeling, counterfactual regret, small endgames and a learned transition model individually. Measure Tera timing and inference about unusual EV spreads separately. Check that observed history alone determines what the player knows.
- Test evolved teams with the player fixed. Keep those results separate from gains in decision quality. Compare the best player with available public opponents. Keep Pokerus unverified unless a runnable copy becomes available for authorized local testing.

### Next Gen 9 OU studies

The [first opt-in reasoning study](benchmarks/research/reasoning/) keeps its mixed and negative results. Work toward a player competitive at the highest level. There is no rank estimate.

1. Reconstruct both sides’ win conditions after each reveal. Work backward from remaining outs. Track checks, setup, sacrifices, alternative routes and how spending Tera affects later turns.
2. Update legal joint set beliefs using moves, composition, damage, passive recovery, speed, EVs, hazards, items, abilities and Tera. Validate calibration on unseen teams and distinguish mechanical randomness from strategic surprise.
3. Evolve teams and replay alternative decisions. Freeze the player for team comparisons. Use outcome-blind selection for evaluation and retain hindsight loss analysis as a diagnostic.
4. Isolate simultaneous search, belief sampling, mixed strategies, neural leaves and risk-sensitive play. Test adaptive opponents, model error and bounded endgames. Allocate more of the same clock to costly or uncertain decisions.
5. Keep ordinary, surprising and high-variance play represented. Test a generalist with optional specialists. Assess the proposed 30% self, 20% historical, 15% authorized public, 15% verified human imitation, 10% adversarial and 10% specialist mix only after the component policies are available and validated.
6. Track probability reliability, generalization, plateau, regressions and opponent adaptation over time. Keep up-to-date metagame evaluations separate from pinned reproduction. Compare CPU simulation, batched GPU evaluation and learning, and frozen inference on confirmed hardware under matched load. Verify optimizer, index and history continuity before any migration.

## How to tell if the bot improved

- **Balance the matchups.** Start with 1,000 fresh team pairs per major head-to-head comparison. Generate each matchup twice with the same starting conditions, swapping which bot controls each side. Reset memory between games. Reserve separate seeds, teams, and opponents for testing.
- **Keep the comparison fair.** Give both players the same hardware allowance and time per decision. Include a one-second target for public opponents. Screen OU search changes at 50 ms and check promising versions at longer targets. Track median and 95th-percentile decision time, fallback use, and timeouts.
- **Report uncertainty.** Show wins, draws, and losses by opponent and format. Calculate a 95% confidence interval for the difference in win rates by resampling whole matchup pairs. Treat an interval that includes zero as inconclusive. Confirm gains on a fresh test set and check for regressions against other play styles.
- **Audit losses.** Replay close decisions and distinguish bad assumptions, missed tactics, poor long-term plans, and unavoidable random outcomes. Check whether positions given a 70% win chance actually win about 70% of the time. Better prediction scores alone can hide weaker play, as a [recent search study](https://arxiv.org/abs/2612.08749) found for one family of bots.

**Release one improvement at a time.** Require a positive paired 95% lower bound on the improvement over the current player, then repeat that test with unchanged files and a fresh set of at least 1,000 pairs. Review regressions, fallbacks and replay verification. Leave losing or inconclusive changes on their branches. When an improvement lands, compare the other candidates against that integrated version before promoting them.

## Gen 9 OU and other formats

In **OU**, use a fixed pool of validated teams and learn lead selection from team preview. Then run a separate team-building tournament across offensive, balanced, and defensive opponents. Track gains from better teams separately from better decisions.

For **website coverage**, recognize battle IDs from the installed rules and build choices from each current request. Make every player seat usable across singles, doubles, triples, multi and free-for-all games. Avoid a fixed four-move assumption for custom battles. Run [local layout checks](benchmarks/website/) with generated teams and validator-approved teams, and verify the official client’s choice handling offline. Mark experimental formats separately from formats with strength benchmarks.

For **doubles**, evaluate pairs of actions and their targets together, including Protect, redirection, spread moves, and speed control. For **other Pokémon games**, reuse the player-view and decision interface. Each game needs a way to read visible battle events, issue allowed actions, and verify its mechanics. Report strength separately for every supported game.
