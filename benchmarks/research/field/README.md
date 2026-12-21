# Playing unfamiliar lineups in Gen 9 OU

This local test asks whether gains transfer to teams outside the training rosters. Each 1,000-pair test uses **2,000 distinct groups of six species**. Each player takes each seat on the same seed. Styles are labels for postgame analysis and are unavailable to both players. No general-archive roster in this split can be used for training, tuning or opponent sampling.

### Where the teams came from

We used the [May 2026 general ladder archive](https://huggingface.co/datasets/jakegrigsby/metamon-teams/tree/bff785c80a06273faee1c675d368948f5dd65d44/gl_05_26) and the [Metamon team reconstruction method](https://github.com/UT-Austin-RPL/metamon#team-datasets). Some sets are inferred. Passing the current rules cannot confirm what an original player used. The archive is historical. All benchmark games run locally on the pinned rules.

The [preparation script](../../../scripts/ou-unseen.mjs) removed nicknames and validated 139,539 six-member teams. It rejected 45,825 that shared a roster with any of the original factory training or development pools or the high-ladder splits. A roster is the sorted list of six Pokédex numbers. All forms sharing a number count as the same species. Among the remaining teams it chose the lowest SHA-256 of the legal export per roster, removing 47,985 repeats. This yielded 45,729 distinct rosters. Moves, sets and smaller cores can still overlap.

We classified teams before sampling. Weather and terrain setters get priority, followed by a check for defensive EVs and recovery, then attacking investment and setup. Balance is the residual group. These approximate categories reflect team composition. They cannot predict a player’s behavior. The test deliberately oversamples uncommon styles. It does not estimate a ladder average.

| Team group | Available rosters | Per block |
| --- | ---: | ---: |
| Balance | 16,561 | 493 |
| Offense | 15,247 | 493 |
| Stall | 648 | 81 |
| Weather | 9,745 | 492 |
| Terrain | 3,528 | 441 |
| **Total** | **45,729** | **2,000** |

[Allocation](../../../src/field.ts) shuffles rosters deterministically within each group and mixes them into eight disjoint blocks. Each receives the same quotas, spreading shortfalls across larger groups. The [manifest](manifest.json) records all 15 possible group pairings per block, the exact digests and 617 species or forms. Loading a changed dataset, wrapping around a seed range or resuming with changed rules fails.

### Registered use

The first seven blocks are fresh for player comparisons. Their starts are 96000000 through 96006000 in steps of 1000. Block eight is for development only. Seed 96007999 was used to test the fixture loader with identical players at 32 simulations. Avoid reusing a block as independent evidence. The primary comparisons on the [registered synthetic draws](../screen.json) and their confirmation are separate. A field run checks robustness across less familiar rosters.

For each subgroup, compare the candidate's score using those teams to the reference's score on those same teams. The score when **facing** the group is from the candidate's perspective, so the reference's score when using it is one minus that value. Both observations from a matchup remain together when computing the 10,000 bootstrap resamples. Uncertainty is wider for small groups, especially stall. These are exploratory breakdowns. The five estimates are correlated and cannot be counted as independent wins.

### Reproduce locally

Use Node and Python 3.11 or newer, the pinned Showdown build, and the original [factory files](../../../docs/ou-learning.md) and [high-ladder splits](https://github.com/GavinCouch/pokemon-battle-bot/tree/6ea7d22/benchmarks/stage-6/ou/variety). Download the pinned general Gen 9 OU archive from the dataset link. Place it in `runs/general.tar.gz`. The reader verifies the compressed archive before consuming regular team entries without extracting them to disk. The two preparation commands require a fresh output directory.

```sh
npm ci
npm test
node scripts/ou-unseen.mjs runs/general.tar.gz runs/ou-train.json.gz runs/ou-dev.json.gz runs/ou-variety
node scripts/select-field.mjs
cmp runs/archetypes/manifest.json benchmarks/research/field/manifest.json
```

Use `--format gen9ou --ou-teams field --pairs 1000` with the registered seed and both player commands from the comparison. Run `node dist/src/field-report.js runs/<run-name>` to verify the score against the archived pairs and compute the breakdown. All evaluations use the simulator locally. The team archive is unnecessary for the extension.
