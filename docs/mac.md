# Battle Studio for Mac

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

Connect the extension to your existing [Pokémon Showdown](https://play.pokemonshowdown.com/) battle. The browser launches the local AI when needed. The [website guide](website.md) explains the controls, privacy and offline testing.

## Install or update from a trusted local build

Keep **Install or Update.command** beside the matching **Battle-Studio-arm64.zip**. On Intel the build uses **Battle-Studio-x64.zip**. Leave the archive zipped. Quit Battle Studio, stop local practice and disconnect the extension before upgrading. Double-click the command in Finder. It checks the exact archive digest, the app identifier and the local signature before installing **Battle Studio.app** in your own Applications folder and opening setup. There is no administrator prompt, network updater or background restart.

The first time, choose the browsers, register the helper and load the extension as in steps 3–5 below. When an update keeps the same path, reload the extension in each profile. If switching from a manually installed copy at another path, register the helper again and load the new extension folder. Keep only one active copy per profile. The extension remains under your control.

The installer keeps the previous app in a dated **Battle Studio Backup** folder beside the new app, with a `.previous` suffix. Reinstalling an identical build skips the backup. It refuses to replace a symlink, an unrecognized app or a modified signed bundle. To roll back, disconnect first, quit the setup app, move the current app aside, and restore the saved copy as `~/Applications/Battle Studio.app`. Reload each extension. If the installer was interrupted, check for a previous copy and a remaining `.battle-studio-install` lock. Remove an empty lock only after confirming no other installer is open.

The signature is ad hoc. It provides local integrity checking. Anyone who can replace both files can substitute their own build. Use a source you trust. macOS may block unnotarized downloads. You can build the app locally from reviewed source below. Running `"runs/mac/Install or Update.command" --no-open` installs without opening setup.

## Build and install once

The app targets macOS 13.5 or newer. The tested build runs on Apple silicon. Chrome, Edge and Brave can keep the unpacked extension installed. Firefox supports a temporary install for the current browser session. Safari is unsupported.

1. In a checkout on your Mac, install Node.js 22.18 or newer, npm and the Xcode Command Line Tools. Run the commands below. This step downloads the pinned simulator and a checksum-verified Node.js 24 runtime.
2. Launch **Install or Update.command** in the new output directory. For a manual install, unzip the archive and put **Battle Studio.app** in Applications. Local builds are ad hoc signed. They have no Apple Developer ID or notarization. If macOS rejects a downloaded build, build from the source you reviewed.
3. Open Battle Studio and choose **Chrome and Brave**, **Microsoft Edge**, **Firefox**, or a combination. Select **Install helper**. The app registers one native messaging host per selected browser for your macOS account.
4. For Chrome, Brave or Edge, select **Copy folder path** in the Mac app. Open `chrome://extensions`, `brave://extensions` or `edge://extensions`. Enable **Developer mode** and choose **Load unpacked**. Press ⇧⌘G, paste the folder path and select **Extension**. Repeat in each browser profile where you want the bot. Pin its toolbar icon.
5. For Firefox, use **Copy Firefox manifest path** in the Mac app. Open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on**. Press ⇧⌘G and paste the path to `Firefox/manifest.json`. Repeat this step after each browser restart. The [temporary installation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Temporary_Installation_in_Firefox) lasts only for the current Firefox session. Helper registration persists.
6. Close the setup window. No additional Terminal commands or manual server launch are needed for play.

```sh
npm ci
npm test
npm run engine:build
npm run engine:test
npm run mac:build -- --out runs/mac --search engine/target/release/search --hybrid engine/target/release/hybrid
```

To check the installer in an isolated temporary home, run `node scripts/check-install.mjs runs/mac`. Append the path to an earlier ZIP to exercise upgrade and recovery. This never opens the app or registers a browser.

On macOS, [Brave looks for native helpers in Chrome's folder](https://github.com/brave/brave-core/blob/master/app/brave_main_delegate.cc). Installing or removing that helper affects both browsers. Install the extension only in profiles where you want it. Each profile still needs its own active-tab grant.

Firefox uses [Mozilla's native messaging protocol](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) and a [separate registration directory](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests#macos). Its add-on ID is `battle-studio@gavincouch.local`. Use the Firefox manifest for Firefox and the Extension folder for the other browsers. Both builds request only active tab access, script injection and native messaging.

This recipe builds the pinned app used for offline checks. Its Gen 9 OU hybrid selects guided search with set inference. The [separate upstream comparison](ou-guided-field.md) validates that configuration on the tested OU revision only. For a dated all-format check add `--current` after `--`. Changed upstream inputs can block that build. The `--current` flag verifies the simulator and OU tables and dates the app's [data status](formats.md#keeping-rules-and-estimates-current). If you need an offline build after installing the dependencies, omit `--current`. The practice room then labels the data as an offline pin. AI calculations run on the Mac in both modes. Website battles still use Showdown’s own connection.

The build includes the [Gen 9 OU policy](ou-learning.md), the [Random Battle policy](learning.md) and a separate search binary for use if a model check fails. Each battle selects its policy automatically. Install Rust with Cargo and a C linker before building and adjust the binary paths if you set `CARGO_TARGET_DIR`. No Python installation or cloud AI service is needed to play. To build just the tactical player, omit the two engine steps and both binary flags. The tactical player makes the same calculation at each strength. The [format list](formats.md) shows which strategies are available in each ruleset.

| Search preset | Target time per decision | CPU threads | Sampled teams |
| --- | ---: | ---: | ---: |
| Eco | 120 ms | 1 | 8 |
| Balanced | 750 ms | Up to 4 | 20 |
| Maximum | 3 seconds | Available cores minus two, between 1 and 64 | Four per thread |

On a high-core-count Mac Studio, use Maximum to explore more opponent teams in parallel. A single forced choice returns immediately. Different clocks and scheduling can change which action wins the search. Maximum is the largest compute budget. Its win rate depends on the opponent.

## Review a Gen 9 OU team

Select **Analyze a Gen 9 OU team** in the extension. Paste one team in Showdown's text export format and choose **Analyze team**, or start with **Try example**. The helper validates one to six sets against the pinned OU rules. A partial team can be useful while building. Nothing is saved or submitted.

- Choose an incoming type to identify exposed teammates, resistances, immunities and attacks against a single-type opponent.
- Choose a Tera user to recalculate the team. Changed cells show the original and new multipliers. Stealth Rock assumes a future switch into an intact hazard and shows nominal damage before rounding.
- Check Speed, hazard setting and removal, pivoting, priority and speed control. These checks use the pasted sets. Replacing a move and analyzing again lets you compare roles before using a team.

The type chart assumes a neutral field, the listed items and common defensive abilities. Special moves, changed items, weather and opposing abilities can override it. A resistance by itself does not guarantee a safe switch. The [example review](team-review.png) uses an independently generated local team.

This tool uses a single native message. It does not read your tab, write to the teambuilder, start a practice server, or change the battle policy.

## Connect to a website battle

1. On [play.pokemonshowdown.com](https://play.pokemonshowdown.com/), select your player room where AI use is permitted. Wait for a battle request.
2. Choose **Connect to battle** in the toolbar. Check the displayed format, player side and engine. The browser starts the Mac helper. You can leave the setup app closed.
3. Start with **Suggest**. The panel is movable and can be minimized. **Suggest each turn** updates it without playing. The two play controls submit orders. Use **Pause**, Escape or a manual click to take over, and **Stop** to disconnect. [Full controls and limits](website.md).

To keep an optional local record of completed website battles, open [Battle history](website.md#battle-history) in the extension. Each browser profile has independent settings and data.

## Optional local practice

![A local Random Battle with three ranked actions and simulated opponent replies in the control panel](local-control.png)

- Click **Local practice** in the extension. Wait for **AI engine** and **Practice server** to say **Ready**. The practice tab opens with control off. Opening practice again reuses a healthy session.
- Select **New battle**, a [format](formats.md), a side and a computer opponent. Click moves and switches to play manually, or choose **Watch two bots** to spectate. For OU, you can optionally assign the team tournament winner to one side.
- For assistance on a playable turn, click the extension in that tab, then **Control this tab**. **Suggest** explains a move without clicking it. Search also shows up to three ranked choices. The percentages are estimates from simulated positions and can be poorly calibrated. The rank accounts for how often search revisited each option, so two rounded scores can tie. **Play one turn** submits one choice and pauses. A forced switch can be a separate choice on the same turn. **Autoplay** continues after each accepted choice.
- **Simulated replies** summarizes the first choice made for the opposing side in each search trial. It groups ordinary moves, moves with Tera and switches. The engine explores uncertain actions on purpose. These percentages describe the simulations and cannot predict a particular opponent’s choices with certainty.
- The thinking time selector in the toolbar belongs to **your** bot. The opponent's setting is shown alongside the move prompt. These controls appear only for search. Tactical formats use a single setting.
- **Pause**, switch tabs, press Escape or make a manual choice to take over. **Stop** or **Release control** gives up the selected room. Changing rooms, reloading or reconnecting requires a new selection. A choice already received by Showdown cannot be undone.
- **End local session** closes this profile's games. The last native connection closing shuts down the shared service after a short grace period. Matches are held in memory.

If the helper is missing, open the app and repeat step 3, then click **Retry**. Moving the app changes the registered executable path. When replacing the app, end all sessions, register again and reload the unpacked extension. To uninstall, use **Remove helper** for each selected browser, remove the extension from the profiles and delete the app.

## What runs locally

The Manifest V3 extension requests `activeTab`, `scripting` and `nativeMessaging`. A Swift launcher starts the bundled Node runtime. A private Unix socket lets concurrent launches reuse one service. Website analysis uses this channel without opening a TCP port. **Local practice** separately checks a real opening decision and starts an HTTP and WebSocket server bound to `127.0.0.1` on an available port. Each profile receives a distinct ticket.

For practice, Battle Studio runs Showdown's simulator with a small text interface. It omits the public lobby, authentication, chat, matchmaking, sprites and audio. The client receives its seat's choices and visible battle events. Spectators receive the public log. The controller checks the local origin, active tab, room, connection, seat, request, events and buttons before clicking. The server checks the matching permission and the current request again. Do not share session links.

## Verification for local practice

For the website integration, see [offline tests with the official client](website.md#verify-without-contacting-the-website).

From a built checkout, set `APP` to the extracted app path and `BROWSER` to a Chrome for Testing, Edge or Brave **executable**. Tests use disposable profiles and the packaged extension. Run the native test with other sessions for this build closed so it can check shutdown.

```sh
codesign --verify --deep --strict "$APP"
node scripts/check-native-host.mjs "$APP"
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --missing-helper
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER"
```

On December 20, 2026 the packaged tactical build completed a 28-turn Player 2 game in Chrome for Testing 161 and an 18-turn game in Microsoft Edge 159. The browser tests matched all 56 automated clicks to accepted choices, including seven forced replacements and two Tera moves. They checked manual takeover, a second tab and room, a mismatched remote endpoint, reload, spectator refusal and disconnect. Native tests covered simultaneous launches, session isolation and shutdown. The Node suite also exercises busy ports, failed engine readiness and late replies after a pause or stop.

With the search build on December 20, Brave 1.101.67 completed 17 turns using 26 accepted extension choices, including seven replacements and one Tera. Chrome for Testing completed a 41-turn OU game with 53 accepted choices. Edge completed 12 turns in Champions Random Doubles with 18 accepted choices. Tests used temporary browser profiles and local rooms. The suite checks that the three displayed search choices match the current buttons. In Chrome and Brave it also stopped a Maximum search during calculation and checked that the pending move was never played.

In the guided build with simulated replies, Chrome for Testing 161 showed the three suggestions and the reply mix, cancelled a Maximum search, then completed a 44-turn Gen 9 OU game with 57 accepted choices. Ten were forced replacements and one used Tera. Reloading revoked control.

### Firefox browser checks

On December 20, 2026, Firefox 162.0.1 completed a 22-turn tactical game and a 55-turn OU game with the search build. Both tests exercised the toolbar, automatic startup, tab and room isolation, manual takeover and shutdown. The OU test also cancelled an in-flight three-second search. In Gen 9 Random Doubles the extension completed a 16-turn game. Each of its 20 clicks matched a new legal offer, including four replacement requests and one Tera. A separate test of startup with no native helper showed the setup error and Retry action.

For repeatable UI checks, use a local [geckodriver](https://github.com/mozilla/geckodriver/releases) and Firefox executable. The tested driver version was 0.37.1. The script enables [browser UI access](https://firefox-source-docs.mozilla.org/testing/geckodriver/Flags.html#allow-system-access) for the toolbar test. It launches headless Firefox under a temporary home and binds the driver to a random loopback port. Run on a trusted machine where other users cannot connect to the driver.

```sh
FIREFOX=/Applications/Firefox.app/Contents/MacOS/firefox
DRIVER="$(command -v geckodriver)"
node scripts/check-firefox.mjs --app "$APP" --browser "$FIREFOX" --driver "$DRIVER" --missing-helper
node scripts/check-firefox.mjs --app "$APP" --browser "$FIREFOX" --driver "$DRIVER" --format gen9ou
```

The guided build also completed a 25-turn Chrome game with 32 automated clicks and a 23-turn Edge game with 25 clicks. Across those two games the tests checked six forced replacements and two Tera moves. A separate Chrome run with the value weights removed confirmed that the app switched to search.

### Apple Silicon package check, December 21, 2026

The arm64 build from [58d10e4](https://github.com/GavinCouch/pokemon-battle-bot/tree/58d10e4) used the released player and default settings. On an M3 Ultra, an isolated installation and a second installation succeeded. The installer refused a mismatched archive and protected existing files. Native messaging tests checked origin restrictions, shared service startup and last-session shutdown. Cold website analysis returned five legal decisions each in OU, Random Battle and doubles without a listening TCP socket. Local practice stayed closed.

Chrome for Testing 161.0.8219.4 ran the [pinned client fixtures](website.md) with local responses, DNS disabled and an in-memory socket. The new client accepted 32 OU orders as P1 over 25 turns, including six replacements and one Tera. The classic client accepted 22 Random Battle orders as P2 over 17 turns. Neither match needed an order correction. A separate OU check joined as P2 on turn nine and paused after one accepted order.

The tests also checked spectator rejection, manual takeover, tab changes, Stop, cancellation during Maximum search, the explanation panel, opt-in history and erasure, team review, defensive Tera changes and rejection of an illegal OU import. These checks used disposable profiles. The app remains ad hoc signed without Apple notarization.
