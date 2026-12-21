# Can an evolved OU team survive its worst matchups?

The [previous selection](../../../models/evolution.json) has four Fighting weaknesses, three Ground weaknesses and four Fairy weaknesses. Its ordinary typing and abilities give it few safe switches. The successor has to carry a resistance or immunity to each of the three attacking types before spending Tera, even after losing an Air Balloon. That filter alone cannot account for coverage moves, status or damage rolls.

The [search](../../../scripts/evolve-ou.mjs) uses the same player for every roster. It evolves 64 legal candidates for 12 generations. One quarter survive each generation. Children inherit full sets and can draw replacements from usage data. We occasionally start from the parent roster. Showdown validates the team and its packed representation. Candidates with the same six species compete for one slot within a generation.

Half the opponents in each round have attacks of all three target types. We count same-type attacks with listed power of at least 60, excluding status, fixed damage, one-hit KO and certain variable-type moves. The [labeler](../../../src/counterplay.ts) is an offline approximation. It does not label opposing sets for either player. The ranking takes 75% of the weaker group's score and 25% of the stronger one.

## Development

We scheduled 61,440 native screening games. Four reached the turn limit. The 22 finalists and the parent each faced the same 320 development teams in both seats, adding 14,720 games with no cuts. The [validation results](validation-scores.json) selected a team with Rillaboom and Gholdengo.

| Roster | Challenging opponents | Ordinary opponents | Combined |
| --- | ---: | ---: | ---: |
| Previous selection | 54.06% | 70.31% | 398–242 |
| [New selection](../../../models/counterplay.json) | 76.25% | 75.63% | 486–154 |

These results chose the winner. They cannot establish an improvement on unseen battles.

## Frozen local test

The [plan](fixtures.json) records the engine arguments, files and two seed blocks. Each arm keeps its team in both seats with the same pilot, eight samples and a 50 ms soft target. The opponent and seed are fixed across arms. The [draw audit](draws.json) found no exact opponent set overlap with the 20,762 unique source teams. Species combinations do recur. The score difference uses a paired bootstrap with all four games for each opponent resampled together. Release would require positive intervals on both blocks and a separate regression review.

To train locally after preparing the [evolution branch](https://github.com/GavinCouch/pokemon-battle-bot/tree/93fe27e) dependencies, use the pinned OU training and development pools. Freeze a new model in a separate checkout without an existing `models/counterplay.json`. The freeze step refuses to overwrite a selection.

```sh
npm run build
node scripts/evolve-ou.mjs engine/target/release/selfplay runs/ou-train.json.gz runs/ou-dev.json.gz runs/counterplay 64 12 40 320 3 counterplay
node scripts/freeze-evolution.mjs runs/counterplay
node --test dist/test/counterplay*.test.js dist/test/evolution.test.js
```

For each pool `evolved` and `counterplay` use `--a search --b search-reference` and supply the same JSON array from `fixtures.json` to both command arguments. Place the binary at the registered relative path. Use `--format gen9ou --ou-teams POOL --pairs 1000 --workers 2 --budget 50 --seed 97600000 --trace --keep all` and separate output directories. Run `node scripts/team-effect.mjs runs/defense-evolved runs/defense-counterplay` after replay verification. Repeat with the second seed block and new directories. Only the local referee has the opponent's team.
