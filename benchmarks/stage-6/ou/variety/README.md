# Testing OU decisions on a wider range of teams

Most of our local Gen 9 OU training games start with Showdown's Battle Factory. The main limitation of this source is that the opponent can be drawn from a small catalog of sets. A strategy that anticipates those sets might do poorly against other builds.

We created another test from the [Metamon May 2026 high-ladder team collection](https://huggingface.co/datasets/jakegrigsby/metamon-teams/tree/bff785c80a06273faee1c675d368948f5dd65d44/hl_05_26). [Metamon's authors](https://github.com/UT-Austin-RPL/metamon#team-datasets) explain how they fill in unrevealed information using usage statistics. The teams are reconstructions. Validation establishes legality under the pinned Showdown rules. It cannot establish which items, moves or spreads the original players used.

We validated all 43,764 entries. We removed nicknames and excluded the 110 entries whose six base species occurred together in the original OU training or development pools. For each unordered roster of six species we kept a single legal build, choosing the lowest SHA-256 of the team's export. This removed another 35,276 entries. We shuffled the remaining 8,378 rosters deterministically using a hash of the roster and a fixed seed. [Counts and hashes](pools.json) describe every split.

| Split | Unique teams | Species and forms | Use |
| --- | ---: | ---: | --- |
| Training | 2,330 | 319 | Additional self-play |
| Development | 2,048 | 307 | Compare candidates and choose checkpoints |
| Test | 4,000 | 361 | Two blocks of 1,000 local Showdown pairs with seats exchanged |

A single species, move combination, individual set or five-member core may occur in multiple splits. Equal weight per unique roster also changes the frequency of popular teams. This test measures ability to play many lineups. It cannot estimate ladder rating, strength against human players or raw win probability in a random online match.

## Rebuild offline

Use Python 3.11 or later, Node, and the [original OU training and development pools](../../../../docs/ou-learning.md#separate-the-data). Place a local copy of `hl_05_26/gen9ou.tar.gz` from the pinned dataset under `runs/`. The reader verifies the archive against SHA-256 `160111d92244cb729f17c06cd860a8a31bbe7e62928ab1b4bff71d7f2b7d2607` and reads the allowed team entries without extracting the archive. We publish the split procedure, aggregate counts and checksums. The source teams stay out of the repo and Mac package.

```sh
npm run build
node scripts/ou-variety.mjs runs/gen9ou.tar.gz runs/ou-train.json.gz runs/ou-dev.json.gz
node scripts/check-ou-variety.mjs
```

The final check imports every team again, validates the packed representation, compares all roster keys and confirms that the referee receives the same test teams. The match seed selects two consecutive teams at offset `2 * (seed % 2000)`. A change of seed by 2,000 repeats both rosters. Seeds 88120000–88120999 use the first half, and 88121000–88121999 use the second. The runner rejects more than 2,000 pairs in one comparison, includes the test digest in its resume check and records the team indices in each replay. Only the referee receives the indices.

For a small local run with the installed models, build the [native workers](../../../../docs/learning.md) and use the following commands. Use independent seeds and teams when comparing new candidates.

```sh
npm run benchmark -- --format gen9ou --ou-teams variety --a hybrid --b search \
  --pairs 2 --seed 88120000 --budget 100 --trace --keep all --out runs/variety-example
node scripts/audit.mjs runs/variety-example
node scripts/parity.mjs --replays runs/variety-example
node scripts/check-native.mjs --replays runs/variety-example
```
