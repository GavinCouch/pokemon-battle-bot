# Battle Studio for Mac

> [!WARNING]
> **Do not use this bot in online matches.** Your account could be banned. Battle Studio only controls its own local rooms.

![A local battle with the extension paused and one visible move suggestion](local-control.png)

## Build and install once

The app targets macOS 13.5 or newer. The tested build runs on Apple silicon. Use a current Chrome, Edge or Brave installation. Safari and Firefox are unsupported.

1. In a checkout on your Mac, install Node.js 22.18 or newer, npm and the Xcode Command Line Tools. Run the commands below. This step downloads the pinned simulator and a checksum-verified Node.js 24 runtime.
2. Unzip the archive from the new output directory and put **Battle Studio.app** in Applications. Local builds are ad hoc signed. They have no Apple Developer ID or notarization. If macOS rejects a downloaded build, build from the source you reviewed.
3. Open Battle Studio and choose **Chrome and Brave**, **Microsoft Edge**, or both. Select **Install helper**. The app registers one native messaging host per selected browser for your macOS account. Use **Copy folder path**.
4. Open `chrome://extensions`, `brave://extensions` or `edge://extensions`. Enable **Developer mode** and choose **Load unpacked**. Press ⇧⌘G, paste the folder path and select **Extension**. Repeat in each browser profile where you want the bot. Pin its toolbar icon.
5. Close the setup window. No additional Terminal commands or manual server launch are needed for play.

```sh
npm ci
npm test
npm run mac:build -- --out runs/mac
```

On macOS, [Brave looks for native helpers in Chrome's folder](https://github.com/brave/brave-core/blob/master/app/brave_main_delegate.cc). Installing or removing that helper affects both browsers. Install the extension only in profiles where you want it. Each profile still needs its own active-tab grant.

The default build uses the tactical policy. A search-enabled build can use separate thinking budgets. All three presets make the same tactical calculation when search is absent.

## Play a battle

- Click **Start Bot** in the extension. Wait for **AI engine** and **Showdown** to say **Ready**. The new tab opens with control off. Starting again reuses a healthy session.
- Select **New battle**, a [format](formats.md), a side and a computer opponent. Click moves and switches to play manually, or choose **Watch two bots** to spectate. For OU, you can optionally assign the team tournament winner to one side.
- For assistance on a playable turn, click the extension in that tab, then **Control this tab**. **Suggest** explains a move without clicking it. Search also shows up to three ranked choices. The percentages are estimates from simulated positions and can be poorly calibrated. The rank accounts for how often search revisited each option, so two rounded scores can tie. **Play one turn** submits one choice and pauses. A forced switch can be a separate choice on the same turn. **Autoplay** continues after each accepted choice.
- The thinking time selector in the toolbar belongs to **your** bot. The opponent's setting is shown alongside the move prompt. These controls appear only for search. Tactical formats use a single setting.
- **Pause**, switch tabs, press Escape or make a manual choice to take over. **Stop** or **Release control** gives up the selected room. Changing rooms, reloading or reconnecting requires a new selection. A choice already received by Showdown cannot be undone.
- **End local session** closes this profile's games. The last native connection closing shuts down the shared service after a short grace period. Matches are held in memory.

If the helper is missing, open the app and repeat step 3, then click **Retry**. Moving the app changes the registered executable path. When replacing the app, end all sessions, register again and reload the unpacked extension. To uninstall, use **Remove helper** for each selected browser, remove the extension from the profiles and delete the app.

## What runs locally

The Manifest V3 extension requests `activeTab`, `scripting` and `nativeMessaging`. A Swift launcher starts the bundled Node runtime. A private Unix socket lets concurrent launches reuse one service. The service checks a real opening decision and starts an HTTP and WebSocket server bound to `127.0.0.1` on an available port. Each profile receives a distinct ticket.

Battle Studio runs Showdown's battle simulator with a small text client. It omits the public lobby, authentication, chat, matchmaking, sprites and audio. It cannot control arbitrary Showdown pages. The client receives its seat's choices and visible battle events. Spectators receive the public log. The controller checks the local origin, active tab, room, connection, seat, request, events and buttons before clicking. The server checks the matching permission and the current request again. Do not share session links.

## Verification

From a built checkout, set `APP` to the extracted app path and `BROWSER` to a Chrome for Testing, Edge or Brave **executable**. Tests use disposable profiles and the packaged extension. Run the native test with other sessions for this build closed so it can check shutdown.

```sh
codesign --verify --deep --strict "$APP"
node scripts/check-native-host.mjs "$APP"
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER" --missing-helper
node scripts/check-browser.mjs --app "$APP" --browser "$BROWSER"
```

On December 20, 2026 the packaged tactical build completed a 28-turn Player 2 game in Chrome for Testing 161 and an 18-turn game in Microsoft Edge 159. The browser tests matched all 56 automated clicks to accepted choices, including seven forced replacements and two Tera moves. They checked manual takeover, a second tab and room, a mismatched remote endpoint, reload, spectator refusal and disconnect. Native tests covered simultaneous launches, session isolation and shutdown. The Node suite also exercises busy ports, failed engine readiness and late replies after a pause or stop.

With the search build on December 20, Brave 1.101.67 completed 17 turns using 26 accepted extension choices, including seven replacements and one Tera. Chrome for Testing completed a 41-turn OU game with 53 accepted choices. Edge completed 12 turns in Champions Random Doubles with 18 accepted choices. Tests used temporary browser profiles and local rooms. The suite checks that the three displayed search choices match the current buttons. In Chrome and Brave it also stopped a Maximum search during calculation and checked that the pending move was never played.
