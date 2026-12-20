# Pokémon Battle Bot

**Development plan · December 20, 2026 · [Stage 1 verified](benchmarks/stage-1/summary.json)**

> [!WARNING]
> **Do not use this bot in online matches.** Doing so could get your account banned. Keep battles, training, and testing local.

Start with **Gen 9 Random Battle singles** on Pokémon Showdown. Showdown supplies both teams, so we can measure how well the bot plays unfamiliar matchups before tackling team building. The first serious target is to beat a strong search bot on fresh matchups under the same time limit.

## How the bot will play

Use TypeScript and Node.js to run Showdown and translate battle events into the information a player sees. The decision engine receives that view, the available actions, and a deadline. It returns one choice and a short explanation. Choose one of three modes for each match.

| Mode | How it connects | What you can do |
| --- | --- | --- |
| Local simulations | A match runner starts Showdown’s [battle simulator](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIMULATOR.md) directly and passes each bot its own [player stream](https://github.com/smogon/pokemon-showdown/blob/master/sim/battle-stream.ts#L378-L446). | Run batches, reproduce losses, and compare versions without opening a browser or signing in. |
| Control a selected browser tab | A browser extension reads the local battle and clicks the visible game controls in the tab you select. | Have the bot play your side, request a suggestion, or take over mid-battle. |
| Play against the bot | The Mac companion starts a [local Showdown server](https://github.com/smogon/pokemon-showdown/blob/master/server/README.md). Your [browser client](https://github.com/smogon/pokemon-showdown-client#other-servers) and the bot connect separately. The bot uses [WebSocket messages](https://github.com/smogon/pokemon-showdown/blob/master/PROTOCOL.md). | Control your own side while the bot plays the opponent, or spectate a local match. |

Build simulations first. For interactive play, bind the server to the local machine and allow the bot to connect only to that machine. Omit public matchmaking and account credentials. For a fully offline viewer, plan for local assets or a text display because the [client repository](https://github.com/smogon/pokemon-showdown-client#warning) omits sprites and audio.

### Mac companion app and automatic startup

After a one-time installation, click **Start Bot** in the browser extension. The Mac companion app will start the AI engine and local Showdown server automatically. You can leave Terminal closed. Batch simulations will still run directly without a browser or server.

**One-time setup.** Install the companion app and enable the extension in each browser you want to use. The Mac installer will register a small helper for [Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging), limiting access to the approved extension IDs. Bundle the runtime, a tested Showdown server and local client, and the AI engine with the app.

#### What happens when you click Start Bot

1. **Launch the companion.** The extension’s background service opens a persistent native messaging connection. The browser starts the registered helper, which opens the companion app or connects to the running copy. Closing the extension popup leaves the session active.
2. **Start both services.** The companion starts the AI engine with the latest verified battle data and starts Showdown on a port accessible only from this Mac. Reuse healthy services managed by the app. If another program occupies the port, choose a free one.
3. **Check readiness.** Show separate status indicators for the engine and server. Verify that the engine can answer a test request and the server accepts a local battle connection. Check that both use the same rules revision. If startup fails, identify the failed step and offer **Retry** or setup instructions.
4. **Open the local client.** Once both services are ready, open or focus the companion’s local Showdown page in the initiating browser profile. Choose a battle and click **Control this tab** to grant access. Starting the services alone never enables Autoplay.

**During play.** The extension reads the battle and applies the chosen action. The companion handles simulations, predictions, and model inference. Offer **Eco**, **Balanced**, and **Maximum strength** settings to adjust CPU use and thinking time within the turn deadline.

**Pause and shutdown.** Pause cancels pending actions and keeps the match available. Stop releases tab control immediately. When the last local session ends, shut down only the services the companion started. On a lost connection, cancel pending clicks and require a fresh selection before resuming.

**Startup tests.** With the app closed and both services stopped, verify that one click opens a working local client. Repeat with the app already running, a busy port, a missing helper, and a failed engine check. Confirm that repeated clicks never start duplicate services and that stopping one session leaves other active matches running.

### Control a selected browser tab

1. **Choose the browser and battle.** Open a local battle in the browser profile you want to use and click **Control this tab** in its extension. Show the browser, local server, battle room, and player side before starting. Verify that both the page and its battle connection belong to the local session. Decline public servers and spectator views.
2. **Choose how much to automate.** **Suggest** displays the recommended action and reason. **Play one turn** handles the current decision and pauses. **Autoplay** continues through the match. Keep **Pause** and **Stop** visible. Manual input pauses the bot and cancels any pending click.
3. **Read and act.** Read the battle log, team details, and available controls in the chosen room. Send player-visible information to the local engine through [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging). For each decision, check that the room, player, request, and available actions still match. Click the relevant move, switch, target, or Tera control and confirm that the game accepted the choice. Only one controller may submit actions for that side.
4. **Stay in scope.** Use temporary [active tab access](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) and remember the selected tab and battle. Switching tabs never transfers control. Pause on unclear controls or a lost connection. Stop on reload, navigation, room change, tab closure, or battle end. Require a fresh selection to start again. Ignore chat, account controls, and other tabs.

**Proposed desktop browser order.** Start with Chrome and [Microsoft Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/port-chrome-extension). Test [Brave](https://support.brave.app/hc/en-us/articles/360017909112-How-can-I-add-extensions-to-Brave) and [Firefox](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) next. Plan a separate [Safari extension package for macOS](https://developer.apple.com/documentation/safariservices/safari-web-extensions). These are targets pending browser-specific tests.

**Acceptance test per browser.** Open two battles in one tab, a second tab, and another browser. Select one battle and verify only that side receives clicks. Test a forced switch, a Tera move, changed controls, a delayed decision, manual takeover, and Stop during calculation. Verify that a stale response never causes a duplicate click and that a local page connected to a remote server cannot start automation.

### What happens on a turn

1. **Read the latest [choice request](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIM-PROTOCOL.md#choice-requests).** Track our full team, revealed opponent information, HP ranges, status, boosts, weather, terrain, hazards, remaining turns of effects, and available special mechanics. Handle waiting, forced switches, moves, and Terastallization separately.
2. **Estimate what is hidden.** Build a weighted collection of plausible opposing teams. Keep moves, items, abilities, stats, and Tera types together in combinations the format can produce. Update the weights after each reveal. Check move priority, speed ties, and damage ranges before ruling a possibility out.
3. **Compare the legal choices.** Simulate each promising move or switch against multiple plausible opponent actions. Both sides commit independently on simultaneous turns. Sample accuracy, damage rolls, critical hits, and secondary effects. Use fresh randomness in simulations.
4. **Look ahead.** Start with one turn, then use Monte Carlo tree search to spend more time on close decisions. Compare actions across the same possible teams. Keep decisions identical for indistinguishable positions until a new observation justifies a change. Search small endgames to completion when practical.
5. **Choose and explain.** Return the action with the best estimated chance to win, allowing a mix of actions in predictable guessing games. Keep a quick legal fallback ready if time runs short. Discard stale requests and reconsider when Showdown reveals a hidden restriction. Save the leading alternatives, their estimates, and the key uncertainty for review.

**An endgame test.** Both sides have one Pokémon left and we move first. A big attack wins immediately 80% of the time and loses on a miss. A weaker attack always hits and wins in two turns if we survive one reply. At 95% survival, use the weaker move twice. At 30%, take the immediate shot. The same damage numbers call for different plays because the chances of winning changed.

## Keeping the battle data current

On December 20, 2026, Showdown’s [base data](https://github.com/smogon/pokemon-showdown/blob/master/sim/dex.ts) uses Gen 9. Its [format list](https://github.com/smogon/pokemon-showdown/blob/master/config/formats.ts) also includes separate Gen 9 Champions rules. Record the exact format, rules module, and simulator revision for every battle. A generation number alone cannot identify the rules.

| Source | What to update | When |
| --- | --- | --- |
| Showdown [Dex](https://github.com/smogon/pokemon-showdown/blob/master/sim/DEX.md), [rules](https://github.com/smogon/pokemon-showdown/blob/master/data/rulesets.ts), and [team validator](https://github.com/smogon/pokemon-showdown/blob/master/sim/TEAMS.md) | Mechanics, move effects, species, abilities, items, legal teams, and bans. Validate constructed teams before sending them to the simulator. | Check upstream daily and before a benchmark labeled current. |
| Showdown [Random Battle generator and sets](https://github.com/smogon/pokemon-showdown/tree/master/data/random-battles/gen9) | Generate independent sample teams to estimate likely sets and teammates. Rebuild these estimates when the generator, set pools, or relevant rules change. | Use the exact revision that runs the match. |
| [Smogon usage statistics](https://www.smogon.com/stats/) | For constructed formats such as OverUsed (OU), estimate likely choices by format, month, and rating group. Treat popularity as evidence. Enforce legality through Showdown. | Refresh when a complete month appears. [November 2026](https://www.smogon.com/stats/2026-11/chaos/) was the latest posted at review. |

**Update procedure.** Compare the installed Showdown revision with upstream and scan for new generations, formats, and mechanics. Test each candidate revision separately. Check representative mechanics, team legality, choice handling, and a fixed match suite. Rebuild affected predictions and retest learned models on the new rules. Switch versions between runs and keep the previous version for reproducing results. Record the rules revision, statistics date, model version, and last successful check.

**If data falls behind.** Show a stale status when a check fails or a newer revision is pending. Allow explicitly dated runs on the last verified version. Mark new formats or mechanics unsupported until their choices and effects pass tests. A new generation may require new decision logic and training, even when its species data is already available.

## Build order and success tests

| Stage | Work | Evidence to move forward |
| --- | --- | --- |
| 1. Reliable local play | Build the match runner, data checks, player views, replay logs, and simple opponents that pick random actions or maximize immediate damage. | Finish 1,000 seeded battles with no crashes, unresolved requests, or avoidable illegal choices. Reproduce a saved match from its recorded inputs. |
| 2. Tactical play | Score one turn ahead. Include safe switches, priority, knockouts, setup, recovery, hazards, and the cost of spending Tera. Identify which teammate can still win the endgame. | Beat the damage baseline on unseen matchups. Pass targeted tests for immunities, forced switches, hidden trapping, and preserving a critical teammate. |
| 3. Mac companion and browser control | Package the companion, register the native helper, and connect the extension to the tactical player. Start the AI engine and local Showdown server from **Start Bot**. | Pass the startup, shutdown, tab isolation, and manual takeover tests. Complete a local battle in each supported browser without starting any services manually. |
| 4. Opponent inference and search | Add weighted team samples and simultaneous decisions. First test inference alone, then deeper search. | Beat the one-turn player. Compare with [Foul Play](https://github.com/pmariglia/foul-play) in local matches under a fixed time budget. Record losses by cause. |
| 5. Learning from play | Train a compact model in Python with PyTorch. Predict promising actions, win probability, and the opponent’s next choice from each player’s own observations. Train against current and older versions plus different play styles. | Test the model alone, search alone, and both together. Keep each addition only if it improves full-game results at equal time. Target a statistically supported advantage over Foul Play. |
| 6. Broader coverage | Add Gen 9 OU, Champions, older generations, and doubles in separate steps. | Require rules tests and a fresh benchmark for every format. Verify that identical player observations produce equivalent choices across all three modes under controlled randomness. |

### Where to spend training time

Start on CPU with Showdown as the match referee. Create **separate hypothetical battles** from the player view and sampled opposing sets. Only the runner may access the actual opponent team, match seed, or unrevealed choices. Test that changing a hidden item while keeping the visible history and bot randomness fixed leaves the bot’s decision unchanged.

Once search works, collect local games and train the first model to imitate good search decisions and predict outcomes. Then compare that starting point with reinforcement learning through self-play, rewarding final wins. Try using the model first to rank choices on the current turn, then to evaluate positions deeper in the search. If using historical replays, reconstruct only what was knowable at each turn and exclude ambiguous examples. [Metamon](https://metamon.tech/) explains the limitations of spectator logs.

Keep the Python model loaded in a local worker. Send it batches of positions to evaluate and check that its training rules and inputs match the current format. If it is missing or out of date, use the tested search player on its own.

Measure games per second before scaling training. If simulation becomes the bottleneck, test a faster engine against Showdown on identical positions and action pairs, including chance outcomes. Disable acceleration for mechanics that disagree. Keep final benchmarks on Showdown.

This sequence draws on [Foul Play’s Gen 9 OU results](https://arxiv.org/html/2603.15563v2) and [Jaxcalibur’s Random Battle design](https://jaxcalibur.github.io/). Jaxcalibur’s author reports almost 100 million training games on an H100 GPU. That illustrates the cost of one high-end approach. The first milestones require no rented hardware.

## How to tell if the bot improved

- **Balance the matchups.** Start with 1,000 fresh team pairs per major head-to-head comparison. Generate each matchup twice with the same starting conditions, swapping which bot controls each side. Reset memory between games. Reserve separate seeds, teams, and opponents for testing.
- **Keep the comparison fair.** Give both players the same hardware allowance and time per decision. Start with one second per decision, then test shorter and longer budgets. Track median and 95th-percentile decision time, fallback use, and timeouts.
- **Report uncertainty.** Show wins, draws, and losses by opponent and format. Calculate a 95% confidence interval for the difference in win rates by resampling whole matchup pairs. Treat an interval that includes zero as inconclusive. Confirm gains on a fresh test set and check for regressions against other play styles.
- **Audit losses.** Replay close decisions and distinguish bad assumptions, missed tactics, poor long-term plans, and unavoidable random outcomes. Check whether positions given a 70% win chance actually win about 70% of the time. Better prediction scores alone can hide weaker play, as a [recent search study](https://arxiv.org/abs/2612.08749) found for one family of bots.

## Beyond Random Battle

In **OU**, start with a fixed pool of validated teams and learn lead selection from team preview. Then run a separate team-building tournament across offensive, balanced, and defensive opponents. Track gains from better teams separately from better decisions.

For **doubles**, evaluate pairs of actions and their targets together, including Protect, redirection, spread moves, and speed control. For **other Pokémon games**, reuse the player-view and decision interface. Each game needs a way to read visible battle events, issue allowed actions, and verify its mechanics. Report strength separately for every supported game.
