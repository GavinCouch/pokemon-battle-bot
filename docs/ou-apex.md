# Gen 9 OU research build · December 25, 2026

Keep the shipped V2 actor and transferred value model. The study adds no league games. No runtime models, team files or replays are distributed with these results. All games ran locally. The results apply to the pinned simulator.

## Decision quality

An eight-game development run of the first complete-table solver lost all eight games, including one fallback. Its control won four. A follow-up prioritized average score under a projected opponent distribution. The player shares continuation decisions across sampled worlds with the same rendered player history, own prior actions and available menu. It collects one simulated trial per legal action pair in each retained sweep, reuses the same starting random stream for each intervention and discards incomplete sweeps. Draws can diverge after different actions. A projected opponent sees a redraw of our hidden set. Later replies use a frozen prior when the same opponent remains active and a uniform menu after a replacement.

The paired mode is weaker in this screen. Likely limitations include shallow continuations, a frozen response model, limited coverage of rare observations, noisy leaves, and spending much of the budget on low-probability responses. These are hypotheses for ablation. Information sets pool proposals from earlier sweeps. They do not amount to a solved public-belief game. A sampled legality mask can depend on the assumed trap state. Treat the new search as a diagnostic until that projection and adversarial hidden-state tests are stronger.

In the [retained screen](ou-apex-screen.json) each rival saw six fixed team pairs in both seats per arm. Same V2 weights, four worlds, one thread per player and a 40 ms soft target. Actual load varied across runs. Baseline, focused and combined arms respectively won **55, 53 and 22 of 96** games. The combined arm used nine fallbacks. It won zero of twelve against both the noisy and desperation policies. These local stress policies do not estimate the habits or strength of human players.

| Component | How to exercise it | Limits |
|---|---|---|
| Trap restoration | Run the two trap scripts below | Tracks the original trapper through replacement. Other partial effects still need coverage. |
| Joint sets | Add `--ou-beliefs` | Conditions the existing joint sets on move order, entry hazards, missing effects and status moves. Suppressed items and airborne Tera require special care. |
| Planning and search | Add `--ou-lines` or `--ou-average` | Robust or forecast-led decisions. Counterplay pressure is a shrinkage heuristic. Inferred routes include finishers, backups, checks, setup and estimated chip. Finisher survival and spending versus saving Tera are sampled comparisons. No strategic bonus can turn a loss into a win. |
| Time | Add `--ou-adaptive` to a paired mode | Checks stability, margin, agreement, sacrifice, Tera and endgame status between sweeps. Targets 120, 425, 1100, 2100 or 3000 ms within the user budget. Fixed-node tests bypass time allocation. Scheduling and communication can overrun soft targets. |
| Small endgames | `src/ou-duel.ts` | Offline simultaneous attack races with one or two attacks per side, known HP, PP, speed, priority and supplied damage probabilities. Absent mechanics must be ruled out first. Unknown leaves have range [0,1]. The live engine reports only a sampled unresolved-leaf interval. |
| Damage evidence | `inferSpread` in the duel module | Conditions supplied roll tables on public HP rounding and overkill. Assumes uniform starting HP in the observed bin. Returns no estimate when every candidate fails. No automatic binding to ambiguous battle damage. |

The timed screen preceded the extra per-route survival telemetry and standard-search recovery for missing tables. Fallback recoveries remain marked. The final build returned the same fixed-budget results with one and two threads for both seats on the smoke fixture. The two 3000 ms requests took about 2.1 seconds each. Six timed requests cannot establish deadline compliance. The Mac arm64 package passed isolated installation, upgrade, rollback, origin, shutdown and local native-host checks including website advice with no HTTP listener. No release or default change is authorized by this screen.

## Decision review and teams

The diagnostic sampler selected 10 of 12 starts by turn and player-visible action coverage. The 340 verified forks included 6 reply-sensitive and 3 chance-sensitive decisions. These flags overlap. A separate stratified sample screened 240 chance pairs and replayed 120 continuations with stratum weighting. Both analyses hold the underlying roster fixed. Teacher-queue priority is frozen before looking at the outcome.

At seed 92011606 on turn 22, both archived Moonblasts knocked out Hoopa. The archived Ground Tera line lost and saving Tera won. With the same initial opposing order and a fixed damage-oriented suffix, both choices won 17 of 64 resampled starts, with identical paired outcomes. This retrospective result depends on the continuation policy. It cannot establish the correct Tera timing in general.

A two-generation tournament kept one descendant per founder. Move, set, paired set, spread, item and Tera edits were validated on the training pool. The 128-node pilot was fixed. The confirmation lineup was committed by slot before reading the matchup. After 288 unique replay-verified games including development, the confirmation delta was +12.5 percentage points with paired 95% interval −18.75 to +37.5. No lineup was promoted. Confirmation opponents are development teams. Exclude the six previously used Pokerus pastes from independent evidence.

## Learning and hardware

A separate teacher pilot used the 512 indexed training teams, V2, seed 251180000, 80 search nodes, four worlds, four CPU threads and stride three. Among 1280 attempted games, 1279 completed and one reached the turn cut. The exporter retained 17,994 positions and 25,679 demonstrations. There were zero rejected orders or search failures. The output header is sealed after the streams are flushed. Training rejects unsealed OU logs, inconsistent identifiers and labels, invalid masks and missing rows. This small development corpus is ineligible for official league credit. Legal completion alone cannot establish the teacher's strength.

The final 5% of game IDs provided validation for model selection. This is a game split with possible roster reuse. V2 distillation improved action agreement from 53.33% to 59.63% on 1335 decisions. The OU value model's validation log loss was best at epoch 4 and worsened by epoch 12. On 12 separate mixed matchups at 40 ms per decision, the actor, OU value and original control scored 50%, 33.33% and 45.83%. Both paired change intervals include zero. Keep the two learned checkpoints private and experimental.

PyTorch CPU and MPS each trained on identical data with batch 512 and the same seeds. Five actor epochs took 2.96 and 1.00 seconds respectively. Twelve evaluator epochs took 0.37 and 0.71 seconds. These are single training-loop timings under shared load. Checked each pilot checkpoint against its corresponding PyTorch model. Both native actors returned legal orders and agreed on the highest-logit choice across 437 local Showdown decisions per model. The maximum absolute value error over 906 board pairs per checkpoint was below 0.000001. No inference, Neural Engine or league speedup follows from them.

## Qualification

Focused replies won 33/48 against the strict-mask CPU Metamon Alakazam adapter. The matched control won 36/48, a difference of −6.25 points with a paired 95% interval of −20.83 to +8.33. Both used 50 ms targets with different overrun counts. The adapter used random leads. Both public event logs matched and deterministic opponent decisions reproduced. Recheck on isolated hardware.

The proposed field assigns 40% to independent search and champions, 25% to public players, 20% to validated high-rated imitation and 15% to specialists. The field is incomplete. No validated high-rated imitation opponent was supplied. Freeze the roster and fixtures before a new test. The scorer in `src/ou-qualification.ts` resamples whole four-game comparisons within each group. Missing groups yield no weighted score. Independently review permissions, identities, clocks, data separation and calibration before supplying records. The diversity schedule is a separate training design and cannot substitute missing categories.

Pokerus remains unverified. A direct test requires an authorized offline opponent and two separate 1000-pair blocks at 55% or better with both paired 95% lower bounds above 50%. Keep identical-team and independently built portfolio evidence separate. Proxy results, published lineups and synthetic unit tests cannot qualify. Review regression, hidden-state isolation, replay parity, decision clocks, freshness and CI before any promotion.

Showdown revision `fffbaec21d70695badea6bdf6b6c2d2747c56954` remained pinned. The December 25 freshness check found upstream `54ec6f0868122a11932f820f89494ad6acb0f733` changed formats, data, simulator and library trees. The November 2026 Gen 9 OU usage listing at cutoff 1695 passed separately. Revalidate team generation and models on a separately reviewed revision before making current competitive claims.

## Reproduce locally

After setup, run from the repository root. Use a new private output directory for each study. Choose fresh unused seeds for new holdouts.

```sh
npm run build && npm run engine:build
node scripts/check-traps.mjs
node scripts/check-magma-storm.mjs
node scripts/check-apex.mjs
node scripts/apex-tera.mjs 64
node scripts/apex-portfolio.mjs "$HOME/ou-development-portfolio"
node scripts/reasoning-study.mjs "$HOME/ou-screen" conventional base 251140000 6 40 5 extended
node scripts/reasoning-study.mjs "$HOME/ou-screen" conventional combined 251140000 6 40 5 extended
node scripts/reasoning-score.mjs "$HOME/ou-screen/base-conventional" "$HOME/ou-screen/combined-conventional"
node scripts/reasoning-forks.mjs "$HOME/ou-screen/combined-conventional" 6 "$HOME/ou-forks" 8
node scripts/reasoning-strata.mjs "$HOME/ou-screen/combined-conventional" 6 "$HOME/ou-strata" 24 6
```

For an interrupted portfolio use the same directory with `--resume`. For a partial benchmark append `--resume` after the pool. Preserve original binaries and inputs. Never reuse development matchups for release.

## Integrated focused replies

The [seat-level evidence](ou-apex-focus.json) compares the frozen V2 commands at main `f0e4583` with the same partial-trap correction in both arms. Build the isolated source by merging `4a44d3b` into that main revision. The candidate adds `--focus-replies` to the control's OU command. Each player ran one native thread, eight worlds and a 50 ms soft decision target on the same M3 Ultra. Eighteen pairs ran concurrently. The machine also ran independent diagnostics. Fixed starting teams and seeds were exchanged between policies by swapping seats.

| Pool and first seed | Wins / ties / losses | Score | Paired 95% interval | Decisions over target, candidate / control |
|---|---|---:|---|---:|
| Extended 251010000 | 1086 / 0 / 914 | 54.30% | 52.35–56.30% | 24 / 24 |
| Mixed 251020000 | 1033 / 1 / 966 | 51.675% | 49.80–53.625% | 1090 / 1087 |

The second block misses the required lower bound. The four thousand complete rosters are unique across these two draws. Four six-species compositions repeated in the extended draw. Four extended and five mixed pairs produced identical orders across the swapped seats. Removing them for sensitivity leaves the same decision. In the exploratory mixed subgroups the lowest point estimate was 49.40% on the 166 pairs with PU guests. The paired interval was 44.88–53.92%. Do not use that subgroup for selection.

Both blocks had zero fallbacks or rejected orders. All 4000 replay results were verified. The native and pinned simulators agreed across 1,738,858 public messages, with both player seats checked at 348,277 non-preview requests. Decision-weighted Brier scores were 0.16585 versus 0.16532 on extended and 0.16542 versus 0.16533 on mixed, candidate first. Smaller is better. These estimates describe the players' own correlated decisions. The separate 496 screening games matched on 205,714 public messages and 41,312 requests. Eleven fallback decisions keep those diagnostics outside qualification. The package stays on the original OU command. These comparisons used fixed rosters per matchup and excluded team builder gains. The aggregate also preserves timing, Brier scores, state checks and the precise digests of the worker and weights. Use the existing benchmark runner with `--trace --keep all`, then `scripts/parity.mjs`, `scripts/check-native.mjs` with each seat and `scripts/audit.mjs` before comparing.
