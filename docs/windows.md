# Windows Setup & Compatibility

All TypeScript simulator, test, replay, local benchmark, and local companion daemon workflows run natively on Windows while keeping macOS and Linux behavior unchanged.

## Prerequisites

- **Node.js `>= 22.18.0`** (e.g. `winget install --id OpenJS.NodeJS.LTS --exact`)
- **Git** and Windows built-in **tar** (`bsdtar`)

## Setup & Common Commands

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run battles -- --games 2 --seed 1 --out runs/first-pair
npm.cmd run replay -- runs/first-pair/match-0001.json
npm.cmd run benchmark -- --a tactical --b damage --pairs 10 --workers 4 --out runs/tactical-check
```

> **PowerShell tip:** If Windows PowerShell blocks `npm.ps1` with an execution policy error, either use `npm.cmd` (as shown above) or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

## Cross-Platform Changes

All Windows-specific paths are guarded with `process.platform === 'win32'` so POSIX behavior is preserved verbatim:

- **Atomic no-replace file publishing (`src/benchmark.ts`):** When `linkSync` fails with `EPERM`/`EXDEV`/`ENOSYS` on `win32`, serializes the absence check and atomic rename behind a kernel-exclusive lock file (`O_CREAT | O_EXCL` via `openSync(..., 'wx')`) so concurrent writers can never overwrite an existing replay or summary. POSIX keeps `linkSync` unchanged and fails closed if hard links are unavailable.
- **Per-user isolated & verified companion IPC (`src/companion/native.ts`, `src/companion/daemon.ts`):** Stores session metadata inside the current user's profile temp folder (`USERPROFILE` / `LOCALAPPDATA\Temp`), binds a randomized per-session Windows named pipe (`\\.\pipe\battle-<userInstallKey>-<random128>`), passes a 256-bit session secret privately via environment variable, and enforces mutual HMAC-SHA256 challenge-response verification before forwarding any battle data. Passes `windowsHide: true` when spawning `daemon.js` and skips POSIX `getuid()`/`0o077`/`umask()` checks on `win32`.
- **Native Rust binary resolution (`src/models.ts`, `src/companion/engine.ts`):** Resolves `.exe` binaries on `win32` (`search.exe`, `hybrid.exe`, `policy.exe`).
- **Line endings and path separators (`.gitattributes`, `test/`):** Enforces LF in Git via `.gitattributes` and normalizes `\r\n` and `\` in benchmark verification tests.

> **Note:** Packaging the macOS `.app` bundle (`mac/`, `scripts/package-mac.mjs`, `scripts/check-install.mjs`) remains macOS-only.
