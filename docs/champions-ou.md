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

## Phase 2: Generalized Multi-Format Rust Search Engine (Complete)

The Rust engine (`engine/` + `pikapro`) now supports `[Gen 9 Champions] OU` (`gen9championsou`) natively using a format-parameterized architecture designed to be reused for other constructed tiers (`gen9uu`, `gen9ru`, future OUs) without changing Gen 9 OU or Random Battle behavior.

- **Pikapro `gen9championsou` preset (`scripts/setup-engine.mjs`, `scripts/parity.mjs`):**
  - Patches `.pikapro` cleanly at setup time with `Format::gen9_champions_ou()` (`Mechanics::Champions`, `pikapro_data::champions::DEX`, `StatSystem::StatPoints`, `LevelRule::Adjust(50)`, `Gimmick::MegaEvolve`, Species Clause, Item Clause, `sleep_clause_mod`), channel mapping for `"gen9championsou"`, and Showdown protocol header rendering.
  - Normalized cosmetic-only formes (e.g. `Furfrou-Pharaoh` → `Furfrou`) and neutral default natures (`Serious`) across `src/formats.ts`, `scripts/sample-sets.mjs`, and `scripts/champions-ou-usage-sets.mjs`.
  - **Showdown↔Pikapro Parity (`node scripts/parity.mjs`):**
    - `gen9championsou`: **100/100 games, 25,381 protocol messages, 0 rejections, 0 mismatches**.
    - `gen9ou` regression check: **50/50 games, 15,743 protocol messages, 0 rejections, 0 mismatches**.
- **Champions OU Opponent Set Priors (`scripts/sample-sets.mjs`, `scripts/champions-ou-usage-sets.mjs`):**
  - `models/champions-ou.json.gz`: 25,000 validated Level 50 Stat Points teams (284 species, 1,765 distinct sets, 95,276 bytes).
  - `models/champions-ou-usage.json.gz`: SHA-256 pinned to Smogon `2026-11` `chaos/gen9championsou-1630.json`, mapping battle-only Mega forms back to base species with their Mega Stone so search samples pre-Mega sets cleanly (222 species, 11,388 distinct validated sets, 99,223 bytes).
- **Format-Aware Rust Search & Mechanics (`engine/src/`):**
  - `protocol.rs`: added `is_constructed()`, `format_gimmick()` (`Gimmick::MegaEvolve` for Champions, `Gimmick::Terastallize` otherwise), `slot_for()`, `command_for()`, `mask_for()`, and `run_format()` while preserving all existing functions.
  - `priors.rs`, `damage.rs`, `evaluate.rs`, `features.rs`, `value.rs`, `model.rs`, `speed.rs`: route Champions to `champions::DEX`, `Investment::StatPoints`, `champions_ou_priors()` / `champions_ou_usage()`, Mega Evolution transformation estimates (`Unit::gimmick()`), and `mega_used` / `MonFlags::MEGA` flags.
  - `sample.rs`: enforces Champions Item Clause when sampling unrevealed opponent sets (using already-revealed opponent items to narrow unrevealed items), restores `Gimmick::MegaEvolve` / `can_mega_evo`, and permits mid-battle swapped duplicate items (e.g. Trick/Switcheroo) during snapshot restoration.
  - `search.rs` & `search/{plan,read_model,habits,lines,reasoning}.rs`: hash `p.species` in transposition edges so Mega Evolution states stay distinct, recognize `|-mega|` alongside `|-terastallize|`, and emit `move N mega` commands cleanly.
  - `bin/{hybrid,policy,selfplay,value_check,sample_check}.rs`: accept reusable `--format <id>` (plus `--pool <path>`, `--format-policy`, `--format-value`, `--transfer`) while retaining 100% backward compatibility with `--ou`, `--ou-policy`, `--ou-value`, `--ou-pool`, and `--ou-transfer`.
- **TypeScript Routing & Verification (`src/competitor.ts`, `src/models.ts`, `scripts/check-native.mjs`):**
  - Enabled native `search` for `gen9championsou` (keeping `policy`/`hybrid` gated behind explicit `--a-command`/`--b-command` until Phase 3/4 checkpoints are verified).
  - **Rust unit tests:** 59/59 passed (`cargo test --release --manifest-path engine/Cargo.toml --lib --locked`).
  - **Native verification (`node scripts/check-native.mjs`):**
    - `gen9championsou`: 12/12 games, 289 requests, 1,584 defensive type checks, 245 hidden-info & 1-vs-3-thread determinism checks, 0 mismatches, 0 fallbacks.
    - `gen9ou`: 12/12 games, 437 requests, 2,487 type checks, 32 Paradox boost checks, 392 hidden-info checks, 0 errors.
  - **Local `gen9championsou` search smoke benchmark (`search` vs `tactical`, 15 pairs / 30 games, 100 ms budget, seed 90260):**
    - **25–5–0 (83.33%, 95% CI `[70.00%, 93.33%]`)**, 10 ahead / 5 even / 0 behind pairs, 30/30 verified replays, 4,394,856 nodes, 98.91 ms median, **0 fallbacks**.
  - **Full TypeScript suite:** 346/346 tests passed (including 12/12 Windows companion tests).

## Next Phases (Battle Training & Promotion)

- **Phase 3 — Battle Training (`learning/`, RTX 4060 CUDA GPU):**
  1. Install Python 3.12 + CUDA PyTorch + `numpy`/`safetensors`/`maturin` and build the PyO3 rollouts extension (`cd learning && maturin develop --release --locked`).
  2. Build disjoint Champions OU `train` (16,384 teams) and `dev` (2,048 teams) pools, parameterize `learning/src/lib.rs` (`Rollouts::new` accepting `format`) and `learning/train.py` for any constructed format (`--format gen9championsou`), warm-start `shared-v2` PPO self-play (75% live / 25% frozen checkpoints), and train/evaluate a dedicated Champions OU `value-v1` critic (plus test `--transfer` against the Random Battle value network, matching `docs/ou-learning.md` and `docs/ou-guided.md`).
- **Phase 4 — Verification & Promotion:**
  - Verify Rust↔PyTorch inference parity (`check_inference.py`, `check_value.py` `< 1e-6`), `check-native.mjs --champions-ou`, and two independent 1,000-pair seat-swapped local Showdown benchmarks (`hybrid` vs `search` and `tactical`), then pin verified SHA-256 digests in `src/models.ts` and route `gen9championsou` in `src/companion/engine.ts`.
