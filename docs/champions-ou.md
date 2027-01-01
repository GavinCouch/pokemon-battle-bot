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

## Phase 3: Champions OU Battle Training & Verification (Complete)

The `learning/` pipeline is now format-parameterized (`--pool`, `--dev`, `--format`) so the exact Gen 9 OU competitive learning method (`docs/ou-learning.md`, `docs/ou-guided.md`) runs on `gen9championsou` and can be reused for other constructed tiers (`gen9uu`, `gen9ru`, future OUs) without altering Gen 9 OU or Random Battle.

- **Generalized Training Pipeline (`learning/src/lib.rs`, `learning/train.py`, `learning/compare.py`, `learning/train_value.py`, `learning/check_inference.py`, `learning/check_value.py`, `scripts/ou-train-pool.mjs`, `scripts/check-ou-learning.mjs`):**
  - `Rollouts::new(..., ou_teams, format)` accepts any constructed format ID and preloads the format's priors.
  - `aux_loss()` detects formats without Terastallization (`tera.sum() == 0`) and continues training the 8 opponent item/ability indicator heads cleanly on every valid active turn while remaining mathematically identical on Gen 9 OU / Random Battle.
  - `scripts/ou-train-pool.mjs` accepts an optional format argument (`gen9championsou`) using independent, Showdown-validated Level 50 Champions OU seeds (`train`: `16,384` teams, `0` rejected, SHA-256 `9fcb70e7...`; `dev`: `2,048` teams, `0` rejected, SHA-256 `47e682ea...`).
  - All `27/27` Python `learning/` unit tests pass (including a new `gen9championsou` multi-thread determinism & finite-observation test and Windows `np.memmap` temp-file cleanup fix).
- **PPO Self-Play Training (`runs/ppo-champions-ou-a`, NVIDIA RTX 4060 CUDA):**
  - Warm-started from `models/ou/policy.safetensors` (`shared-v2`, width `128`, prior `3.5`) with the exact Gen 9 OU hyperparameters (`batch 768`, `horizon 32`, `minibatch 6144`, `lr 0.00021` cosine decay, `freeze 250`, `old-fraction 0.25 --diverse`, `entropy 0.012`, `gae 0.94`, `aux 0.025`, `legal-kl 0.0007`).
  - Ran `1,500` updates in `47.1` minutes (**1,183,201 games**, `64,512,000` samples, `~24k` samples/sec, only `16` turn cuts).
  - Held-out `dev` vs `simple` (2,048 games): **84.13%** (step 500) → **85.79%** (step 1,000) → **85.30%** (step 1,500).
  - Held-out `learning/compare.py` (2,048 seat-swapped pairs = 4,096 games each):
    - `step-250` vs Gen 9 OU policy: **59.77%** `[58.42%, 61.08%]`
    - `step-500` vs Gen 9 OU policy: **60.14%** `[58.86%, 61.45%]`
    - `step-750` vs Gen 9 OU policy: **60.86%** `[59.57%, 62.18%]`
    - `step-1000` vs Gen 9 OU policy: **63.48%** `[62.18%, 64.77%]`
    - `step-1500` vs Gen 9 OU policy: **63.67%** `[62.38%, 64.94%]` (0 cuts)
    - `step-1500` vs `step-1000`: **51.88%** `[50.66%, 53.10%]` (0 cuts) — selected `step-1500.safetensors`.
- **Dedicated Champions OU Value Critic (`runs/champions-ou-v1.safetensors`):**
  - Generated `200,000` self-play games (`selfplay.exe --pool runs/champions-ou-train.json.gz`, 117 s, `199,997` usable games, `1,576,970` positions, `0` fallbacks, `0` rejected orders, `3` cuts).
  - Trained 12 epochs of symmetric `value-v1` (width `128`) on CUDA: held-out validation accuracy **75.60%**, Brier **0.15835** vs **0.18462** material baseline, log loss **0.47242** across `78,558` positions.
- **Verification Gates & Showdown Benchmarks:**
  - `check_inference.py` (`step-1500.safetensors` vs `policy.exe`): 289 real Showdown turns, max `probability` diff **`3.58e-7`**, max `logits` diff `6.10e-5`, 100% action agreement.
  - `check_value.py` (`champions-ou-v1.safetensors` vs `value_check.exe`): 1,035 board pairs, max absolute error **`4.17e-7`**, exact side-swap antisymmetry.
  - `check-ou-learning.mjs --format gen9championsou`: 155 Showdown requests, 1-vs-3-thread determinism verified, wrong-format rejection verified.
  - **Guided Champions OU `hybrid` vs plain Rust `search`** (50 pairs / 100 verified Showdown games, 100 ms/turn, seed `8446300`): **61–39–0 (61.00%, 95% CI `[54.0%, 69.0%]`)**, 14 ahead / 33 even / 3 behind pairs, 98.81 ms median, **0 fallbacks**.
  - **Dedicated `champions-ou-v1` vs transferred Random Battle `value.safetensors`** (50 pairs / 100 verified Showdown games, 100 ms/turn, seed `8446400`): **49–51–0 (49.00%, 95% CI `[41.0%, 57.0%]`)**, 8 ahead / 33 even / 9 behind pairs — matching Gen 9 OU's finding that the transferred Random Battle value critic matches a dedicated OU value critic inside guided search.

## Phase 4: Promotion, Companion Integration & Metagame Retrain (Complete)

- **Mega Evolution Scoring & Smogon 1630 Metagame Upgrade (Post-Live-Test Fixes):**
  - **Mega scoring (`engine/src/evaluate.rs`, `engine/src/search.rs`):** Removed the Gen 9 `-0.31` gimmick-saving penalty and `0.04` save cost for `Gimmick::MegaEvolve` (replacing with a `+0.12` realized-Mega / `+0.06` available-Mega balance), and stopped `guide_replies()` from downweighting opponent Mega Evolution priors by `0.40`. Verified `hybrid`'s Mega Evolution rate jumped from `14.8%` → **`56.3%` overall (`75.0%` when attacking)**, and verified `Latios @ Latiosite` immediately selects `move N mega` in favorable matchups while still switching out of unfavorable Dark-type matchups.
  - **Smogon `gen9championsou-1630` Primary Priors & Training Pools (`engine/src/priors.rs`, `scripts/ou-train-pool.mjs`):** Promoted real Smogon `2026-11` `gen9championsou-1630` ladder sets (`models/champions-ou-usage.json.gz`) to primary opponent priors in Champions OU, and regenerated `train` (`16,384` teams, `0` rejected) and `dev` (`2,048` teams, `0` rejected) pools directly from Smogon 1630 usage (top species: Corviknight, Samurott-Hisui, Slowking-Galar, Garchomp, Dragapult, Kingambit, Glimmora, Clefable, Excadrill, Primarina, Rillaboom, Aegislash, Hatterene).
  - **Retrained Smogon-Metagame PPO Policy & Dedicated Champions Value Critic (`models/champions-ou/policy.safetensors`, `models/champions-ou/value.safetensors`):**
    - `1,500` PPO updates (`922,145` metagame games, `64.5M` samples, `88.67%` vs `simple` on Smogon dev) — beat the earlier random-team policy **2,399–1,696 (58.58%, 95% CI `[57.21%, 59.94%]`)** on held-out Smogon metagame teams.
    - Trained a dedicated Champions OU `value-v1` critic (`50,324` bytes) on `200,000` Smogon-metagame games (`2,073,926` positions, `0` fallbacks, `73.95%` validation accuracy, Brier `0.16675` vs `0.18924` baseline) so Champions OU no longer transfers the Gen 9 Tera value network.
    - PyTorch↔Rust parity verified (`check_inference.py`: `3.28e-7` across 289 turns; `check_value.py`: `3.87e-7` across 1,032 board pairs; `check-ou-learning.mjs --format gen9championsou`: 163 requests, 1-vs-3-thread determinism verified).
- **Verified Model Pinning & Companion Routing (`src/models.ts`, `src/companion/engine.ts`, `src/companion/website.ts`, `scripts/package-mac.mjs`):**
  - Pinned `models/champions-ou/policy.safetensors` (`1,130,012` bytes, SHA-256 `b4dd9e58aff0742cdc6fcf92a8f1527e4804e24af136fa67c3dec21c8816a064`) and `models/champions-ou/value.safetensors` (`297,116` bytes, `value-v3`, SHA-256 `4163d8234bdb0b337eff5eccfd1499ce6a39f56023cf6b518a0e92673bc67d3d`) in `src/models.ts`.
  - Wired `gen9championsou` into `src/companion/engine.ts` (`Bundle.championsOu`) with per-format fault isolation, added `gen9championsou` to `website.ts` tactical fallback + closing plan, and bundled both checkpoints into `scripts/package-mac.mjs`.
  - Extended `scripts/check-native.mjs --champions-ou --guided` (12/12 games, 289 requests, 1,584 type checks, 245 hidden-info & determinism checks, 0 fallbacks) and `test/models.test.ts` (8/8 passed).
- **Post-Review Engine, Critic & Extension Patches:**
  - **Public-information opponent search (`engine/src/guidance.rs`, `engine/src/search.rs`):** Fixed the omniscient-simulated-opponent ("overthinking") bug where `guidance.rs` blended 53.2% of private-peeking heuristic logits back into `e.logits[1]` and simultaneous MCTS allowed the opponent to converge on dodging unrevealed KOs. `project_reply()` now replaces `e.logits[1]` directly using only public information, and 1/3 of root guided simulations sample opponent replies from that public-information prior (`Node::sample_prior`). Verified with a dedicated Rust regression test (`guided_search_takes_guaranteed_priority_ko_instead_of_overthinking_omniscient_dodge` — Rillaboom Grassy Glide vs Darkrai + Corviknight bench; 60/60 Rust tests pass).
  - **192-feature `value-v3` critic (`engine/src/value.rs`, `learning/train_value.py`, `learning/check_value.py`, `models/champions-ou/value.safetensors`):** Upgraded Champions OU from 128-feature `value-v1` (12,417 params) to full 192-feature `value-v3` (`192 → 192 → 96 → 1`, **74,113 params**, 6× larger, including `engine/src/value/coverage.rs` bench-vs-bench sweeper/check coverage with stack-allocated Rust inference). Trained 16 epochs on `2,073,926` Smogon-metagame positions: held-out validation `log_loss` improved from `0.49325` → **`0.47969`**, `brier` `0.16675` → **`0.16126`** (vs `0.18924` material baseline), accuracy `73.95%` → **`75.11%`**, PyTorch↔Rust parity `7.60e-7` across 1,032 board pairs.
  - **Extension "Suggest each turn" fix (`extension/assistant.js`):** Guarded click-outside, blur, and non-Escape takeover handlers with `mode || playing` so clicking moves on Showdown while **Suggest each turn** is checked no longer pauses the panel or unchecks the box (explicit **Pause** and **Escape** still halt everything). Also updated simulated reply captions to show `With Mega` in Champions formats instead of `With Tera`.
- **Verified Showdown Benchmarks (`hybrid` vs `search`, 100 ms/turn):**
  - **Initial 1,000-pair / 2,000-game archive (`benchmarks/stage-6/champions-ou/guidance/hybrid-vs-search/summary.json`):** **1,142–858–0 (57.10%, 95% CI `[55.25%, 58.90%]`)**, 254 ahead / 634 even / 112 behind pairs, 2,000/2,000 verified replays, 0 fallbacks.
  - **Post-fix Smogon-metagame 100-pair / 200-game check (against Mega-fixed `search`, seed `8447300`):** **112–88–0 (56.00%, 95% CI `[50.00%, 62.00%]`)**, 25 ahead / 62 even / 13 behind pairs, 200/200 verified replays, 0 fallbacks.
  - **Honest held-out Smogon `gen9championsou-1630` dev-team Showdown benchmark (`runs/champions-ou-dev.json.gz`, 25 seat-swapped pairs / 50 games, post-`value-v3` + public-info reply fix):** **32–18–0 (64.0%)**, 11 ahead / 10 even / 4 behind pairs, **0 fallbacks**, Mega Evolution rate when attacking **37/57 (64.9%)**.
