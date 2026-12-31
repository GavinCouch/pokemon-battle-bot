# Champions OU (`gen9championsou`) Support

This document tracks `[Gen 9 Champions] OU` (`gen9championsou`) support on branch `champions-ou` (branched from updated `main`).

## Phase 1: Format Support, Lead Priors & Tactical Baseline (Complete)

- **Smogon Champions OU priors (`scripts/champions-ou-profile.mjs`, `models/champions-ou.json`):**
  - Pinned with SHA-256 verification to Smogon's `2026-11` `gen9championsou-1630` chaos and leads tables (`71,011` battles, `196` species with banned moves filtered out).
  - Exposed via `championsOuStats` / `verifyChampionsOU()` in `src/freshness.ts`, and bundled into macOS builds via `scripts/package-mac.mjs`.
- **Format rules & deterministic Level 50 teams (`src/formats.ts`, `src/battle.ts`, `src/benchmark.ts`):**
  - Added `'gen9championsou'` to `FORMATS` alongside `isConstructed()`, `validateChampionsOU()`, `championsOuTeam()`, and `constructedTeam()`.
  - Builds deterministic, usage-independent 6-member Level 50 Champions OU teams respecting Species Clause, Item Clause, the Champions OU banlist, and at most 1 Mega Stone per roster (~96% include a Mega Evolution), double-validated before and after pack/unpack.
- **Tactical observation & Mega Evolution handling (`src/tactics/view.ts`, `src/tactics/lead.ts`):**
  - Preserves Level 50 during Team Preview (`poke` details), tracks revealed Mega Stones on `|-mega|`, and falls back from base species IDs (e.g., `charizard`) to matching Mega profiles (`charizardmegax`, `charizardmegay`, `charizardmegaz`) before Mega Evolution occurs.
- **Measured Phase 1 baseline (`benchmarks/stage-6/formats/gen9championsou/summary.json`):**
  - `tactical` vs `damage` across 1,000 seat-swapped pairs (2,000 verified replays, 32,034 turns, 0 fallbacks, 0 unavailable choices): **1,651–349–0 (82.55%, 95% CI `[80.90%, 84.15%]`)**.

## Next Phases (Search & Battle Training)

- **Phase 2 — Rust Search Engine (`engine/` + `pikapro-engine`):**
  1. Install Rust (`rustup`) + Visual Studio C++ Build Tools (MSVC linker) on Windows and run `npm.cmd run engine:build`.
  2. Inspect `.pikapro/` (or bump the `spedr/pikapro-engine` pin in `scripts/setup-engine.mjs`) for `gen9championsou` + `Gimmick::Mega` support and verify Showdown parity with `scripts/parity.mjs` and `scripts/check-native.mjs`.
  3. Generalize `engine/src/protocol.rs` (`slot()` / `command()`), `engine/src/features.rs`, `damage.rs`, `evaluate.rs`, and `priors.rs` for Champions dex, Level 50 stats, Mega Evolution actions, and Champions OU set priors (`models/champions-ou.json.gz`).
- **Phase 3 — Battle Training (`learning/`):**
  1. Install Python 3.12 (`torch`, `numpy`, `safetensors`, `maturin`) and build the PyO3 rollouts extension (`cd learning && maturin develop --release --locked`).
  2. Generate disjoint Champions OU train/dev team pools (mirroring `scripts/ou-train-pool.mjs`), parameterize `learning/src/lib.rs` and `learning/train.py` for `gen9championsou`, warm-start from `models/ou/policy.safetensors`, and train PPO self-play + a dedicated Champions OU value network (`learning/train_value.py`).
- **Phase 4 — Verification & Promotion:**
  - Verify Rust/PyTorch parity (`check_inference.py`, `check_value.py`), thread determinism, and paired seat-swapped benchmarks (`hybrid` vs `search` and `tactical`), then register verified digests in `src/models.ts` and route `gen9championsou` in `src/companion/engine.ts`.
