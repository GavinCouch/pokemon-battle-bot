# Searching Gen 9 Random Battles

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

Showdown generates both teams and resolves every actual turn. Only the match runner has both teams or the simulator seed. The search executable reads newline-delimited messages from its own player channel and works offline.

## Build and try it

Use Node.js 22.18 or newer, a recent stable Rust toolchain with Cargo, a C linker, npm, curl and tar. Run from the repository root. The first build retrieves the [pinned Pikapro source](https://github.com/spedr/pikapro-engine/tree/bd86e0728a719207e564e6a3e05baf08c35d5f27), checks its digest, adds our position and queue hooks to the local build, and uses the locked dependencies.

```sh
npm ci
npm test
npm run engine:build
npm run engine:test
npm run benchmark -- --a search --b tactical --budget 100 --pairs 10 \
  --workers 2 --seed 4980000 --keep all --trace --out runs/try-search
node scripts/audit.mjs runs/try-search
```

The [opponent setup guide](../bench/README.md) describes how to run the same harness with external bots. For a search build of the Mac app, add `--search engine/target/release/search` to the `mac:build` command in the [Mac guide](mac.md). Adjust paths when using `CARGO_TARGET_DIR`.

## What the engine calculates

1. **Start with the right evidence.** Rebuild a player view from the private choice request and the filtered event log. An unseen choice, future damage roll, opposing request or battle seed never enters the search. A fresh request may reveal a trapping effect.
2. **Estimate sets together.** The [set sample](../models/sets.json.gz) contains counts from 500,000 independently generated teams. It covers 563 species and 6,078 distinct combinations of moves, items, abilities, levels, stats and Tera types. Filter by revelations, then sample by frequency. When a copied move or a traded item contradicts every set, relax conflicting clues and restore observations. Use speed order and damage on suitable previous turns as soft evidence. Estimate missing teammates from smoothed pair frequencies.
3. **Build independent positions.** Restore visible damage, active and benched types, move restrictions, field conditions and pending effects in a separate simulator. A forced replacement during a pivot may still face an already chosen attack. Sample that attack before evaluating the replacement. A replacement after upkeep starts with no pending attack from the previous turn.
4. **Choose simultaneously.** Use a separate Monte Carlo tree per sampled team. Each player selects its action using its own statistics, combining its average return, an exploration bonus weighted by a tactical prior, and a smaller uniform exploration term. Neither sees the other player's simultaneous selection. Resolve both through the simulator with fresh randomness. Different outcomes branch by actions, active identities, legal choices, HP bands, boosts, statuses and volatile effects.
5. **Score and back up.** A terminal win is +1, a loss −1 and a draw 0 from the first player's perspective. For unfinished branches, the fast evaluator estimates the effects of material, hazards, speed, status, boosts, Tera and immediate attacks. Back up opposite returns to the two players. Rank root choices by average improvement over each sampled position's mean, with smaller terms for visit share, prior and missing samples. The player returns the highest rank and up to three alternatives.

The TypeScript `inference` player isolates the change in opponent information. It averages the original one-turn tactical scores over consistent sets for the active opponent. This makes the comparison against `tactical` easier to interpret.

## Controlling the search

The [guided engine](learning.md) shares the simulator and accepts the same search flags. These options let you isolate changes on the same observations.

- `--worlds 8` asks for eight hypothetical opponents. `--threads 4` distributes the samples across four CPU workers. Use `--nodes` to select a fixed total number of simulations or omit it to use the benchmark clock.
- `--hints` reweights candidates with public evidence over multiple turns, such as a missing recovery message after damage. These clues change likelihood and can be misleading if an effect was suppressed.
- `--stratified` includes those clues and uses Latin hypercube sampling. For each observed opponent, group the remaining complete sets by item, ability and Tera type. Divide the probability distribution into equal intervals, draw once within each and independently shuffle the intervals across team samples for each member. This reduces clustering while preserving the distribution of each draw. The plan is generated before dispatch so thread count cannot change the fixed-work samples.
- `--composition` adds public clues and [team-wide limits](../benchmarks/stage-5/#which-pokémon-could-still-be-hidden) to the teammate draw. It can run with `--stratified`. It filters new species as the hypothetical team fills up. The sampler still approximates pairwise frequencies, move synergies and the order in which teams were built.
- `--matrix` experiments with a joint payoff table and regret matching at the root. It draws both sides' actions independently. A small development test was inconclusive, so the standard search keeps independent selection by each player.

### Temporary forms

Showdown's request lists Ditto's own stats even when it copies another Pokémon. The search keeps its original moves and stats for switching out and estimates the copied stats using the target's public row. If the target is on our team, we can use our own roster. The [regression battle](../benchmarks/stage-5/examples/52104624-1.json.gz) includes a turn on which Ditto has copied Terapagos and cannot use Tera. The tests check the legal choices from both seats. Hidden stat investments and unobserved PP use can still differ.

### Stat boosts and switches

The simulator counts Attack as stat zero. The array used to order moves starts with HP. The [stat conversion](../engine/src/damage.rs) uses the correct index in each representation and the multiplier for the revealed stat. The public `[fromitem]` tag distinguishes Booster Energy from a boost that ends when the weather or terrain changes. Unburden requires losing the item since the latest switch or drag. A returning Pokémon can have no item and no boost.

The [regression checks](../scripts/check-situations.mjs) cover every boostable stat from both seats, a weather change and a returning Hawlucha. The [bulk checker](../scripts/check-native.mjs) independently reads `-start`, `-activate` and `-end` lines to check the current stat, source and multiplier. Hidden effects and changes of ability can still create uncertain cases.

## Reproduce a decision

Use fixed work to compare changes without clock noise. The command below restores the first player's observations, then runs 10,000 simulations per nontrivial choice across eight samples. The recorded actions still determine the next request. The newly recommended action does not rewrite the game.

```sh
node scripts/positions.mjs benchmarks/stage-4/examples/420083004-1.json.gz p1 | \
  engine/target/release/search --nodes 10000 --worlds 8 --threads 4 --inspect
```

- `--worlds` sets the number of opponent team samples. More samples cover uncertainty but leave fewer simulations per team at a fixed deadline.
- `--threads` distributes those samples over CPU workers. Fixed simulation counts and seeds produce the same answers across worker counts. In a timed search, scheduling can change how many simulations finish.
- `--nodes` allocates a fixed **simulation count** across the samples, overriding the clock. The returned `nodes` field counts simulated action pairs along those paths. The returned `simulations` counts visits from the root. A single forced choice can skip search.
- `--depth` limits decisions per path. `--exploration` controls the prior bonus. `--inspect` prints sampled guesses and visit statistics for diagnosis. These guesses may be wrong.

## Verify the rules and observations

```sh
node scripts/parity.mjs 1000 942000
node scripts/check-native.mjs 1000
node scripts/check-situations.mjs
node scripts/parity.mjs --replays runs/try-search
node scripts/check-native.mjs --replays runs/try-search
```

The replay oracle receives both teams strictly to rerun a completed match with the recorded inputs. It compares the entire public event stream with Showdown, including damage, status, faint order and final outcome. It is a separate executable. The observation checker only receives one seat's channel. It compares the offered actions and defensive types with reconstructed positions. On a smaller subset it alters the other seat's private information and checks that one and three threads return the same result.

## Updating the set sample

After reviewing a new Showdown revision, build it separately and run `node scripts/sample-sets.mjs 500000 runs/new-sets.json.gz`. Review the changes before replacing the checked-in sample and updating the Rust revision. Run rules, replay and player-view tests again. A passing random suite cannot establish agreement on every rare interaction.

## Limits

Samples approximate the opponent's hidden team. Correlations beyond pairs, Illusion, Transform, traded equipment, uncertain effect durations and multiple possible users of a delayed move can all affect reconstruction. The trees can plan differently inside different hidden worlds even before a real player could tell those worlds apart. The root combines them into one legal choice. The method has no equilibrium or optimality guarantee. Rolls can differ within the same HP band, and a finite lookahead can miss longer plans. Estimates are useful for ranking lines. The [calibration reports](../benchmarks/stage-4/README.md) show how far they can be from real win rates.
