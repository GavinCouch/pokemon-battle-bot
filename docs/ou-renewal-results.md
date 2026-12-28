# Which training games improved forecasts?

**The 20,468-game fit changed the score against the same guided opponent by +1.76 and -0.44 percentage points compared with the 8,188-game fit. The wider pool did not show a clear improvement over the earlier fit in both panels.** Only the broader training pool cleared both forecast checks. Changing the teacher at equal volume and the disagreement weighting were inconclusive. The default stays on guided search.

## Did the better forecasts improve play?

The four players each faced the same guided opponent on 512 new extended matchups and 512 new mixed matchups. They played both seats with fixed seeds and the same starting rolls. Every arm chose identical leads. This isolates the choice of evaluator in play. The earlier and wider pools differ in both size and source. The last two fits differ only by the 8,191 extra training games.

We used the preselected first fit seed, 271227. Each searched decision used 3,072 simulations, eight sampled opponent teams and one thread. The 1,000 ms guard was a safety limit. These are fixed-work development scores. Fresh timed qualification, independent opponents and regression testing are still required.

| Evaluator | Extended and paired 95% interval | Mixed and paired 95% interval | Late games |
| --- | --- | --- | --- |
| Guided mirror | 50.00% [50.00, 50.00] | 50.00% [50.00, 50.00] | 0 |
| Earlier pool, 8,188 | 54.10% [51.46, 56.74] | 53.86% [51.07, 56.69] | 0 |
| Updated teacher, 12,277 | 55.96% [53.22, 58.69] | 53.76% [50.93, 56.49] | 0 |
| Wider pool, 20,468 | 55.86% [53.22, 58.59] | 53.42% [50.78, 56.15] | 0 |

The primary contrast below compares the wider pool with the earlier one on identical matchups against the same opponent. Figures are percentage point differences with 95% intervals from 10,000 resamples of whole swapped pairs. Adverse scoring awards every affected game to the comparator and charges the tested player a loss for its late games.

| Contrast | Teams | Change | Adverse timing |
| --- | --- | --- | --- |
| Wider minus earlier | extended | +1.76 [-1.86, +5.47] | +1.76 [-1.86, +5.47] |
| Wider minus earlier | mixed | -0.44 [-3.91, +2.93] | -0.44 [-3.91, +2.93] |
| Updated minus earlier | extended | +1.86 [-1.66, +5.27] | +1.86 [-1.66, +5.27] |
| Updated minus earlier | mixed | -0.10 [-3.56, +3.27] | -0.10 [-3.56, +3.27] |
| Wider minus updated | extended | -0.10 [-3.61, +3.52] | -0.10 [-3.61, +3.52] |
| Wider minus updated | mixed | -0.34 [-3.71, +3.03] | -0.34 [-3.71, +3.03] |
| Wider minus mirror | extended | +5.86 [+3.22, +8.59] | +5.86 [+3.22, +8.59] |
| Wider minus mirror | mixed | +3.42 [+0.78, +6.15] | +3.42 [+0.78, +6.15] |

The [full comparison](ou-teacher-play-screen.json) includes all six contrasts per panel. It uses the labels control, guided, left and right in table order. Audits covered 8,192 games, 761,536 orders and 3,721,392 public events, with no rejected or fallback choices. The playing test used Showdown revisions 3d8b6ce7 and 3d04c821. None of the test games were used for training or league credit.

## Training and evaluation quality

Two teachers faced the same 4,096 starting positions. Both used 6,144 simulations and eight hidden teams per searched choice. Only the value model changed. Both players used their own information. See the [experiment and checks](ou-renewal.md).

| Source | Attempts | Completed | Admitted | Searched choices | Exclusions |
| --- | --- | --- | --- | --- | --- |
| baseline | 4,096 | 4,093 | 4,093 | 374,316 | cut 3 |
| renewed | 4,096 | 4,092 | 4,092 | 381,428 | cut 4 |
| extra | 8,192 | 8,191 | 8,191 | 768,489 | cut 1 |
| oldcheck | 1,024 | 1,024 | 1,024 | 94,036 | None |
| newcheck | 1,024 | 1,024 | 1,024 | 94,557 | None |

Only **4,089 shared starts** entered the matched comparison. Each fit included one version of each start. The baseline and renewed fits add that sample to 8,188 earlier games. The larger pool adds 8,191 new games for **20,468** total. The last two rows were opened after fitting and excluded from all training. None of the exclusions were replaced.

## Which simulator did the games use?

The original [Showdown build](https://github.com/smogon/pokemon-showdown/commit/fffbaec21d70695badea6bdf6b6c2d2747c56954) failed the December 28 freshness check. The [separate build](https://github.com/smogon/pokemon-showdown/commit/3d04c821e98f0eb57591433cd517e0a25963319e) passed. The November 2026 [OU usage](https://www.smogon.com/stats/2026-11/chaos/) and [lead](https://www.smogon.com/stats/2026-11/leads/) listings included both 1695 tables. The OU factory sets and installed usage file were identical between builds. Some generator code differed.

**Both simulators agreed on every completed game and regenerated team.** We compared 18,424 saved games, 1,777,615 orders and 8,663,940 events across both builds. The checker independently regenerated each team and verified the original roster on the newer build. There were 0 changed team generations and 0 replay failures. Cuts have no complete replay. Both legal menus, player requests and visible histories were checked before advancing the stored orders. Fresh player choices could differ.

## Comparing the teachers at the same positions

The first simultaneous search on each shared start was scored against both eventual outcomes, with equal weight on each. The two trajectories agreed on the winner in 2,395 games. Later moves and chance consumption can differ. The first two rows use both outcomes. The last two each use just one trajectory to test sensitivity to the scoring target.

| Quantity | Original | Updated | Change and paired 95% interval |
| --- | --- | --- | --- |
| Squared error of mean forecast | 0.244958 | 0.241535 | -0.003424 [-0.004230, -0.002628] |
| Mean of seat errors | 0.245213 | 0.241905 | -0.003309 [-0.004113, -0.002515] |
| Absolute gap between seats | 0.025099 | 0.029990 | +0.004891 [+0.004354, +0.005428] |
| Original outcome only | 0.244500 | 0.240817 | -0.003683 [-0.004734, -0.002641] |
| Updated outcome only | 0.245417 | 0.242253 | -0.003164 [-0.004235, -0.002091] |

We aligned both estimates to the first seat. The average estimate improved even as the gap between seats grew. These are training positions. Lower error here may fail to transfer to the new fits.

## Forecasts on unseen games

Oldcheck uses games between the original teachers. Newcheck uses the updated teachers. Each model sees the same positions within a panel. Each game has equal weight. Scores average the three independent fit seeds. Lower Brier score, log loss and calibration error are better.

| Panel | Player | Brier | Log loss | Calibration error | Accuracy |
| --- | --- | --- | --- | --- | --- |
| Original | anchor | 0.155077 | 0.461638 | 0.016688 | 75.95% |
| Original | baseline | 0.154742 | 0.461022 | 0.017060 | 75.92% |
| Original | renewed | 0.154490 | 0.459993 | 0.017370 | 75.97% |
| Original | broad | 0.153741 | 0.457991 | 0.016542 | 76.20% |
| Original | emphasis | 0.153651 | 0.457792 | 0.016724 | 76.22% |
| Original | permuted | 0.153794 | 0.458032 | 0.016583 | 76.17% |
| Updated | anchor | 0.157172 | 0.469129 | 0.009328 | 76.00% |
| Updated | baseline | 0.156832 | 0.467371 | 0.008456 | 75.93% |
| Updated | renewed | 0.156688 | 0.467076 | 0.007616 | 75.98% |
| Updated | broad | 0.155836 | 0.465023 | 0.008248 | 76.13% |
| Updated | emphasis | 0.155878 | 0.465295 | 0.008609 | 76.11% |
| Updated | permuted | 0.155720 | 0.464515 | 0.008356 | 76.15% |

The first row is primary. The second changes only the teacher on the same matched starts. Disagreement weighting must pass against uniform and shuffled weights. Negative changes favor the first arm. Every interval uses 10,000 paired game resamples. Each panel must pass the [full decision rule](ou-renewal.md#decision-rule), including the seed, calibration and log loss checks. Other comparisons are exploratory.

| First minus second | Original games and 95% interval | Gate | Updated games and 95% interval | Gate |
| --- | --- | --- | --- | --- |
| broad − anchor | -0.001337 [-0.002439, -0.000215] | Pass | -0.001336 [-0.002410, -0.000241] | Pass |
| renewed − baseline | -0.000253 [-0.001008, +0.000486] | Hold | -0.000144 [-0.000990, +0.000704] | Hold |
| baseline − anchor | -0.000335 [-0.000990, +0.000326] | Hold | -0.000340 [-0.001090, +0.000382] | Hold |
| broad − renewed | -0.000749 [-0.001563, +0.000075] | Hold | -0.000852 [-0.001665, -0.000021] | Pass |
| emphasis − broad | -0.000089 [-0.000426, +0.000242] | Hold | +0.000042 [-0.000286, +0.000366] | Hold |
| emphasis − permuted | -0.000143 [-0.000491, +0.000195] | Hold | +0.000158 [-0.000182, +0.000494] | Hold |
| permuted − broad | +0.000054 [-0.000115, +0.000230] | Hold | -0.000116 [-0.000280, +0.000048] | Hold |

## Training stability

Each new fit had 4,800 updates, selecting the lowest error among 24 epochs on the older selection sample. The selection gap is selection minus training Brier score. The final change is the last selection score minus its best value. Positive values can flag overfitting. Each row reports the three selected epochs and the largest gap and deterioration over the seeds.

| Fit | Selected epochs | Largest gap | Largest final change |
| --- | --- | --- | --- |
| baseline | 4, 7, 5 | -0.002739 | +0.001254 |
| renewed | 6, 4, 6 | -0.002181 | +0.001312 |
| broad | 22, 11, 13 | -0.001168 | +0.000473 |
| emphasis | 22, 11, 17 | -0.001032 | +0.000534 |
| permuted | 15, 11, 13 | -0.001484 | +0.000444 |

We checked 360 optimizer saves and the selected weights. For every model and both panels the native export agreed with the Python model to within 0.000005 on 2,048 positions per orientation. [Aggregate seed results](ou-renewal-results.json) include every comparison. These checks cannot establish a higher win rate or a result against Pokerus.
