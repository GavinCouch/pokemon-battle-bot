# Can high-rated replays teach Gen 9 OU decisions?

The replay model predicts unfamiliar players' actions better than a species-frequency model. Its first three head-to-head comparisons with guided search all include even. Keep the shipped policy, search settings, website companion and Mac installer unchanged.

The [probability calibration study](ou-forecast.md) tests whether the forecaster can distinguish a repeat from an unfamiliar move and anticipate switches and Tera.

The [controlled opening study](ou-openings.md) asks a different question. We fixed the opponent's simultaneous reply and tested the recorded and guided choices from the same legal position. The estimated score difference was close to zero.

## Correction to the replay labels

A faster Encore can change a move after both players have committed. A spectator then sees the forced move. The new reader drops that label when Encore starts before the affected player acts. It keeps the other player's order, moves already executed, and moves after a failed Encore. Rebuild the native label reader and use a new output directory. The corpus seal now requires `ou-public-rows-v2`.

Reprocessing the training and validation folds removed 166 and 16 decisions respectively. All remaining labels and public features matched the first extraction. The same model configuration trained on 78,769 corrected decisions. On 8,448 corrected validation decisions in 144 games, the original checkpoint scored 1.93480 nats of joint loss and the new one scored 1.93652. The paired difference was +0.00172 [−0.01100, +0.01472] over 10,000 game resamples. This is a data correction with no demonstrated gain in accuracy. We did not reopen the human test set or change the default player.

The original filtering, prediction and battle results below preserve the [initial study at commit 03c1372](https://github.com/GavinCouch/pokemon-battle-bot/tree/03c1372862dbbee594034fed8ae9f744203b71a1). Its labels can include moves forced by a faster Encore. Use that revision for the original figures. Before making a new prediction claim, reserve a fresh player-, team- and time-disjoint evaluation.

### A heal can target the bench

In a local practice replay, Pawmot used Revival Blessing on turn 20. The observer gave Pelipper’s healing to Pawmot. On turn 21 it counted three survivors where the simulator had four. Pelipper’s next switch corrected that count, but the wrong HP for Pawmot persisted through turn 25.

The observer now matches a public bench heal to a unique fainted reserve, tracking the display name only within that battle. Changing display names consistently leaves the model inputs unchanged. If the recipient is ambiguous the forecast is unavailable. The human replay reader already rejected Revival Blessing. It now also rejects a bench heal before removing its target, even when the initiating move is absent.

Across 310 local practice games the repair changed the five affected turns. The other 309 games stayed identical. Replaying all 30,598 orders reproduced 149,154 public events. The two private channels, reduced to public features, matched the spectator in 26,530 comparisons. A separate check on 4,608 ordinary local training and validation games found no change in 184,237 turn snapshots. All were existing records. These checks add no games to the league and do not estimate playing strength.

## How much should we filter by rating?

A [follow-up experiment](ou-exposure.md) adjusts for how often the model sees each decision and tests a lineup-diverse selection at the same game count.

Use the full set of qualifying 1800+ games for this opponent forecast. In 21 new fits with the corrected Encore labels, raising the floor to 1900 for both players increased prediction error even on the 1900+ validation subset. Validation had only 12 such games. Only 13 training games had both pregame ratings at least 2000, too few to isolate that cohort reliably.

We used the same model and optimizer schedule for each filter. Three fixed initializations each received 1,600 batches of 768 decisions. The training examples came from distinct public positions in the original training fold, with repeated exposure during optimization. The player, lineup and time exclusions stayed fixed. No final test positions entered this experiment.

The table reports joint negative log likelihood in nats. Lower is better. Each of 144 validation games has equal weight. We averaged over initializations before resampling the games 10,000 times. The intervals describe development comparisons. They do not cover every source of training variability or adjust for multiple comparisons.

| Training filter | Games per fit | Decisions available | Validation loss | Change vs full cohort, paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| Both players 1800+ | 1,415 | 78,769 | 1.9955 | Reference |
| Six knockouts on the losing side | 621 | 34,381 | 2.1143 | +0.1188 [0.1021, 0.1360] |
| Acting player 1900+ | 726 | 28,394 | 2.2391 | +0.2436 [0.2117, 0.2787] |
| Both players 1900+ | 255 | 14,966 | 2.7526 | +0.7571 [0.6862, 0.8341] |
| Random 255 qualifying games | 255 | 13,588–14,826 | 2.6732 | +0.6777 [0.6329, 0.7257] |
| Extra weight for high ratings and complete finishes | 1,415 | 78,769 | 2.0035 | +0.0080 [0.0031, 0.0129] |
| Last quarter of updates on both-1900+ games | 1,415 | 78,769 | 2.0450 | +0.0495 [0.0413, 0.0577] |

**Overfitting was visible early.** Within the both-1900+ condition, the average training probe loss per decision fell from 1.907 at update 100 to 1.005 at update 1,600. Validation loss per decision rose from 2.269 to 2.604. The full cohort improved from 2.108 to 1.947 over the same updates. These learning curves weight individual decisions, so they differ from the game averages in the table. The random control matches the number of games only. Its sample varies by seed. Neither the sample nor the extra epochs isolate a causal effect of rating.

On the 12 validation games with both players 1900+, loss averaged 1.862 for the broad model and 2.413 for the narrower one. The overall joint Brier score also favored the broad model, 0.751 versus 0.872. Ratings never enter the features. The forecast estimates what players might choose. No playing-strength gain follows from these results.

[Aggregate measurements and settings](ou-replay-controls.json) include the three seeds, learning curves and matched comparisons. To reproduce them, run the commands under [Reproduce offline](#reproduce-offline) through vocabulary generation, then use a fresh output directory.

```sh
python3 learning/expert_controls.py prepare "$STUDY/data/rows.bin" "$STUDY/development.bin"
python3 learning/expert_controls.py fit "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/controls" --device mps
```

The preparation step checks the original seal, removes the final evaluation fold and renumbers the retained games. Both commands check the exact development stream. The fit checks the vocabulary, rebuilds frequency tables for each permitted cohort and records training and validation losses at six preselected steps. It verifies completed models on resume. Preserve any interrupted individual fit separately. Run the unit tests with `python3 -m unittest discover -s learning -p 'test_expert*.py'`. Accelerator arithmetic may vary between fits.

## What does a species usually carry?

A player might use one attack ten times in a battle. For an action forecast, that gives us ten choices. For estimating whether the team carries that attack, it gives us one observed example. We tested both ways of counting. We also tested a separate question. When a species has very few observations, which moves should receive the probability borrowed from the whole population?

**Using the Gen 9 move pool helped more than removing repeated observations.** Each fit used all 78,769 corrected training decisions from 1,415 games with both starting ratings at least 1800. The actor and the outcome model were unchanged. The measure below is joint negative log likelihood in nats, averaged first within each of 144 validation games and then over three training seeds. Lower is better. Intervals resample complete games 10,000 times after averaging paired differences over the seeds. These exploratory intervals share a validation set and have no adjustment for multiple comparisons.

| Starting move frequencies | Mean loss | Change from action counts | Paired 95% interval |
| --- | ---: | ---: | ---: |
| Action counts and global smoothing | 2.00040 | — | — |
| Once per player, species, move and game | 1.99899 | −0.00140 | [−0.00718, +0.00447] |
| Action counts with move pool | 1.96065 | −0.03974 | [−0.05198, −0.02844] |
| Once per game with move pool | 1.95977 | −0.04063 | [−0.05391, −0.02846] |

The combined version was only 0.00089 below the move pool alone [−0.00575, +0.00382]. Its joint Brier difference from the first row was −0.00070 [−0.00254, +0.00106]. This second measure gives less weight to very surprising mistakes. A lower log loss here does not establish better calibration or more wins.

The move pool comes from the pinned simulator. The model keeps all observed counts. For its 16 smoothing observations per species, multiply population weights outside that species' pool by 0.02 and normalize. An unrepresented species keeps the population distribution. All 59,578 observed training moves and 6,451 validation moves had individual support. The once-per-game rule left 31,109 distinct training observations for the prior. Move pools cannot establish the legality of a complete set, team or order on a given turn. The player still obeys its own legal menu.

### Can the prior help with the weights frozen?

Replacing just the frequency table in each of three broad models reduced loss by 0.03429 [0.02605, 0.04349]. Repeating that check with three separate fits of the same control gave a reduction of 0.03418 [0.02596, 0.04334]. The learned tensors stayed identical in each comparison. The two batches used identical example schedules, but fitting on MPS produced slightly different controls. These checks share the same validation games. They are not independent releases.

All 12 fitted move-pool study models and 24 frozen variants passed native comparisons against PyTorch on 1,024 validation inputs each. The maximum absolute logit error was below 0.000006 and every head picked the same top index. The [aggregates](ou-replay-priors.json) include the seeds, training curves, errors and paired effects. The curves average decisions directly. The comparison table gives each game equal weight.

### Should repeated positions be removed?

A separate 18-fit comparison grouped each player's similar positions within a battle by active species, health bands, status, boosts, Tera and field conditions. The groups are approximate. Available moves and remaining teammates can change between appearances. Keeping first appearances retained 75,085 decisions and gave 2.00042 loss. Removing the same number of random decisions from each player in each game gave 2.00178. The difference was inconclusive [−0.00731, +0.00425]. Reducing the weight of common six-species teams increased loss by 0.00654 [+0.00074, +0.01218] from this study's 1.99842 control. Keep those examples for now.

### Reproduce the prior comparisons

Use the corrected development stream above and the compiled native binaries in the offline instructions below. The two training commands each write to a separate study directory. The final commands reload broad controls without fitting. Use fresh output directories when changing software or device. Keep all generated files outside the public checkout.

```sh
bin="${CARGO_TARGET_DIR:-engine/target}/release"
"$bin/expert_check" --token-names > "$STUDY/tokens.json"
node scripts/ou-move-pools.mjs "$STUDY/tokens.json" "$STUDY/pools.json"
python3 learning/recurrence.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/positions" --device mps
python3 learning/expert_support.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/pools.json" "$bin/expert_check" "$STUDY/pools" --device mps
for group in positions pools
do
  python3 learning/expert_frozen.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/pools.json" "$bin/expert_check" "$STUDY/$group" "$STUDY/frozen-$group"
done
```

The CPU option is available for training. Every fit uses 1,600 batches of 768 decisions. The validation set has already guided experiments. The following comparison uses a separate rating group to check whether the improvement carries over. No replay or diagnostic contributes to the league total.

## What does a revealed move tell us?

A move the opponent has already shown can change which of its other moves we should expect. The experimental forecaster learned this association from 1,415 public training games with both players rated at least 1800. We then checked it on 54 later games outside that rating group. Mean joint prediction loss fell for each of the three frozen models. This measures opponent prediction. The installed player is unchanged.

### The change

Count a move once per game, seat and species, even if the player uses it repeatedly. We observed 23,975 distinct move pairs across 14,802 such groups with usable moves. A member with more than four different labeled moves would be excluded. None required that exclusion. A co-observation reflects both what players bring and what situations lead them to reveal it. A missing move is not an absence label.

For a species appearing in `N` groups, let `a` be a revealed move and `b` an unseen one. Let `n(a)`, `n(b)` and `n(a,b)` count groups with each observation. The multiplier for `b` is

```text
(n(a,b) × N / n(b) + 24) / (n(a) + 24)
```

Use 1 for unknown singles. Clamp to [0.25, 4], average log multipliers over the shown moves, then apply the chosen influence. Normalize only among unseen moves. The total probability of a new move, each known move's probability, the action kind and the switch distribution stay fixed. With zero or four moves known, return the original prediction. An optional `ou-public-v4` checkpoint adds this sparse table to the existing network. The simulator's legal menu still controls which orders can be taken.

### Development comparison

Freeze the three independently trained pool models. Score all 8,448 validation decisions, including 1,646 new moves after at least one other move had been revealed. Each game contributes equally, with seeds averaged before 10,000 paired resamples. The primary comparison was half influence against the original pool. Lower joint negative log likelihood and Brier are better. Top choice refers to the 1,646 decisions only.

| Influence | Joint loss in nats | Change vs pool, paired 95% | Joint Brier | New move top choice |
| --- | ---: | ---: | ---: | ---: |
| Original pool | 1.96065 | Reference | 0.75155 | 30.53% |
| Half | 1.95225 | −0.00840 [−0.01022, −0.00658] | 0.75059 | 31.13% |
| Full | 1.94790 | −0.01275 [−0.01621, −0.00927] | 0.75016 | 32.00% |
| Reversed half | 1.97377 | +0.01312 [+0.01109, +0.01520] | 0.75313 | 29.39% |

### Independent rating group

We fixed full influence and the comparison with the pool model before collecting the extra evaluation cases. From the same local files, the lower pregame rating had to be 1700–1799. Both players were under 1800 in 48 of the 54 games. This is an adjacent group, with no new evidence about a 2000+ population. The original high-rated final test decisions stayed closed.

Require January–May 2026 uploads and later replay numbers than the 2024–25 development window. Protect accounts and unordered species previews in the 6,323 both-1800+ headers, including unused games. Apply the same game-quality and label checks. Of 1,948 candidates, 1,535 passed the game filters, 1,461 of those overlapped a protected player or team, and 20 more repeated a player or team inside this sample. We kept the latest eligible appearance in a single pass. Different accounts can still belong to the same person. Public uploads and this strict filter produce a small, selected sample.

The remaining 54 games supplied 2,255 decisions. Another 315 ambiguous turns from individual players were omitted. We froze the weights and gave this group no role in learning. On the primary comparison, joint loss fell by **0.01248 nats** [0.00680, 0.01825]. Joint Brier fell by 0.00187 [0.00101, 0.00273]. On the 533 new moves after a previous reveal, top-choice accuracy rose by **1.26 percentage points** [0.30, 2.26]. On turns one through five, the interval for the loss change included zero. No rank or battle win rate follows from these numbers.

| Frozen forecast | Joint loss | Joint Brier | New move top choice |
| --- | ---: | ---: | ---: |
| Original broad prior | 2.04260 | 0.75967 | 32.03% |
| Individual species move pool | 1.98689 | 0.75870 | 31.37% |
| Same weights with move pairs | 1.97441 | 0.75683 | 32.63% |

Native and Python top choices matched for every head in all 12 development and nine evaluation combinations. The largest absolute logit discrepancy was below 0.00001. A separate 96-game local check compared public views and changed the other seat's private request on 7,262 occasions without changing the decision. See the [aggregate results](ou-pairs.json) for the sample counts, seed differences and secondary metrics.

### Reproduce the move pair comparison

Use the pinned local source and the [move-pool fits](#what-does-a-species-usually-carry) above. The extra evaluation command reads only the adjacent rating band for decisions. Its output is for a single frozen evaluation. Always use a separate, private directory. Do not use these results to tune future models and then re-evaluate on these same games.

```sh
python3 learning/condition_move.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/pools" "$STUDY/pairs.json"
python3 learning/export_pairs.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/pools" "$STUDY/pairs.json" "$bin/expert_check" "$STUDY/conditional"
python3 learning/replay_transfer.py "$SHARDS" "$STUDY/dex.json" "$bin/expert_rows" "$STUDY/adjacent"
python3 learning/score_replay_transfer.py "$STUDY/adjacent" "$STUDY/pools" "$STUDY/conditional" "$bin/expert_check" "$STUDY/confirmation.json"
```

## Can teammates predict a hidden move?

Consider an opponent who has yet to use a move. If the other five Pokémon already supply hazard removal, the active Pokémon might carry coverage instead. The experiment estimates associations like this from training replays. It learns which moves were shown together with each teammate. An unobserved move could still be present.

### How the estimate works

The only training source is the same 1,415 high-rated games. For each acting Pokémon, count each directly observed move once per game and seat. Reject ambiguous species matches and records with more than four moves. There were 14,799 usable records and three exclusions. Repeated six-species rosters share one vote for that species, leaving 8,324 effective observations.

For each teammate, start with the move frequency for the active species. Blend in the observed frequency beside that teammate, giving the starting estimate the weight of 16 observations. Limit the frequency ratio to a range of ¼ to 4. Average the five log ratios and apply that change only among unseen moves. The move-pair model supplies the other probabilities. The model preserves the total probability on unseen moves, the individual probabilities on revealed moves and the switch forecast. With all four moves revealed the correction has no effect.

### Development results

The 144 validation games have already guided experiments. We used the same 8,448 decisions, averaged the three frozen initializations and resampled games together 10,000 times. Each applicable game carries equal weight. Smaller loss and Brier scores are better. The first-move calculation includes 1,512 move decisions before any move was shown by that Pokémon. The adjustment applied to 1,468.

| Measure | Move pairs | With teammates | Change with paired 95% interval |
| --- | ---: | ---: | ---: |
| Joint log loss | 1.94790 | 1.94174 | −0.00617 [−0.00818, −0.00413] |
| Joint Brier score | 0.75016 | 0.74938 | −0.000785 [−0.001145, −0.000434] |
| First move log loss | 1.80239 | 1.78325 | −0.01914 [−0.02508, −0.01352] |
| First move top prediction | 44.51% | 44.79% | +0.28 pp [−0.16, +0.72] |
| Next unseen move top prediction after a reveal | 32.00% | 32.11% | +0.11 pp [−0.26, +0.47] |

The adjustment improved the probabilities assigned to what people played. The intervals for the top prediction include zero. Reversing the effect or using the opposing team as context increased loss. The [aggregate results](ou-partners.json) include half and double weight, full knockouts only, repeated rosters and the negative controls. This experiment never reopened the two previous human tests.

The Rust evaluator matched the Python forecasts within 0.00001 across all three initializations, before and after adding the adjustment. A separate 96-game local check covered 8,263 requests and 7,262 changes to private information outside the acting player's view. None changed the decision.

### Reproduce the teammate comparison

Use the private development file, move-pool fits and exported move pairs from the previous steps. The teammate table is an optional addition to a frozen model. The export verifies every original tensor and stores the parent digest. Keep both directories.

```sh
python3 learning/partner_move.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/pools" "$STUDY/partners.json"
python3 learning/export_partners.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$STUDY/conditional" "$STUDY/partners.json" "$bin/expert_check" "$STUDY/partners"
```

### Did the better forecasts win more games?

No clear gain appeared. The teammate adjustment had the largest estimated drop, losing 2.86 percentage points compared with the move-pair version. Its 95% interval includes a small gain. On the same 768 games it improved 69 results and worsened 91. The observed difference is worth investigating before trying the change in a release.

Each version played the same guided opponent with swapped seats on 384 pairs per panel. Both seats used the same team preview policy, eight worlds, one thread and 2,048 simulations per searched decision. Only the forecast for the opponent changed. The local tests used the pinned Gen 9 OU simulator, mixed teams, training seed 279005 and an opponent forecast weight of 0.72. These fixed-work tests ran alongside other experiments. Use them for exploratory play comparisons only. The paired changes below resample seed pairs together with both seats 10,000 times. All changes compare to the first row of the same panel, in percentage points.

| Panel | Opponent forecast | Score | Change with paired 95% interval |
| --- | --- | ---: | ---: |
| Move frequency | Global smoothing | 49.09% | — |
| | Move pool, refitted | 49.09% | 0.00 [−3.39, +3.52] |
| | Move pool, frozen | 49.09% | 0.00 [−3.125, +3.255] |
| | Move pool, once per game | 48.11% | −0.98 [−4.62, +2.67] |
| Revealed moves | Move pool, refitted | 50.13% | — |
| | Half pair effect | 50.00% | −0.13 [−2.86, +2.60] |
| | Full pair effect | 50.91% | +0.78 [−2.08, +3.65] |
| | Reversed half effect | 50.52% | +0.39 [−2.60, +3.39] |
| Teammates | Full pair effect, repeated control | 50.91% | — |
| | Full pair effect and teammates | 48.05% | −2.86 [−5.99, +0.26] |

Move frequency used seeds 271300000–271300383 with 16 workers. Revealed moves and teammates shared seeds 271340000–271340383 with nine and six workers respectively. The repeated control reproduced all 65,219 orders and 319,854 events, including every probability and search count in the traces. Time measurements vary. Request numbers depend on how seeds are split across workers, so we verified each number against the sequence of its own process. All 10 runs passed the replay, legal order and both player state checks. No action exceeded the safety limit or required a fallback. The repeated control adds no independent evidence. Excluding it leaves 6,912 game results across 768 different pairs. None count toward the training league or a release gate.

The [recorded scores](ou-partners.json) include both outcomes per seed, model and input digests, timing exceptions and audit totals. Run `npm test` to recompute the intervals without private data. For a new local run, append `--nodes 2048 --worlds 8 --threads 1` to both guided commands. Include `--expert MODEL --expert-rival 0.72` for the challenger. Use the first training seed from the relevant model directory. The reference has no expert model. Use a 1,200 ms safety limit, record all traces and keep the same roster pool for both seats. For example, after the teammate export, use a new output directory for each run.

```sh
node - "$STUDY/partners/partners-279005.safetensors" "$STUDY/teammate-play" <<'JS'
const {execFileSync} = require('node:child_process')
const {guidedOUCommand} = require('./dist/src/models')
const [model, out] = process.argv.slice(2)
const options = ['--worlds', '8', '--threads', '1']
const both = [...guidedOUCommand(), '--nodes', '2048']
const trial = [...both, '--expert', model, '--expert-rival', '0.72', ...options]
execFileSync(process.execPath, ['dist/src/benchmark.js', '--format', 'gen9ou',
  '--ou-teams', 'mixed', '--seed', '271340000', '--pairs', '384', '--workers', '6',
  '--budget', '1200', '--trace', '--keep', 'all', '--out', out, '--a', 'search',
  '--b', 'search-reference', '--a-command', JSON.stringify(trial),
  '--b-command', JSON.stringify([...both, ...options])], {stdio: 'inherit'})
JS
```

## Which games teach the model?

We used an existing local subset of [Metamon raw replays](https://huggingface.co/datasets/jakegrigsby/metamon-raw-replays/tree/792a86b5cdbcab9696032e947483b218453a0d4f). The [input manifest](../learning/expert_shards.json) pins the first eight of 46 shards. No additional collection is needed for this study. The repository includes the code and [aggregate evidence](ou-expert.json). The source games, identity keys, extracted rows and model files stay local.

Of 466,408 entries read, 1,939 games survived all selection and split checks. Require rated Gen 9 OU singles, both reported pregame ratings at least 1800, two distinct accounts, complete six-member previews, a single winner, 8–250 consecutive turns and at least four total knockouts. Drop unreliable headers, ambiguous transformations, unsupported preview species and other inconsistencies. Species and move checks use the pinned local rules. A public log cannot certify every hidden combination of stats, moves and items.

Reserve recent uploads first. Keep both seats together. Drop duplicate action histories, conflicting records, chronological conflicts and cross-split repeats of a normalized account or either unordered six-species roster. The dates below refer to uploads in UTC. The replay numbers also have to be separated in time. Alternate accounts remain possible.

| Split | Upload months | Games | Six-KO finishes | Retained decisions | Ambiguous decisions omitted |
| --- | --- | ---: | ---: | ---: | ---: |
| Training | Jan 2024–Aug 2025 | 1,415 | 621 | 78,935 | 8,679 |
| Validation | Sep–Dec 2025 | 144 | 80 | 8,464 | 906 |
| Final test | Jan–May 2026 | 380 | 222 | 19,460 | 2,482 |

This trains a behavior forecast. Both sides can make informative choices in a game that ends by concession. Results never provide an action reward. The model sees only a fixed vocabulary of public events through the turn marker. Its inputs omit account names, chat, nicknames, ratings, hidden requests, unsubmitted choices, simulator seeds and outcomes. The separate label reader skips ambiguous actions such as a forced replacement, a called move or a knockout before acting. Missing actions can bias results toward faster moves and surviving players. Some forced choices cannot be identified from a public replay.

An action has a kind (ordinary move, Tera move or switch), then a move identity or switch destination. A shared encoder compares team members and the two active Pokémon. Move features include type matchups, tactical properties and previous reveals. The switch scorer follows species when bench order changes. The 215,008 trainable parameters exclude the fixed charts and training-only frequency table. Weighting tempers long games and gives a modest boost to higher pregame rating bands. This supports analysis of skilled play without assuming every decision is optimal.

## More restrictive training filters

We selected by validation joint negative log likelihood. Lower is better. The first row won across all five training runs. After recording its model and corpus hashes, we evaluated it once on the final split. These filters and seeds are development choices. None of the other models were ranked on the final split.

| Training choices | Seed | Games | Decisions | Best epoch of 40 | Validation loss |
| --- | ---: | ---: | ---: | ---: | ---: |
| Both players 1800+ | 271231 | 1,415 | 78,935 | 26 | 1.9354 |
| Same filter | 271232 | 1,415 | 78,935 | 35 | 1.9464 |
| Same filter | 271233 | 1,415 | 78,935 | 34 | 1.9472 |
| Require all six opposing knockouts | 271231 | 621 | 34,460 | 11 | 2.0525 |
| Require acting player 1900+ | 271231 | 726 | 28,446 | 18 | 2.1030 |

The stricter filters lost predictive accuracy in this sample. All five models had higher loss at epoch 40 than at their selected epoch. Only 13 training games and zero final-test games had both ratings at least 2000. These data cannot support a claim about two top-ranked players or tournament play.

## Held-out human action prediction

The control uses training-fold frequencies by species with global smoothing. It gives equal weight to surviving reserves and respects visible group restrictions. Both models score the same decisions. The exact-move measure includes status moves and attacks, with or without Tera. The destination measure applies only to voluntary switches.

| Measure | Frequency control | Replay model |
| --- | ---: | ---: |
| Exact move among 14,992 move choices | 31.74% | 49.43% |
| Destination among 4,468 switches | 30.19% | 50.27% |
| Action kind among all 19,460 decisions | 74.49% | 79.53% |
| Action-kind Brier score | 0.38308 | 0.29288 |
| Joint negative log likelihood in nats | 2.63876 | 1.97915 |

The paired loss difference was −0.65961 nats, with a 95% interval of −0.68862 to −0.63136. We resampled 380 games 10,000 times, retaining both seats and all decisions within each sampled game. Correlations between different games by the same player can remain. Rust and PyTorch had identical top choices across all four output heads on 1,024 sampled positions. Maximum absolute logit difference was 0.00001145 or less.

## Local battle checks

Both players use the same tactical team preview, the same two teams with swapped seats and the same simulator seeds. Forecast weights only change root exploration. Legal moves come from the player's request or a sampled opposing set. The weights themselves have no interpretation as win percentages. An unsupported view leaves the existing guidance in place.

All five initial runs used guided OU from baseline `d6bee60`, simulator `fffbaec21d70695badea6bdf6b6c2d2747c56954`, the pinned November 2026 usage sample, eight worlds, a single thread per player, 16 pair workers and a 40 ms soft target on one M3 Ultra under shared load. Each comparison was run on the mixed development pool. Direct trials overlap in matchups. The imitation trials form a separate matched comparison. Count every late choice and preserve all results.

| Experiment | First seed | Pairs | Wins–losses | Score | Paired 95% interval | Late decisions A / B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Forecast rival at 0.72 vs guided | 271040000 | 384 | 373–395 | 48.57% | 45.44–51.82% | 15 / 12 |
| Guide own choices at 0.40 vs guided | 271040000 | 256 | 252–260 | 49.22% | 45.12–53.32% | 66 / 45 |
| Both adjustments vs guided | 271040000 | 256 | 256–256 | 50.00% | 46.09–54.10% | 4 / 4 |
| Guided vs imitator | 271041000 | 160 | 291–29 | 90.94% | 87.81–93.75% | 3 / 0 |
| Forecast rival at 0.72 vs imitator | 271041000 | 160 | 303–17 | 94.69% | 92.19–96.88% | 4 / 0 |

The imitator takes the highest-scoring legal replay action on supported ordinary turns. It uses the OU policy for unsupported situations and replacements, and accepts sole legal orders. It has no human rating. The predictor and this first imitation player share the same frozen checkpoint. Forecast guidance gained 3.75 percentage points, with a paired 95% interval of +0.31 to +7.19 points across the 160 four-game matchups. It gained 22 games and lost 10 relative to the control. Testing many variants can produce a positive result by chance.

All 2,432 initial games replayed, with 986,708 matching public messages, zero simulator rejections or divergences, zero fallback games and 196,222 player-state checks. An independent 96-game check on the forecast run covered 8,024 non-preview requests. It perturbed 7,040 opposing requests and compared one and three search threads at fixed work. The two player channels agreed with the spectator encoder in 6,922 supported comparisons. The encoder declined 92 cases. These positions and all development games have zero league or training credit.

## Did the imitation result repeat?

We froze the same rival-guidance weight of 0.72 and doubled the target to 80 ms. Each pair has the same teams and seeds in both seats for the control and candidate. The first repeat uses the chosen 1800+ model for both the forecast and the greedy opponent. A second imitation opponent uses the model trained only on actions by players rated at least 1900 in the same training fold. Both opponents use the OU policy for unsupported views. The second comparison changes the imitation target, with substantial overlap in training examples. Neither opponent plays at a known human rating.

| Imitation opponent | First seed | Pairs | Guided | With forecast | Paired change and 95% interval | Late decisions, control / candidate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Same checkpoint | 271060000 | 512 | 949/1,024 | 951/1,024 | +0.20 pp [−1.56, +1.86] | 17 / 19 |
| Acting player 1900+ | 271061000 | 512 | 960/1,024 | 985/1,024 | +2.44 pp [+0.98, +3.91] | 23 / 8 |

Against the first opponent the forecast gained 41 games and lost 39. Against the second it gained 41 and lost 16. Intervals resample the entire four-game matchup as one unit. The improvement against the second imitator is specific to that development matchup. The larger test against the first imitator includes zero improvement. The two opponents share both data and model design, so neither result establishes a general advantage against real players.

Across all nine arms, all 6,528 games replayed with 2,340,225 matching public events. Both seats passed a total of 460,275 request checks. The replay auditors found no divergence, illegal or unavailable order, or fallback game. A player using its intended backup policy for an unsupported position counts as an ordinary choice. Clock overruns remain in the evidence.

There were no online matches. The synthetic team distribution differs from ranked play. A high rating in a historical upload is neither a quality certificate for each move nor a measure of the model's playing strength. Pokerus remains untested. Promotion still requires two independent positive 1,000-pair blocks and the existing opponent, regression, legality, parity, current-simulator and review checks.

## Reproduce offline

Use the linked revision for the historical study. The commands on the current branch produce corrected labels and a new seal. Keep all historical files and the original test selection intact.

Use an already prepared checkout with the pinned simulator, native dependencies, Python 3.11 or later, NumPy, PyTorch, safetensors and PyArrow. Supply a local, authorized directory of the pinned shards as `SHARDS` and a new private output directory outside this checkout as `STUDY`. The example uses MPS. CPU works too. Device, library and compiler differences may change exact training results. Keep all generated material local.

```sh
umask 077
mkdir "$STUDY"
npm run build
cargo build --release --manifest-path engine/Cargo.toml --locked --bins
bin="${CARGO_TARGET_DIR:-engine/target}/release"
node scripts/ou-expert-dex.mjs "$STUDY/dex.json"
python3 learning/expert_replays.py "$SHARDS" "$STUDY/dex.json" "$STUDY/data"
python3 learning/expert_corpus.py "$STUDY/data" "$bin/expert_rows" "$STUDY/dex.json"
"$bin/expert_check" --vocabulary > "$STUDY/vocabulary.json"
rows="$STUDY/data/rows.bin"
for spec in all-271231 all-271232 all-271233 knockout-271231 1900-271231
do
  python3 learning/expert_model.py "$rows" "$STUDY/$spec" \
    --seed "${spec#*-}" --cohort "${spec%-*}" --device mps --epochs 40 \
    --vocabulary "$STUDY/vocabulary.json" --mechanics
done
python3 learning/check_expert.py "$rows" "$bin/expert_check" "$STUDY"/*-*/expert.safetensors --select
```

Lock and inspect the validation selection before opening the final split. Pass only the chosen checkpoint. To test native handling, `REPLAYS` should point to an existing local pinned OU benchmark with all archived games.

```sh
model=$(python3 - "$STUDY" <<'PY'
import hashlib, json, pathlib, sys
base = pathlib.Path(sys.argv[1])
key = json.loads((base/'data'/'selection.json').read_text())['sha256']
matches = [p for p in base.glob('*-*/expert.safetensors')
           if hashlib.sha256(p.read_bytes()).hexdigest()==key]
assert len(matches)==1
print(matches[0])
PY
)
python3 learning/check_expert.py "$rows" "$bin/expert_check" "$model" --test
node scripts/check-ou-expert.mjs "$REPLAYS" "$model" 96
python3 learning/test_expert.py
npm test
npm run engine:test
```

To run the experimental native player, append `--expert MODEL --expert-rival 0.72` to `guidedOUCommand()`. For the own-action trial use `--expert-self 0.40` instead of the rival flag. For the combined trial include both weights. The standalone imitation command is `expert_player MODEL models/ou/policy.safetensors`. Keep the benchmark roles `search` and `search-reference` to preserve the same preview policy.

For the repeat, use 16 concurrent matchup workers and one search thread. The second opponent uses the frozen 1900+ actor file from the first training seed. For each seed block run the control first and the candidate second. Save all traces, verify both player views, and use `matchedComparison` with 10,000 resamples by seed. These measurements include CPU contention and soft clock overruns.
