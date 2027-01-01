# Battle formats

> [!WARNING]
> **Unauthorized online automation can get your account banned.** Follow [Showdown’s bot policy](https://www.smogon.com/forums/threads/initial-policy-on-bots.3789528/), register your bot as required and respect opponent consent. Never use AI help in tournaments or other prohibited matches. The extension does not check your registration. You are responsible for permission before using suggestions or automated play.

## Website battles

Choose **Connect to battle**. The extension detects your seat and the rules in the active [Showdown room](website.md). There is no preset selector on the website. The installed Showdown rules must recognize the room ID and player layout. The 13 local practice presets below have their own strength benchmarks. The panel labels additional formats experimental.

| Website layout | How decisions work |
| --- | --- |
| Singles | **Gen 9 OU**, **Gen 9 Champions OU**, and **Gen 9 Random Battle** each have a dedicated policy for guided search (and native search fallback). Other singles use tactical scoring. |
| Doubles | Evaluate joint moves, switches and targets. When preview specifies a smaller team, choose that many members. |
| Triples | Account for adjacent targets, the order of opposing slots and simultaneous replacements. |
| Multi and Free-For-All | Control one seat, including P3 or P4. Distinguish a teammate from a third opponent. Ignore private ally requests. |
| Large and modified teams | Read move slots from the current request. The broader scorer accepts up to 24 members and 24 moves per member, subject to the team limit for the format. |

For triples, four-player battles or unusually large move lists the [tactical scorer](../src/companion/layout.ts) estimates damage, spread, friendly fire, move priority and replacement safety. It retains up to 48 combinations after each active slot to bound work. It can miss a strong combination or a special option such as shifting positions. Extra moves granted by a mod use the same scorer. It does not apply a four-move neural network to those positions.

[Local coverage checks](../benchmarks/website/) completed matches for all 349 formats in this revision. Each test used a single game at a time, with the tactical player controlling every seat. A completed match tests order handling on those teams. It does not measure skill or cover every special rule. Custom rules, moves and effects may change legality or break an estimate. Hidden restrictions can require a new choice. If the panel pauses, review the latest request and play manually. A spectator, replay or unknown format has no supported player connection.

## Local practice and benchmarks

Pick a format in [Local practice](mac.md) or pass its ID to `--format`. The runner, the computer opponent and selected-tab control share a player interface. [Mode tests](../test/modes.test.ts) replay the same player observations through all three paths in every supported format. They compare tactical choices with fixed randomness. A clock-based search can choose different moves on repeated runs.

| Format ID | Available strategy |
| --- | --- |
| `gen9randombattle` | Tactical, inference, [search](search.md), [policy or guided search](learning.md) |
| `gen9ou` | Tactical previews, then Tactical, search, [OU policy or guided search](ou-learning.md) |
| `gen9championsou` | Tactical previews (Champions OU lead priors + Level 50), then Tactical, search, [Champions OU policy or guided search](champions-ou.md) |
| `gen9championsrandombattle` | Tactical with Champions rules |
| `gen1randombattle` through `gen8randombattle` | Tactical using each generation's rules |
| `gen9randomdoublesbattle` and `gen9championsrandomdoublesbattle` | Tactical with joint commands and targets |

See [the format comparisons](../benchmarks/stage-6/) for measured results. Showdown resolves each game. The decision code approximates unknown sets, move order and effects. Doubles evaluates two commands together and considers speed control, spread attacks, redirection and protection. Its one-turn reply model can miss switches and defensive lines. Gen 1 has its own set table, critical hits, freeze and screen logic. Most older generations have fewer dedicated estimates. Other rulesets, console games and third-party clients have no adapter.

## Try two formats

After `npm ci && npm run build`, the first command needs no Rust build. Search requires [the engine toolchain](search.md). Use a new results directory each time.

```sh
npm run benchmark -- --format gen9randomdoublesbattle --a tactical --b damage --pairs 5 --out runs/doubles
npm run engine:build
npm run benchmark -- --format gen9ou --a search --b tactical --pairs 5 --out runs/ou --current
```

## What the OU benchmark measures

The referee draws two lineups from Showdown's OU Battle Factory pool and validates both under Gen 9 OU rules. It rejects invalid sets, repeats validation after packing and unpacking, and keeps the accepted lineup for both games of a pair. Each player controls both teams once. `testFixture` maps a seed to one of 16,384 pairs, so use disjoint ranges **modulo 16,384** for independent tests. A separate 512 indices are available for development. The pool can generate the same individual sets in several lineups.

At preview, the player compares its six leads with the six revealed species. The [lead scorer](../src/tactics/lead.ts) uses the chance that an opponent usually leads with a given species. The estimates come from the November 2026 [usage](https://www.smogon.com/stats/2026-11/chaos/gen9ou-1695.json) and [lead](https://www.smogon.com/stats/2026-11/leads/gen9ou-1695.txt) tables at the 1695 cutoff. The reduced profile covers 194 species. Usage informs predictions. The Showdown validator decides which teams are legal.

The `policy`, `hybrid`, `search` and `search-reference` players route preview to the same lead selector. An explicit worker command must support Gen 9 OU. Sending a team order straight to the battle worker is an error.

After preview, search draws complete sets for the visible roster. Its [OU table](../models/ou.json.gz) comes from an independent stream of 125,000 valid generated teams. We rejected 42,687 candidates. The table contains 592 distinct sets for 55 species, including natures, moves, items, abilities, Tera types, EVs and IVs. This is a narrow pool. It does not cover every legal OU strategy or the full distribution of human-built teams.

The app can give one seat the winning lineup from the [team tournament](../benchmarks/stage-6/#does-choosing-a-team-help-in-ou). Standard benchmarks never force that lineup. The lead model and team choices were evaluated separately.

See [OU opponent sets and independent test teams](ou-coverage.md) for the extended coverage, current bans and the mixed-team stress test. See [Champions OU support](champions-ou.md) for `gen9championsou` details and the search/training roadmap.

## Keeping rules and estimates current

Run `npm run check:data` after building. It compares the [installed revision](../package.json) with Showdown's default branch, scans for a newer generation, checks the 13 rulesets and looks for the latest month with both OU files. A changed simulator input, a newer complete month, a changed format or a failed connection stops verification. The [daily workflow](../.github/workflows/battles.yml) runs this check too. `--current` on a benchmark verifies the chosen ruleset before play and checks the usage tables for OU. Without this flag the result records an offline pin.

When the commits differ, the checker requests the [Git trees](https://docs.github.com/en/rest/git/trees#get-a-tree) at the two exact revisions. It compares the object IDs and modes for every file and directory in `showdownInputs`, the same list used to install the simulator. A change anywhere below `data`, `sim` or `lib` changes the corresponding tree ID. A change confined to a chat plugin can leave all the inputs identical. An incomplete response or missing entry blocks verification. The check reports both the installed and upstream revisions and never downloads code for execution. All decisions run on the installed version.

Use `npm run mac:build -- --current` to include the time of a successful check. The app displays the Showdown revision, OU month and check date in UTC. After 24 hours it indicates that a recheck is due. A build without a complete record says **Offline pin**. The local session never checks the network or changes mechanics during a game.

On a new branch, review upstream changes, update the revision and archive digest, and run `npm ci`. Regenerate affected data and review diffs. For the OU usage tables, update both source digests and the month in [the profile builder](../scripts/ou-profile.mjs) first. These commands rebuild tables in the checkout.

```sh
node scripts/ou-profile.mjs
node scripts/sample-sets.mjs 125000 models/ou.json.gz gen9ou
node scripts/sample-sets.mjs 500000 models/sets.json.gz
node scripts/rby-sets.mjs models/gen1.json
npm test
npm run check:data
npm run engine:build
npm run engine:test
```

Recheck player-view isolation, representative mechanics, the saved match suite and any learned models before using the new data. Preserve the previous revision for older replays. A new format needs an entry in [the supported list](../src/formats.ts), request and replay tests, and an independent comparison before it is offered for play.
