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

## Does the existing guidance still help on these teams?

On the first 2,000 held-out lineups the guided player won [1,199 of 2,000 games](guidance/summary.json). Its score was **59.95%**, with a paired 95% interval of **58.00–61.90%**. With seats reversed it won both games of 316 matchups, split 567 and lost both games of 117. The opponent used plain search. This measures the combined effect of guidance, including the OU actor, transferred value model, stratified sampling and opponent scoring.

We allocated both players 1,024 simulations across eight sampled teams. The guided player used more time. Median decision latency was 27.29 ms with guidance and 11.56 ms without it. The 95th percentiles were 164.63 and 72.67 ms. The reference clock of 100 ms was used for reporting. This comparison cannot establish an improvement under a common time limit.

Neither player fell back. The plain player attempted to switch while trapped in the first game of seed 88120885, then chose a legal move. We retained that game. Independent replay matched 740,918 public messages and the player-view audit checked 71,380 requests after team preview. A [separate calibration](guidance/calibration.json) trained on alternate pairs reduced Brier loss from 0.15611 to 0.15466 on 35,771 held-out decisions.

[Pairs](guidance/pairs.jsonl) · [Losses](guidance/losses.jsonl) · [Audit](guidance/audit.json) · [Replay](guidance/parity.json) · [Player-view checks](guidance/native.json)

Use the workers built at [211a973](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973) and the OU checkpoint at update 1,000. Run from this branch after rebuilding the pools.

```sh
npm run benchmark -- --format gen9ou --ou-teams variety --a search --b search-reference \
  --pairs 1000 --seed 88120000 --budget 100 --workers 1 --trace --keep all --out runs/test-guidance \
  --a-command '["engine/target/release/hybrid","--worlds","8","--nodes","1024","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["engine/target/release/search","--worlds","8","--nodes","1024"]'
node scripts/audit.mjs runs/test-guidance
node scripts/parity.mjs --replays runs/test-guidance --save
node scripts/check-native.mjs --replays runs/test-guidance --save
```

## Does the new OU policy outperform its parent with search?

On the other 2,000 lineups the [500-update actor](../../../../models/research/variety.safetensors) won 969 games and lost 1,031 to the [starting actor](../../../../models/research/parent.safetensors). The score was **48.45%**, with a paired 95% interval of **46.50–50.40%**. This did not establish an improvement. Its first-seat score was 49.00% and second-seat score 47.90%. Neither player used a fallback.

The two players used the same search, value model, eight sampled teams and 100 ms soft target. The candidate's median and 95th percentile were 112.72 and 245.40 ms. The reference took 112.54 and 242.38 ms. The same CPU ran other jobs, and both players often exceeded the target. The replay verifier reproduced 728,514 messages over 61,003 turns with one corrected order. Excluding the affected pair gave 48.45% on the remaining 999.

A [calibration check](actor/calibration.json) on 34,977 held-out positions estimated a change in Brier score of −0.00019 with a paired interval of −0.00221 to +0.00195. The interval includes no change. These are predictions recorded before fitting the slope. See the [training and reproduction commands](../../../../docs/research/search/variety.md) for the separate comparisons to the packaged policy.

[Summary](actor/summary.json) · [Pairs](actor/pairs.jsonl) · [Stability](actor/stability.json) · [Losses](actor/losses.jsonl) · [Audit](actor/audit.json) · [Replays](actor/parity.json) · [Player-view checks](actor/native.json)
