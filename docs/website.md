# Connect Battle Studio to Pokémon Showdown

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

## From a battle to a recommendation

1. [Set up your browser and Mac helper once](mac.md). You can quit the setup app.
2. On [play.pokemonshowdown.com](https://play.pokemonshowdown.com/), select your own battle room. Open the extension and choose **Connect to battle**. The browser launches the helper on demand. Analysis needs neither a local Showdown server nor a hosted AI account.
3. Confirm the format and side in the panel. **Guided search** automatically uses the [Gen 9 OU policy](ou-learning.md) in OU and the [Random Battle policy](learning.md) in that format. Timed search starts at **Maximum** (3 seconds per decision). Select **Balanced** (750 ms) or **Eco** (120 ms) when your clock or CPU is tight. Other formats use tactical scoring. Drag the panel by its title or minimize it. The first connection leaves all play controls off. Opening a different tab does not transfer control.

| Control | Effect |
| --- | --- |
| **Suggest** | Show a decision without submitting it. In search formats you may see up to three choices and simulated replies. |
| **Suggest each turn** | Update the recommendation when a new request becomes playable. You submit the moves. |
| **Play one turn** | Send one decision through the selected room, then pause. A forced replacement may be its own decision on the same turn. An unchanged position and budget reuse the displayed recommendation. |
| **Autoplay** | Keep deciding for this seat while this room stays selected and focused. It starts off on a normal connection. See the separate queue control below. |
| **Auto queue next** | Request one search using the displayed Showdown Home selection after a verified result. Starts off. Confirming also starts Autoplay in this battle unless you clear **Start Autoplay too**. |
| **Pause** | Cancel pending analysis, a pending queue and automatic decisions. Escape, changing tabs or clicking outside the panel while it is playing also pause it. |
| **Stop** | Remove the panel, release the seat and stop its engine. **Release control** in the toolbar has the same effect. |

After a manual or partial choice, finish or cancel the decision in Showdown. Reconnect after a reload, disconnect or room change. If an order is uncertain, check Showdown before doing anything else. The extension does not automatically repeat an order on the same request. It cannot undo a decision already submitted. If Showdown reveals a hidden trap, it can issue a new numbered request on the same turn. Autoplay can handle that fresh request. **Play one turn** stays paused until you ask again.

### Auto queue next

1. On Showdown Home, select a searchable format and a team, or choose a format with a random team. Leave the site's matchmaking and privacy settings as you want them.
2. Connect to your active two-player battle. Open **Auto queue next**. Check the displayed format and team carefully. They come from Home and can differ from the battle in progress. Use **Confirm & queue once** only if this bot account is registered and authorized to queue in that format.
3. **Start Autoplay too** is checked by default. Confirming can send a move immediately for your current seat. Clear the box before confirming to request only the next search. If Autoplay is already running, queueing leaves it running without repeating its decision.
4. Keep this battle tab in focus. At a verified win, loss or tie, the extension rechecks the player, match result, client, selection and search status. It opens Home in the same tab and uses Showdown’s **Battle!** button once. Showdown validates the team and handles matchmaking. The Battle Studio panel stays open while you wait. Use **Cancel** on Home to stop a search already in progress.
5. With Autoplay selected, Battle Studio can play one matching new game. The old engine seat closes first. The new seat gets fresh advice, the selected thinking time and its own history. Auto queue resets to off. To search again after that game, enable it again.

Showdown reports the account’s current searches and games without a unique search identifier. Automatic connection requires an observed search for that format within 30 seconds, then a single new matching ladder room in the same focused document within five minutes. The extension checks the account, ordinary rated marker, locked player names and opening request. A tournament, changed account, wrong format, partial choice or other interruption blocks automatic play. Avoid running concurrent searches or games for the account elsewhere.

An instant pairing can arrive before the search acknowledgment. An unrated game can also lack the required ladder marker. If the panel offers **Connect & Autoplay** or **Connect to next battle**, verify the room and seat before clicking. You can use the toolbar to reconnect manually when the client cannot establish continuity.

**Cancel queue & Autoplay** stops both when you started them together. **Cancel auto queue** disarms only the search when you started Autoplay separately or chose queue only. Pause, Escape, Stop, a manual click or keypress outside the panel, losing focus and changing tabs also disarm it. After the search starts, use **Cancel** on Home. Queue permission expires with the connection. An unavailable or changed selection, another game or search, an unloaded team, an ambiguous result or an interruption can prevent a search. The extension never retries a search automatically. Pause and Stop prevent a new automatic connection. They cannot retract a search Showdown already accepted.

The Home format, team selector and displayed team label stay in the browser. The helper receives no queue requests. Confirmation covers the team selector and name. Changes to moves or spreads under the same name and selector can go undetected. Disarm before editing a team. Queueing works with battle history off. Registration and authorization are your responsibility. Never use this feature in tournaments.

### Reading a recommendation

![An example recommendation and simulated replies in a local test using the official client](showdown-panel.png)

**Reading the estimates.** Search samples possible hidden teams and explores simultaneous actions. The percentages next to choices estimate outcomes in those simulations. The engine compares each option against the alternatives on the same sampled teams. Ranking also considers how often the search explored an option, the initial policy score and the number of teams where it could test the choice. The top pick can have a slightly lower win estimate. When that happens the panel explains why. The reply bar counts opponents’ actions explored, including deliberate tests of risky lines. Neither display is a calibrated forecast of this opponent. Choose a [time budget](mac.md) that leaves time on your clock. Other [formats](formats.md) use tactical scoring and omit the search budget.

**Comparing the choices.** Suggestions include a short explanation when search has enough data. If the same move appears both with and without Tera, the panel compares those two estimates directly. Otherwise it compares the next option. It flags a small sample below 32 trials, highlights a difference of at least eight percentage points in the immediate faint rates when favorable, or explains the longer-term ranking. The cutoffs are display rules. They never affect move selection. A switch hint compares the incoming Pokémon’s typing with a move the search actually tested. The opponent may lack that move. Abilities, items, weather and special move mechanics can change what happens.

**Tracking the game.** After another turn with a recommendation, the win estimate shows how many percentage points it has moved since the last analyzed turn with the same search strength. A replacement decision in the same turn updates the estimate and retains the earlier turn for comparison. A different budget starts a new comparison. This indicator uses the rounded estimate of the leading choice. It combines changes in position with sampling variation. The helper forgets it on disconnect. Local battle history is separate and optional.

Open **Search details** to compare the immediate risks of up to three choices. **Our side** and **Foe** show the share of trials in which at least one Pokémon on that side fainted before the next input from either player. A double knockout counts in both columns. A pivot or forced switch can stop the count partway through a turn. Hover over a percentage for the underlying counts. A low trial count makes a percentage especially uncertain.

**Endgame plan in Gen 9 OU.** Open this section under a suggestion to see an attack for later turns and which remaining opponent resists it. The panel checks your team’s moves against previewed species, removes fainted Pokémon and updates the matchups after Tera. When a surviving foe has shown an attack that hits one teammate super effectively and only one teammate resists it or is immune, the panel names that defender. It flags when the defender's Tera would sacrifice that protection.

<img src="ou-endgame.png" alt="Gen 9 OU panel showing a possible closing line with Iron Valiant’s Close Combat against the six remaining opponents" width="338">

These are type matchups. HP, Speed, abilities, items, PP, damage rolls and an unrevealed Tera can change the outcome. The tracker prefers attacks with at most one resistance or immunity. It skips incomplete previews, possible disguises and transformations. It may stay hidden when no line qualifies. The notes are computed after the engine chooses a move. They do not change its play or send extra orders.

The top choice can win without scoring an immediate knockout. A safer attack, a switch or a setup move may leave a better position. Search allocates different numbers of trials and tests different replies for each choice, so the columns describe the explored lines. The panel also lists the opposing moves tested most often. A move keeps its name when used with Tera. The panel counts root choices across all sampled teams and our candidate actions, even when a knockout would prevent the reply. A high count means the search spent time on that possibility. Only moves actually shown in the battle log are confirmed.

<img src="showdown-details.png" width="338" alt="The expanded panel compares immediate faint counts for both sides and lists the most tested opposing moves">

## Battle history

Open the extension and choose **Battle history**. Enable **Save results on this device** before connecting. After a two-player match ends, open the page again or choose **Refresh**. Filter by format or choose **Advice only** or **AI sent an order**. The cards and latest 30 results follow those filters. Win rate counts wins divided by all games shown, including ties.

The extension keeps up to 200 summaries in this browser profile. Each one has a timestamp, format, result, turn count, number of requests with a suggestion or sent order, and first and last available estimates. Repeated advice on the same request counts once. Counts cover the connection, even for matches joined in progress. Turns cover the public battle log. A sent order can be canceled in Showdown. A recorded game can include human decisions. Use [controlled local comparisons](results.md) to assess playing strength.

Recording starts off. It skips private windows, practice, multi-player seats beyond two, sessions with no advice or orders and battles that disconnect before a result. If the account, seat or final winner is ambiguous, no result is saved. The log, URL, room ID, team, individual moves, chat and player names stay out of the summary.

Turn off recording to keep earlier summaries without adding new ones. **Clear history** removes all stored summaries after confirmation. Either action invalidates existing recording sessions, even if you immediately re-enable the setting. Reconnect to record a new match. No data is sent to a training service.

## What runs where

- The Manifest V3 extension asks for `activeTab`, `scripting` and `nativeMessaging`. It has no persistent website host grant. A toolbar action selects one top-level tab. An isolated script displays the panel. The [page adapter](../extension/showdown.js) reads the focused room of the current or classic official client and checks the official server, player identity and request. It does not log in, enter chat or choose an opponent. Only **Auto queue next** can request a new match, after your separate opt-in.
- For a decision it copies the player’s own request and filtered battle events. These include the team, nicknames and revealed moves, items, effects, health and status. The adapter omits chat, credentials, private room suffixes and account fields. It has no access to the opponent’s hidden roster through the battle protocol. Treat your player view as private.
- The [extension worker](../extension/site-worker.js) forwards that snapshot by native messaging. The Mac helper starts the bundled Node runtime and the appropriate player. A private Unix socket shares the process across browser profiles. Each profile has its own selection. Simultaneous claims on the same room and seat are rejected.
- The [Mac player](../src/companion/website.ts) rebuilds the available actions using the pinned Showdown rules, checks the player’s history and validates the result. When an unsupported position prevents search, the panel can show a tactical fallback. The engine never learns from an online opponent in the background or sends this data to a training service.
- Before submission the adapter checks the active tab, focus, room, seat, exact request, history and choice state again. The worker targets the original [document ID](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/InjectionTarget) when available and checks that the page is still the one that opened the panel, even if a reload left the address unchanged. It invokes the client’s own decision path. Showdown has final authority over legality. If the checks fail, play manually. Changes to either client may require a new adapter.
- **Local practice** is separate. Its loopback HTTP and WebSocket service starts only if requested. Programmatic training, loss analysis and benchmarks run directly against local simulation.

## Verify without contacting the website

The integration tests use the [official client at 68f2552](https://github.com/smogon/pokemon-showdown-client/tree/68f2552964a316ce16430ac6c39ab2f594211016). The client is a test dependency only. Prepare it once alongside a [built checkout](mac.md) with the pinned simulator archive. Dependency installation uses the network. The tests do not need a network connection.

```sh
git clone https://github.com/smogon/pokemon-showdown-client.git ../showdown-client
CLIENT="$(cd ../showdown-client && pwd)"
git -C "$CLIENT" checkout --detach 68f2552964a316ce16430ac6c39ab2f594211016
SIM="$CLIENT/caches/pokemon-showdown"
mkdir -p "$SIM"
tar -xzf .showdown/fffbaec21d70695badea6bdf6b6c2d2747c56954.tar.gz -C "$SIM" --strip-components=1
(cd "$CLIENT" && npm ci --ignore-scripts)
(cd "$SIM" && npm ci --ignore-scripts)
(cd "$CLIENT" && node build full --no-update)
```

Set `APP` to the extracted app path and `BROWSER` to a Chromium-based browser executable. Close other sessions of this build for the native check. Tests use disposable profiles. The [offline harness](../scripts/check-showdown.mjs) disables DNS and normal networking in the browser context, supplies local documents and dependencies and replaces the site socket with a memory queue. A local simulator supplies player-specific events, validates each order and determines the result. No public match, opponent or account is involved.

```sh
node scripts/check-queue.mjs "$CLIENT" "$BROWSER" --guards
node scripts/check-site-host.mjs "$APP"
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --client "$CLIENT" --showdown new --format gen9ou --guards --expect-details
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --client "$CLIENT" --showdown old --seat p2 --format gen9randombattle
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --client "$CLIENT" --showdown new --seat p2 --format gen9ou --join-turn 9 --quick
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --client "$CLIENT" --showdown old --format gen9randombattle --join-turn 8 --quick
```

The [offline queue check](../scripts/check-queue.mjs) uses the unpacked extension and a temporary Chrome for Testing profile. It replaces the native engine and server socket with test doubles. Both pinned clients exercise the actual Home controls for Gen 9 Random Battle and a generated Gen 9 OU team. The test checks that opting out, changing tabs, taking over, changing the format or beginning a separate search cancels the opt-in. It checks the search command, the selected OU team, cancellation of a pending move, accepted orders in the original and linked seats, fresh request and engine keys, and zero orders when queueing alone.

On December 27, 2026, all 18 offline queue scenarios passed in Chrome for Testing 161 across the current and classic clients. They include manual confirmation, automatic transfer with a new native key, Stop, wrong format, expired permission, Escape, queue-only consent, a changed request and tournament rejection. The fixture supplies the search acknowledgment and results. It cannot establish live matchmaking behavior.

Separately, the arm64 package with a real engine completed 35 OU requests in the current client and 17 Random Battle requests in classic with no unavailable choices. The test checked the Maximum default, then changed the budget for the scripted games. Both cancelled a pending Maximum search. Another check connected as P2 on turn nine of an OU game. The installer passed isolated install, upgrade and rollback-copy checks.

Across 28 full matches on December 20, 2026, **775 of 775 submitted decisions** matched their current requests. These included 105 replacement decisions over 667 turns. A toolbar test initially failed before attachment on Gen 2. It passed after the harness stopped retaining a stale popup element. The counts use one completed run per listed configuration. These are integration checks, separate from [strength benchmarks](../benchmarks/stage-6/). They cannot establish compatibility with later website changes.

| Browser | Official client | Test coverage | Matches | Turns | Orders | Replacements |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Chrome for Testing 161 and Brave 1.101.67 | Current | All 13 presets | 13 | 329 | 374 | 44 |
| Microsoft Edge 159 and Chrome for Testing 161 | Classic | All 13 presets | 13 | 312 | 368 | 55 |
| Firefox 162.0.1 | Current | Gen 9 OU, P1 | 1 | 18 | 21 | 2 |
| Firefox 162.0.1 | Classic | Gen 9 Random Doubles, P2 | 1 | 8 | 12 | 4 |

The tests also exercised spectator rejection, Escape, switching tabs, manual takeover, Stop and reconnect. In both clients each interruption during Maximum search prevented submission. [Additional local tests](../benchmarks/website/) cover more formats, including four-player seats, triples and large custom teams. After reconnecting, automatic actions stayed off until re-enabled.

For Firefox, use the [driver setup](mac.md#verification-for-local-practice). The [Firefox harness](../scripts/check-firefox-showdown.mjs) uses WebDriver BiDi with local responses and the same in-memory socket. An unavailable loopback proxy blocks unhandled network requests. The temporary add-on uses the same packaged files as the app.

```sh
node scripts/check-firefox.mjs --app "$APP" --browser "$FIREFOX" --driver "$DRIVER" --client "$CLIENT" --showdown new --format gen9ou
node scripts/check-firefox.mjs --app "$APP" --browser "$FIREFOX" --driver "$DRIVER" --client "$CLIENT" --showdown old --seat p2 --format gen9randomdoublesbattle
```

The [native test](../scripts/check-site-host.mjs) launched the packaged helper cold, opened a seat in each of the three formats and checked that the companion process had no listening TCP socket during analysis.

### Packaged Gen 9 OU check

On December 20, 2026 the Apple silicon package started its native helper with local practice closed. The helper produced five legal decisions each in OU, Random Battle and Random Doubles without opening an HTTP listener. The first two used guided search. Doubles used tactical scoring.

Two offline games used the current official client with the packaged extension. Chrome for Testing 161 played P1 for 30 turns with 33 accepted orders, including two forced switches and one Tera. Firefox 162 played P2 for 20 turns with 24 accepted orders, including three replacements. Neither game needed a correction. A separate Chrome practice game accepted 29 extension orders and shut down cleanly. These checks cover integration only. No live site, account or opponent was involved.

### Search details and window changes

The packaged risk table passed a 630-pixel window test. The analysis scrolls independently, leaving Pause, Stop and the play controls visible. The current client can update browser history when switching layouts. This once detached the panel during a resize. The worker now checks that the same isolated script still owns the seat. Reloading the page releases the selection, even at the same URL.

Chrome for Testing 161 played a separate 26-turn OU game as P1 and submitted 32 orders, including five replacements. Firefox 162 played 20 turns as P2 with 24 orders and three replacements. On the classic client, Brave 1.101.67 played a Random Battle as P2 for 11 turns with 12 orders, one replacement and one Tera. All 68 orders were accepted on their first attempt. The Chromium runs tested the reload before reattaching and the resize with the table open.

### Joining a battle already in progress

You can connect on a later turn. The helper reconstructs the position from the history in the selected room and your current request. It does not need to have been running at preview. Hidden information remains uncertain and some client histories may be incomplete.

Using the packaged OU build, Chrome joined an offline OU game as P2 on turn 9 with 125 earlier events. Edge joined the classic client on turn 8 of a Random Battle as P1 with 89 earlier events. Both used guided search, displayed alternatives and submitted exactly one legal order before pausing. The test deliberately started each request counter above 100.

The updated Edge 159 run on the current client connected as P2 on OU turn 9 with 125 earlier events. It verified release on reload, reconnected, and completed the match on turn 15. The engine made nine legal decisions, including two forced replacements and one Tera. There were no corrected requests.

### Checking the result history

Use the offline browser commands above and pass `--history` for a full match. The test uses an isolated profile. It checks that recording starts off and confirms the stored result against the local referee. The Chromium test filters the table, verifies that disabling and re-enabling does not revive a pending record, and clears the data.

The packaged extension recorded an OU game on the current client as P1 in Chrome and as P2 in both Edge and Firefox. Edge joined on turn seven. Brave recorded a Random Battle as P2 using the classic client. Those four offline games covered 75 accepted orders. A second Chrome run exercised the opt-in controls together with the spectator, cancellation and reload checks, with 29 accepted orders. These checks measure integration and privacy.
