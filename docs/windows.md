# Windows setup

Run the local simulator, replay verifier and benchmarks from PowerShell. The Windows code includes a named pipe for the companion, but the packaged browser host and installer still require macOS.

## Run an offline pair

Install Node.js 22.18 or newer, npm, Git and tar. Run the following commands from the repository root. Using `npm.cmd` avoids changing PowerShell’s script policy. The first install downloads and checks the pinned simulator.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run battles -- --games 2 --seed 1 --out runs/first-pair
npm.cmd run replay -- runs/first-pair/match-0001.json
npm.cmd run benchmark -- --a tactical --b damage --pairs 10 --workers 4 --out runs/tactical-check
```

Use new output directories for separate trials. For Rust engines, see the [build instructions](../README.md#use-guided-search-for-gen-9-ou-or-random-battle). Windows looks for `search.exe`, `hybrid.exe` and `policy.exe`. For a custom benchmark worker, pass its full executable path including the extension so that the benchmark records its file digest.

## Save and session behavior

- Windows benchmark writers acquire the same exclusive lock before trying a hard link or a fallback rename. A competing writer fails without replacing the winner. A crash may leave a `.publish.lock` file. Check that no writer remains and inspect the output before removing a stale lock. On macOS and Linux, publication requires hard links.
- The Windows companion stores session data under the operating system account’s `AppData\Local` directory. It refuses missing or redirected directories. It ignores temporary directory overrides. Keep the session file private.
- The browser host and companion verify each other before sharing battle data. Windows uses a randomized named pipe. macOS and Linux use a private Unix socket. Separate browser sessions can share the service while retaining separate practice tickets. Website analysis does not require a practice server.

All examples run locally. Follow platform rules. Unauthorized online automation risks an account ban.
