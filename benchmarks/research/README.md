# Gen 9 OU experiments

**Pokerus head-to-head result is unverified.** The [author's report](https://www.smogon.com/forums/threads/pokerus-selfplay-teambuilder-bot-reached-1-on-gen9-ou-ladder.3790884/) describes a private bot. We have no authorized executable or checkpoint to play locally. The [published-team trial](https://github.com/GavinCouch/pokemon-battle-bot/blob/a4bc3fd/docs/research/published-teams.md) puts our player and Foul Play on both sides of those lineups. Their results measure those two players and do not establish performance against Pokerus.

## Experiments under review

Each playing change stays on its own branch until supported in local Showdown. This table links to the source, model and reproduction notes. The first block compares each candidate to [main at a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85). A row here does not imply a release or a win.

| Question | Experimental branch | First seed |
| --- | --- | ---: |
| Can attention over legal actions improve the policy and value predictions? | [OU transformer](https://github.com/GavinCouch/pokemon-battle-bot/blob/adaeb0b/docs/research/search/transformer.md) | 92001000 |
| Does a policy-guided search rule improve simultaneous decisions? | [Neural PUCT](https://github.com/GavinCouch/pokemon-battle-bot/blob/c304721/docs/research/search/puct.md) | 92002000 |
| When does varying our choice make us harder to exploit? | [Regret matching](https://github.com/GavinCouch/pokemon-battle-bot/blob/f510cde/docs/research/search/regret.md) | 92003000 |
| Can indistinguishable hidden teams share search statistics? | [Information sets](https://github.com/GavinCouch/pokemon-battle-bot/blob/4d188f3/docs/research/search/information.md) | 92004000 |
| Can the opponent's earlier choices predict their next one? | [Opponent behavior](https://github.com/GavinCouch/pokemon-battle-bot/blob/713f1e6/docs/research/search/behavior.md) | 92005000 |
| Does further training against older policies and diverse rosters help? | [Population self-play](https://github.com/GavinCouch/pokemon-battle-bot/blob/f1eaf26/docs/research/search/population.md) | 92006000 |
| Can the player solve close guessing games across hidden sets? | [Counterfactual regret](https://github.com/GavinCouch/pokemon-battle-bot/blob/4e97f2d/docs/research/search/counterfactual.md) | 92007000 |
| Does a small, sampled game improve the last matchup? | [Endgame solver](https://github.com/GavinCouch/pokemon-battle-bot/blob/b86d699/docs/research/search/endgames.md) | 92008000 |
| Does a new roster help an unchanged player? | [Team evolution](https://github.com/GavinCouch/pokemon-battle-bot/blob/93fe27e/docs/research/evolution.md) | 92009000 |
| Can we forecast the next state directly from an action? | [Latent dynamics](https://github.com/GavinCouch/pokemon-battle-bot/blob/a12486e/docs/research/search/dynamics.md) | 92010000 |
| Does focusing on likely replies help with limited time? | [Opponent exploration](../stage-6/ou/guidance/) | 92011000 |
| Does training with additional teams generalize? | [Diverse teams](https://github.com/GavinCouch/pokemon-battle-bot/blob/58d6474/docs/research/search/variety.md) | 92012000 |
| Is it worth using Tera against the same simulated reply? | [Tera timing](https://github.com/GavinCouch/pokemon-battle-bot/blob/4b7f815/docs/research/search/tera.md) | 92013000 |
| Can unusual EV investments explain the observed damage or speed? | [Spread inference](https://github.com/GavinCouch/pokemon-battle-bot/blob/39daf8f/docs/research/search/spreads.md) | 92014000 |

### Further player comparisons

These four [registered trials](extra.json) use the same reference files, eight sampled teams and soft 50 ms allowance. Each candidate starts a separate 1,000-pair block. This keeps exploratory models separate from their predecessors. Use `extra.json` and `extra-draws.json` in the review commands for these candidates.

| Question | Branch and evidence | First seed |
| --- | --- | ---: |
| Should an outcome model decide whether to spend Tera on the same move? | [Paired interventions](https://github.com/GavinCouch/pokemon-battle-bot/blob/51dd7df/docs/research/paired-tera.md) | 92015000 |
| Can a small learned policy improve action selection below the root? | [Continuation policy](https://github.com/GavinCouch/pokemon-battle-bot/tree/96c02d7/benchmarks/stage-6/ou/continuation) | 92016000 |
| Does the final model trained on a wider set of teams improve on the released player? | [1,500 updates](https://github.com/GavinCouch/pokemon-battle-bot/blob/6ea7d22/docs/research/search/variety.md) | 92017000 |
| Does uneven exposure to simulated replies affect the choice? | [Adjustment for opposing actions](https://github.com/GavinCouch/pokemon-battle-bot/blob/e316611/docs/research/search/response.md) | 92018000 |

The [joint audit](extra-all-draws.json) regenerated all 18,000 matchups from both manifests without reading any scores. There were no repeated draws. Across 35,000 sampled team slots, no full team appeared in the three source archives. The base species alone matched in 1,040 slots. A separate [transfer test](https://github.com/GavinCouch/pokemon-battle-bot/tree/228a3ed/benchmarks/research/field) reserves groups of six species absent from the original factory splits and all three high-ladder splits.

The [four-block audit](extra-draws.json) found 4,000 distinct matchups and zero exact six-member team matches with the three source pools. Considering only the six base species, 225 of the 8,000 team slots have a match. These teams can therefore test novel sets on familiar rosters.

### New rollout, evaluation and league tests

The [rollout and evaluator trials](follow-on.json) and [league trial](league-trial.json) each change one component against the same reference. These registrations use the reference files at a166b85. The intervening merges changed verification tools, tests and documentation only. Both players have one CPU thread and a soft target of 50 ms per decision.

| Question | Candidate | First seed |
| --- | --- | ---: |
| Does drawing a common reply and random stream help compare the first alternatives? | [Paired root rollouts](https://github.com/GavinCouch/pokemon-battle-bot/blob/872506d/docs/research/search/paired.md) | 92019000 |
| Does an evaluator trained on 2,738,211 OU positions help search? | [OU evaluator](https://github.com/GavinCouch/pokemon-battle-bot/blob/5f03b5d/docs/research/search/evaluator.md) | 92020000 |
| Does the actor after 523,878 completed league games improve on the packaged actor? | [League training](https://github.com/GavinCouch/pokemon-battle-bot/blob/787a42e/docs/research/league.md) | 92021000 |

In the [two new player draws](follow-on-draws.json) and [league draw](league-trial-draws.json), zero out of 6,000 team slots had a complete team match with any of the three original source pools. In 191 slots the same six base species appeared together. A separate league comparison against its own parent starts at 94100000. This isolates the additional training from the initial actor selection.

### Do the matchups overlap training?

An [offline audit](screen-draws.json) rebuilt 14,000 distinct draws without reading battle scores. The 13 player comparisons use 26,000 team slots. The two arms of the team comparison reuse 1,000 opponents by design. Their two fixed candidate teams are excluded from this check.

Across those 27,000 sampled slots, **zero** teams matched any of the 20,762 distinct sets of six in the three source pools. We ignored team and move order, and compared species, ability, item, level, nature, Tera type, moves, EVs and IVs. In 815 slots the six Pokédex numbers had appeared together in a source pool. This test measures generalization to new teams in familiar formats. It does not require six previously unseen species or account for every input to the metagame statistics.

### Training scale at the first comparison

| OU run | Frozen update | Training games including cuts | Turn cuts |
| --- | ---: | ---: | ---: |
| [Initial OU training](original-ou.jsonl) | 2,100 | 1,076,407 | 314 |
| [Additional team variety](https://github.com/GavinCouch/pokemon-battle-bot/blob/58d6474/benchmarks/research/diverse/training.jsonl) | 500 | 144,905 | 151 |
| [Transformer](https://github.com/GavinCouch/pokemon-battle-bot/blob/adaeb0b/benchmarks/research/transformer/training.jsonl) | 500 | 95,892 | 28 |
| [Population](https://github.com/GavinCouch/pokemon-battle-bot/blob/f1eaf26/benchmarks/research/population/training.jsonl) | 500 | 75,507 | 93 |
| [Dynamics](https://github.com/GavinCouch/pokemon-battle-bot/blob/a12486e/benchmarks/research/dynamics/progress.jsonl) | 500 | 21,020 | 4 |

These checkpoints account for **1,413,731 training games including 590 turn cuts** across five runs. Each row includes only new games. The shared parent counts once. No single model saw all these games. This total excludes validation, other formats, value-only data collection, team selection and all final benchmarks. The 100 million game target is still a scaling goal. Additional training after freezing a candidate cannot alter its comparison.

The published checkpoints have different training histories. For example, the population run starts at update 2,100 of the original run. A win by a checkpoint supports that player. Attributing its gain to a particular architecture or curriculum also requires matching the parent, number of updates and data distribution in a controlled experiment.

## How we decide

1. **Keep the referee local.** Use the installed Showdown simulator with a private request for each side. Sample future states from player observations. The search never reads the referee's unrevealed team. [Data verification](freshness.json) compared the installed Gen 9 rules and simulator inputs with upstream and checked the November 2026 Smogon tables. A null `checkedAt` in a run means that it used the local pin without repeating the upstream check at launch.
2. **Hold the comparison fixed.** The [first manifest](screen.json) records executable and weight digests, tested settings and start times. The local paths identify files on the test machine. Use each branch's instructions for equivalent paths on another Mac. The runner recorded a settings checksum when each run began. We checked each checksum against the manifest before evaluating results.
3. **Use equal allowances.** Each player gets one CPU thread, eight possible opposing teams and a soft 50 ms target per decision in the first block. The tests share an Apple M5 Pro with other local workloads. Machine load affects the actual time and number of simulations. Report median, 95th percentile, overruns and fallbacks. Fixed simulation counts and longer clocks are separate checks.
4. **Compare like with like.** Each seed gives a fresh team pair and two games with seats swapped. The primary metric is the average candidate score with draws worth half. For team evolution the same pilot plays both teams. The original and evolved lineups face the same 1,000 opponents in both seats, so resample groups of four games for their score difference.
5. **Treat uncertainty explicitly.** Resample whole independent matchups 10,000 times for a paired 95% interval. A positive player result requires its lower bound to exceed 50%. The equivalent requirement for a team difference is a lower bound above zero. The intervals are per comparison. Screening many variants can produce a false positive. Keep inconclusive and negative results on their experimental branches.
6. **Verify before release.** Require an independently positive repeat on fresh seeds with the same player files and allowances. Review all corrections, timeouts, fallback use, replay checks and the results against other team distributions and opponents. Test the candidate again against the integrated player whenever another change affects it. A status of `eligibleForReview` never publishes code or changes a default.

### Are gains consistent?

The [stability check](../../src/stability.ts) reports player score minus 0.5 in each seat. For the team experiment, it reports the evolved team's score minus the selected team's score on the same opponent and seed. Ten consecutive groups of seeds show the score difference in each group and the remaining difference when that group is removed. The groups are descriptive. A single group cannot establish an improvement.

For an additional diagnostic, swap the sign of each matchup’s entire difference independently and compute the probability of an absolute total at least as large as observed. This preserves the two-seat grouping and allows ties. The dynamic program computes the distribution under exchangeable labels. The two-sided result is per comparison, with no adjustment for testing multiple candidates. The primary check still uses the paired interval and independent replication.

### What did each player actually search?

Run `node scripts/audit.mjs runs/trial --planning` on a complete archived comparison. The optional [diagnostics](../../src/research-trace.ts) write `planning.json` while verifying the existing replays. They run outside the player process. The archived choices have already been made.

- `simulations`, `worlds` and `maximumDepth` give the 5th, 50th and 95th percentiles per searched decision. `terminalFraction` counts simulations that reached a result.
- `tera` counts paired probes with and without Tera against the same reply. `meanSimulatedGainWhenSelected` describes only positions where the player chose the probed Tera move. This selected subset cannot establish a win-rate gain.
- `cfr` and `endgame` count reported solver decisions. A strategy is marked mixed if no action has at least 95% probability. `observedFraction` measures how many cells in the reduced payoff tables came from search. `gap` is the solver's reported uncertainty within the sampled game.
- `replies` compares exploration frequencies with the other player's recorded choice at the same simultaneous decision. It excludes preview, waiting, replacement and all games with corrected orders. This exclusion affects only reply diagnostics. All of those games still count in win rates. `covered` counts requests with reported reply visits. `brier` is the average sum of squared errors over ordinary moves, Tera moves and switches. These search frequencies include exploratory choices. Do not interpret them as calibrated probabilities.
- For actual attacking or utility moves in covered decisions, `top1` and `top3` count matches to the recorded move by name regardless of Tera. Use `rankedMoves` as the denominator. A recorded list omitting the chosen move counts as a miss. Earlier binaries that did not report move names contribute to category counts only. Both ranking counts are null if no list was available. Ties for the most visited category follow the order in `labels`.

### Did the decision change?

Use [compare-choices](../../scripts/compare-choices.mjs) to replay a common set of player views through two local binaries. Specify trusted commands explicitly. The tool follows the original replay after a disagreement so later decisions still have the same history, private observation and legal options. It verifies both outputs against that request. The two players share a private decision seed, simulation target and number of hidden teams. A disagreement shows sensitivity to the change. It does not tell us which choice was better.

The [comparison table and archived orders](choices/) cover the first 64 pairs of the [fixed-work comparison](https://github.com/GavinCouch/pokemon-battle-bot/tree/stage-6-ou-reply-tests/benchmarks/stage-6/ou/guidance) beginning at seed 83202048. Run from the project root after building both workers. Check that identical commands give zero differences before comparing variants.

```sh
node scripts/compare-choices.mjs benchmarks/research/choices/positions.jsonl 64 \
  '["engine/target/release/hybrid","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--focus-replies"]' \
  '["engine/target/release/hybrid","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' 1024 8
```

`changed` counts different submitted orders among `meaningful` decisions with multiple legal choices. `teraOnly` counts toggles of Tera for the same move. `toSwitch`, `fromSwitch`, `changedSwitch` and `changedMove` account for the other differences relative to the second command. `toTera` and `fromTera` also include changes to another move or switch and overlap those columns. The history digest and baseline choice digest should match across all variants.

### Reproduce the checks

Run `npm test`. For a complete trial, run the benchmark and the three replay checks on the corresponding branch. Save `run.json`, `summary.json`, `pairs.jsonl`, `audit.json`, `native.json` and `parity.json` in a directory named after the variant ID. This review command validates the historical run identity. A new rerun needs its own start record and file hashes.

```sh
node dist/src/research.js benchmarks/research/screen.json attention runs/screen
node dist/src/research.js benchmarks/research/screen.json teams runs/screen
node dist/src/research.js benchmarks/research/screen.json focus runs/screen \
  runs/confirmation.json runs/confirmation
```

Use `scripts/check-matchups.mjs` with the manifest and the exact [factory](../../docs/ou-learning.md) training and development pools plus the [additional training split](https://github.com/GavinCouch/pokemon-battle-bot/tree/3dcc490/benchmarks/stage-6/ou/variety). It regenerates the matchup identities offline without reading scores. Additional manifest arguments check for reuse across earlier blocks. Save the output alongside the manifest with the suffix `-draws.json`. For the confirmation, pass the original manifest as an additional argument.

```sh
node scripts/check-matchups.mjs benchmarks/research/screen.json \
  runs/ou-train.json.gz runs/ou-dev.json.gz runs/ou-variety/train.json.gz > runs/screen-draws.json
```

The scripts provide evidence for this local matchup distribution. They cannot rank the player against every public or private bot or give a ladder rating.
