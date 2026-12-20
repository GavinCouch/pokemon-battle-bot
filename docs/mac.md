# Battle Studio for Mac

> [!WARNING]
> **Do not use this bot in online matches.** Your account could be banned. Battle Studio only controls its own local rooms.

![A local battle with the extension paused and one visible move suggestion](local-control.png)

## Build and install once

The app targets macOS 13.5 or newer. The tested build runs on Apple silicon. Use a current Chrome or Edge installation. Safari and Firefox are unsupported.

1. In a checkout on your Mac, install Node.js 22.18 or newer, npm and the Xcode Command Line Tools. Run the commands below. This step downloads the pinned simulator and a checksum-verified Node.js 24 runtime.
2. Unzip the archive from the new output directory and put **Battle Studio.app** in Applications. Local builds are ad hoc signed. They have no Apple Developer ID or notarization. If macOS rejects a downloaded build, build from the source you reviewed.
3. Open Battle Studio, check only the browsers you want and choose **Install helper**. The app registers one native messaging host per selected browser for your macOS account. Use **Copy folder path**.
4. Open `chrome://extensions` or `edge://extensions`. Enable **Developer mode** and choose **Load unpacked**. Press ⇧⌘G, paste the folder path and select **Extension**. Repeat in each browser profile where you want the bot. Pin its toolbar icon.
5. Close the setup window. No additional Terminal commands or manual server launch are needed for play.

```sh
npm ci
npm test
npm run engine:build
npm run engine:test
npm run mac:build -- --out runs/mac --search engine/target/release/search --hybrid engine/target/release/hybrid
```

These commands include [guided search](learning.md) and a separate search binary for use if the model check fails. Install Rust with Cargo and a C linker before building and adjust the binary paths if you set `CARGO_TARGET_DIR`. No Python installation or cloud AI service is needed to play. To build just the tactical player, omit the two engine steps and both binary flags. The tactical player makes the same calculation at each strength.

| Search preset | Target time per decision | CPU threads | Sampled teams |
| --- | ---: | ---: | ---: |
| Eco | 120 ms | 1 | 8 |
| Balanced | 750 ms | Up to 4 | 20 |
| Maximum | 3 seconds | Available cores minus two, between 1 and 64 | Four per thread |

On a high-core-count Mac Studio, use Maximum to explore more opponent teams in parallel. A single forced choice returns immediately. Different clocks and scheduling can change which action wins the search. Maximum is the largest compute budget. Its win rate depends on the opponent.

## Play a battle

- Click **Start Bot** in the extension. Wait for **AI engine** and **Showdown** to say **Ready**. The new tab opens with control off. Starting again reuses a healthy session.
- Select **New battle**, a side and a computer opponent. Click moves and switches to play manually, or choose **Watch two bots** to spectate.
- For assistance on a playable turn, click the extension in that tab, then **Control this tab**. **Suggest** explains a move without clicking it. **Play one turn** submits one choice and pauses. A forced switch can be a separate choice on the same turn. **Autoplay** continues after each accepted choice.
- **Pause**, switch tabs, press Escape or make a manual choice to take over. **Stop** or **Release control** gives up the selected room. Changing rooms, reloading or reconnecting requires a new selection. A choice already received by Showdown cannot be undone.
- **End local session** closes this profile's games. The last native connection closing shuts down the shared service after a short grace period. Matches are held in memory.

If the helper is missing, open the app and repeat step 3, then click **Retry**. Moving the app changes the registered executable path. When replacing the app, end all sessions, register again and reload the unpacked extension. To uninstall, use **Remove helper** for each selected browser, remove the extension from the profiles and delete the app.

## What runs locally

The Manifest V3 extension requests `activeTab`, `scripting` and `nativeMessaging`. A Swift launcher starts the bundled Node runtime. A private Unix socket lets concurrent launches reuse one service. The service checks a real opening decision and starts an HTTP and WebSocket server bound to `127.0.0.1` on an available port. Each profile receives a distinct ticket.

Battle Studio runs Showdown's battle simulator with a small text client. It omits the public lobby, authentication, chat, matchmaking, sprites and audio. It cannot control arbitrary Showdown pages. The client receives its seat's choices and visible battle events. Spectators receive the public log. The controller checks the local origin, active tab, room, connection, seat, request, events and buttons before clicking. The server checks the matching permission and the current request again. Do not share session links.

## Verification

From a built checkout, set `APP` to the extracted app path and `BROWSER` to a Chrome for Testing or Edge **executable**. Tests use disposable profiles and the packaged extension. Run the native test with other sessions for this build closed so it can check shutdown.

```sh
codesign --verify --deep --strict "$APP"
node scripts/check-native-host.mjs "$APP"
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --missing-helper
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER"
```

On December 20, 2026 the packaged tactical build completed a 28-turn Player 2 game in Chrome for Testing 161 and an 18-turn game in Microsoft Edge 159. The browser tests matched all 56 automated clicks to accepted choices, including seven forced replacements and two Tera moves. They checked manual takeover, a second tab and room, a mismatched remote endpoint, reload, spectator refusal and disconnect. Native tests covered simultaneous launches, session isolation and shutdown. The Node suite also exercises busy ports, failed engine readiness and late replies after a pause or stop.

The guided build also completed a 25-turn Chrome game with 32 automated clicks and a 23-turn Edge game with 25 clicks. Across those two games the tests checked six forced replacements and two Tera moves. A separate Chrome run with the value weights removed confirmed that the app switched to search.
