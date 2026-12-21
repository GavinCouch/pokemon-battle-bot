# Reviewing a lost Gen 9 OU game

For each of the [750 losses by the focused player](../screen/focus/losses.jsonl) in the first 1,000 pairs, the reviewer locates the biggest fall between two successive estimates on that seat. It also considers the drop to zero at the end of a loss. Of these decisions, 26 lacked a choice between two moves on a simultaneous turn. The remaining 724 each supplied a recorded runner-up. The [full archive](loss-focus.jsonl) contains the orders for both continuations and hashes of observations and public events. The [summary](loss-focus.json) includes all counts, the original engine command and model digests.

## Browse both continuations

Build a standalone interactive report from the local archive. The exporter replays the source games and both continuations, checks the original summaries, then writes a single HTML file. It takes a few minutes on a busy machine. Existing reports are never overwritten.

```sh
npm run build
mkdir -p runs
node scripts/review-losses.mjs export benchmarks/research/loss-review/loss-focus runs/review.html
```

Open `runs/review.html` in a browser. Filter by decision or by how the runner-up changed the outcome. Search for either active Pokémon, a move in the decision, or a seed. Use **Next turn** and **Back** to move through both continuations together. **Decision** returns to the initial position.

The starting panel stays fixed at the chosen turn and reports the public HP display, the player's team count and whether Tera was legal. The estimate belongs to the original game and can differ from either replay outcome. A line that ends early shows its last turn. The viewer displays a selection of public events. The underlying replay verifies the complete public log. It contains no extension history, account information, network calls or executable commands from the archive.

## Inspect a decision

For example, on turn 22 at seed 92011606, Enamorus used Moonblast against Hoopa. Its team had two survivors. Trying Tera Ground with Moonblast and trying Moonblast alone both knocked out Hoopa. Dragonite entered and lost HP to Stealth Rock in both lines. The first continuation lost on turn 24. The line that saved Tera won on turn 28.

Run this after installing dependencies and the pinned local Showdown simulator. Use the seed and side of any recorded loss in the last command.

```sh
npm run build
file=benchmarks/research/loss-review/loss-focus
node scripts/review-losses.mjs verify "$file"
node scripts/review-losses.mjs inspect "$file" 92011606 p2
```

`inspect` checks the selected game and prints the original estimate change, resources, fixed reply, events on the decision turn and final result for each continuation. `verify` replays all the games and recomputes the summary. Neither mode executes any program named inside an archived data file.

## How often did the outcome change?

| Runner-up compared with the original order | Better | Worse | Same | Compared |
| --- | ---: | ---: | ---: | ---: |
| Pick another move | 65 | 14 | 380 | 459 |
| Stay in instead of switching | 19 | 5 | 55 | 79 |
| Switch instead of attacking or using a status move | 17 | 8 | 86 | 111 |
| Choose a different teammate | 9 | 8 | 28 | 45 |
| Spend Tera on the same move | 3 | 5 | 13 | 21 |
| Save Tera on the same move | 2 | 1 | 6 | 9 |
| **All decisions** | **115** | **41** | **568** | **724** |

The control continuations scored 87 points, the alternatives 161, counting a tie as half. The verifier checked 935,435 public events across 750 original games and 1,448 continuations. The 30 Tera-only cases do not resolve when the player should spend Tera.

**These games were selected using hindsight.** Reviewing only losses and taking each game's largest estimated drop favors alternatives. Both continuations retain the same observed prefix and first opposing order. The opponent adapts thereafter. Both players use the same focused continuation policy with 512 simulations across eight possible teams per decision. The continuation policy and budget differ from the original timed game, so even repeating the original order can win. Changed moves can also consume different random rolls. Event tags identify what happened near a decline. They do not establish its cause.

Use these cases to find hypotheses. Test a new policy from the start of previously unseen games with seats swapped. The [full-game comparisons](../RESULTS.md) and the [separate endgame and Tera study](../../../docs/research/decisions.md) answer different questions.

## Analyze a new run

Record both replays and traces using `--keep all --trace` with the Gen 9 OU benchmark. Run `node scripts/audit.mjs runs/trial` to generate the loss list, then provide a trusted local worker and matching models explicitly. The example scores all available losses.

```sh
engine='["engine/target/release/hybrid","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--focus-replies"]'
node scripts/review-losses.mjs run runs/review runs/trial "$engine" 512
node scripts/review-losses.mjs verify runs/review
```

To resume a clean interruption, replace `run` with `continue`. The runner checks hashes, the original loss sequence and every previously written order. The optional arguments after the simulation count are the zero-based starting loss, count and number of parallel workers. Each worker maintains one process per seat.
