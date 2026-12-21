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

### Focused replies on unfamiliar teams

The candidate won **1,155**, lost **844** and drew **one** in the first block, a score of **57.775%** [55.90%, 59.60%]. The two [100 ms players](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85/engine) used the same Gen 9 OU policy, leaf network, eight sampled teams and reply weight of 0.72. Only the candidate used `--focus-replies`. It can revisit a likely opposing action before trying all possible replies. The candidate scored 57.90% in the first seat and 57.65% in the second.

| Group | Teams | Focused score using these teams | Reference score on the same teams | Difference in points, paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| Balance | 493 | 59.33% | 39.55% | +19.78 [13.60, 25.98] |
| Offense | 493 | 58.82% | 46.25% | +12.58 [6.85, 18.24] |
| Stall | 81 | 69.14% | 45.06% | +24.07 [12.35, 36.25] |
| Weather | 492 | 57.32% | 40.45% | +16.87 [11.16, 22.51] |
| Terrain | 441 | 53.29% | 42.18% | +11.11 [4.79, 17.34] |

The [simulator](focus/parity.json) reproduced 759,865 public events, including a corrected choice. Keeping the 999 pairs without that correction gave a score of 57.78%. Neither player required a fallback. The [private-view check](focus/native.json) covered 72,795 requests after preview. Both players shared the M5 Pro with other experiments and often exceeded the target. Median times were 111.99 and 111.82 ms. The 95th percentiles were 232.47 and 230.29 ms.

[Summary](focus/summary.json) · [Paired results](focus/pairs.jsonl) · [Seat labels](focus/styles.jsonl) · [Group statistics](focus/groups.json) · [Stability](focus/stability.json) · [Audit](focus/audit.json) · [Losses](focus/losses.jsonl)

[The regression test](../../../test/field-results.test.ts) checks that team group counts agree with the original manifest and recomputes all group estimates and bounds. Only the two labels and seed per matchup are needed alongside the paired outcomes. Regenerating the labels from the full field requires the original archive.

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

After building the reference engine, run from the project root. Each game has one search thread per player. Two games may run concurrently.

```sh
npm run benchmark -- --format gen9ou --ou-teams field --pairs 1000 --workers 2 --budget 100 \
  --a search --b search-reference --seed 96000000 --keep all --trace --out runs/field-focus \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--focus-replies"]' \
  --b-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node dist/src/field-report.js runs/field-focus
node --test dist/test/field-results.test.js
```
