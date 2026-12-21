# What did a single order change?

An endgame option can be relevant in only a handful of games. This diagnostic asks what happens if the two players disagree on such a turn and every other decision is left to the same continuation policy. A [full, paired comparison](../../benchmarks/research/) is still required to change the recommended player.

The [automated loss review](../../benchmarks/research/loss-review/) follows the largest estimate decline in each recorded loss. Its [offline viewer](../../benchmarks/research/loss-review/#browse-both-continuations) lets you filter decisions and compare both continuations one turn at a time.

## Selection and control

- Use both seats of each source matchup. Follow the recorded reference player, P2 in the first leg and P1 in the second. Use source games from a separate block with extended OU teams. At most one intervention is allowed per leg.
- In `last` mode, look for a simultaneous choice when the player has one Pokémon left and has observed five opposing faints after accounting for revivals. At least two actions must be legal. In `tera` mode, look for an archived decision where the chosen move and its Tera alternative were both shortlisted, within 0.035 estimated probability and the alternative had at least four visits. Only the selected player's earlier search output is used for this filter. Neither mode consults the outcome.
- Ask both workers to join the position from its current player view and public history. Use a new, identical decision seed for both. A fresh join may differ from the original player that followed the whole game. Filtered requests where both players agree advance the source replay unchanged.
- At the first disagreement, lock in the recorded opposing order after collecting both decisions. Recreate the game twice, verify an identical observation digest at the selected decision and submit each candidate order against that fixed reply. Both seats then use the same reference engine on new player streams matched between the two continuations. Their later decisions can respond to changes. Reject fallback orders and replay both branches from the start.
- Score each outcome from the selected seat, counting a tie as half. The effect is the treatment score less the reference score. An unchanged leg has zero difference and requires no branch games. The [analysis](../../src/forks.ts) averages over all source starts and resamples whole two-seat matchups 10,000 times. When no outcome changes, a zero-width interval gives no evidence of equivalence.

This design measures the effect of one changed order under the recorded reply, random stream, prefix and continuation strategy. The same RNG seed does not force the same subsequent rolls if one branch consumes extra random events. The method cannot give an overall win rate or show that an order was optimal.

## Last active pair

We found at least one eligible decision in **154 of 2,000 source games**. The endgame player examined 213 such requests. It returned a verified finite-game solution 64 times. The modified search can change its ranking even when the formal solver declines, because it allocates visits to different action pairs.

The orders differed in 44 games. Both alternatives were then played out to the finish, giving 88 continuations with 324 later orders and zero corrections. The change improved three results, worsened two and left 39 unchanged. Its estimated impact was **+0.05 percentage points per original start** with a paired 95% interval of **−0.15 to +0.25 points**. The evidence is inconclusive.

[Summary](../../benchmarks/research/decisions/point-last4k.json) · [Every original pair and changed order](../../benchmarks/research/decisions/point-last4k.jsonl) · [Starting teams and orders](../../benchmarks/research/decisions/point-last4k.orders.jsonl)

## Tera timing

The [learned Tera model](https://github.com/GavinCouch/pokemon-battle-bot/tree/51dd7df/docs/research/paired-tera.md) changed an order in 168 of 2,000 source games. In 1,267 games the filter found at least one close decision. We compared 2,506 such decisions in total. All changes kept the move and toggled Tera.

| Choice relative to the reference | Better | Worse | Unchanged |
| --- | ---: | ---: | ---: |
| Save Tera | 10 | 18 | 130 |
| Use Tera | 1 | 0 | 9 |
| **All changed decisions** | **11** | **18** | **139** |

Both branches finished at all 168 points. The 336 continuations contained 14,416 later orders and zero corrections. The effect was **−0.35 percentage points per original start**, with a paired 95% interval of **−0.90 to +0.15 points**. Most changes held Tera back, including all 18 losses relative to the reference. There were only ten changes in the other direction. This selection cannot establish a general advantage for earlier Tera.

[Summary](../../benchmarks/research/decisions/point-spend.json) · [All starts](../../benchmarks/research/decisions/point-spend.jsonl) · [Reproducible orders](../../benchmarks/research/decisions/point-spend.orders.jsonl)

## Reproduce locally

To replay all 424 continuations on this branch, install the project dependencies and prepare the pinned simulator. The [verifier](../../scripts/archive-forks.mjs) restores the common prefix, checks both first orders and compares outcomes, corrections and hashes of 43,696 endgame events and 145,515 Tera trial events. It rechecks seat order, paired counts and confidence intervals from the archived starts. It needs no training checkpoints or external players.

```sh
npm run build
node scripts/archive-forks.mjs benchmarks/research/decisions/point-last4k
node scripts/archive-forks.mjs benchmarks/research/decisions/point-spend
```

To repeat position selection, build the branch and the two native executables following [the learning guide](../learning.md). Place the saved source games, traces and summary in `runs/ou-focus1000`. See the [fixed-work OU experiment](https://github.com/GavinCouch/pokemon-battle-bot/tree/stage-6-ou-reply-tests/benchmarks/stage-6/ou/guidance) for details. The command below uses the [endgame candidate](https://github.com/GavinCouch/pokemon-battle-bot/tree/b86d699) and [reference](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) at 4,096 simulations for selection, then 512 for continuations. All commands share eight hidden-team samples and one CPU thread per worker.

```sh
npm run build
node scripts/decision-forks.mjs runs/ou-focus1000 last 1000 runs/last4k \
  '["runs/endgame","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--solve-endgame"]' \
  '["runs/reference","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  4096 512
```

For the Tera comparison use `tera` in place of `last`, a fresh output path and a selection budget of 1,024 simulations. Replace the candidate binary with the one at [51dd7df](https://github.com/GavinCouch/pokemon-battle-bot/tree/51dd7df), replacing `"--solve-endgame"` with `"--tera-value","models/research/spend.json"` from that checkout. The continuation budget remains 512.

The [driver](../../scripts/decision-forks.mjs) reads only local game files. Supply trusted worker binaries explicitly. Experiment files record command arrays and digests for comparison and are never used as executable instructions. Counts of corrected orders in each fork include the recorded prefix. Continuations and source starts are excluded from training and tournament totals.
