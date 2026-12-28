# How does the combined model perform with longer clocks?

At 250 ms, the 8,188-game evaluator scored **54.688% on extended teams** and **50.391% on mixed teams** against guided search. The mixed interval includes even play. The outside comparison stopped after a rival adapter failure, so guided search stays the default.

This follow-up keeps the [single model that passed the 50 ms panels](ou-teacher-direct.md), the same policy and preview selection, and one CPU thread per player on the M3 Ultra. The trial also includes the [evaluation changes](https://github.com/GavinCouch/pokemon-battle-bot/pull/47). Each matchup uses a fixed battle seed and two seats. We resample whole matchup pairs 10,000 times for 95% intervals. A tie earns half a point. These are local simulations.

## Direct tests at 250 ms

Each panel has 256 new matchups and 512 games. The longer-clock check requires both point estimates above 50% and no significant regression. The two independent 1,000-pair checks are a separate requirement. The adverse column charges any game with a late order as a loss to the trial.

| Pool | W–L–D | Trial score | Late games | Adverse score |
| --- | ---: | ---: | ---: | ---: |
| Extended | 280–232–0 | 54.688% [50.781, 58.594] | 2 | 54.297% [50.391, 58.203] |
| Mixed | 258–254–0 | 50.391% [46.680, 54.297] | 1 | 50.195% [46.484, 54.102] |

Counting the entire bootstrap distribution gives the same interval endpoints for the extended panel to the precision shown. For mixed teams the lower endpoints are one seat lower in both cases, 46.484% and 46.289%. This additional check does not change the conclusion. The registered resampling intervals appear in the table.

## Why the outside comparison stopped

During the first Alakazam block the rival requested Cramorant by a temporary form. Showdown listed its base form in the player’s own request. The local adapter could not translate the rival’s intended switch. The attempt remains failed. None of the ten outside panels supplies a complete comparison.

The guided player had 145 saved games against Alakazam, with 68 complete matchup pairs and nine unmatched games. The other 335 games in that arm have no complete record. Both simulator builds verified 10,406 orders and 51,087 messages in the 145 saved games. The rival also used four random fallback orders under Illusion. The combined candidate had no games in this arm. Exclude all 145 from the scores above.

A separate diagnostic replayed 5,323 rival requests. Reading the owner’s true active slot from its own request resolved all four fallbacks. The rival saw 67 corrected views and chose different actions on 17 of them. Subsequent recorded positions can depend on the earlier choices, so those changes cannot measure wins. The switch translator preserved the requested slot on the failed request and four independent synthetic positions with Gulping and Gorging in both seats. A fresh comparison is still required.

## How accurate were the forecasts?

Look at both players’ estimates in the same 5,024 direct games. First average the squared error of regular search estimates against final points inside each game, then give each game equal weight. Lower Brier scores mean smaller errors. Resample whole seat pairs 10,000 times within each panel. The last column measures absolute calibration error for the combined model, weighting ten equal-width probability bins by their sample mass.

| Clock | Teams | Games | Guided | Combined | Difference and paired 95% interval | Calibration error |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 50 ms | Extended | 2,000 | 0.16024 | 0.15338 | −0.00686 [−0.00858, −0.00517] | 4.25 pp |
| 50 ms | Mixed | 2,000 | 0.15779 | 0.15263 | −0.00517 [−0.00729, −0.00310] | 3.42 pp |
| 250 ms | Extended | 512 | 0.16045 | 0.15590 | −0.00455 [−0.00786, −0.00122] | 4.52 pp |
| 250 ms | Mixed | 512 | 0.15815 | 0.15354 | −0.00461 [−0.00843, −0.00096] | 3.07 pp |

The combined model reduced forecast error in all four panels. Its estimates still miss observed rates, and lower error alone cannot show better play. This analysis was designed after some results were known. No forecasts from these panels were used for training or calibration.

## How much time did each player use?

The clocks include local dispatch. Direct trials have no dispatch allowance. Outer misses determine the timing sensitivity. The last two columns count orders, so multiple misses may belong to one game.

| Panel | Player | Orders | Median ms | p95 ms | Max ms | Inner misses | Outer misses |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| long-standard | Combined | 25,917 | 248.460 | 248.594 | 251.904 | 2 | 2 |
| long-standard | Guided | 26,056 | 248.455 | 248.591 | 249.626 | 0 | 0 |
| long-mixed | Combined | 23,126 | 248.457 | 248.530 | 251.807 | 1 | 1 |
| long-mixed | Guided | 23,171 | 248.452 | 248.528 | 249.231 | 0 | 0 |

## Scope and reproduction

Main revision `d6bee60f6669bc38da39801d438232f429d75fd4`. All **1,024** included games replayed on Showdown `3d8b6ce765e3545403a6f0e69b916681716b59ee` and `3d04c821e98f0eb57591433cd517e0a25963319e`. Both builds reproduced **98,270 orders and 474,327 messages**. No rejected orders, unavailable choices or fallback orders occurred in the included games. The referee checked both players’ views. Independent native checks covered each side’s public history, its private roster and the legal menu. Additional tests changed the opposing private channel and thread count on a fixed sample for each evaluated native command.

Use [the local referee instructions](ou-guided-field.md#reproducing-the-referee-test) with the [recorded schedules](ou-combined-field.json) and the [training recipe](ou-teacher.md#run-the-local-study). Keep the pins, clock overhead, thread counts, seeds and seat order together. Run the [aggregate tests](../test/combined-field.test.ts) with `npm test` to check every paired result and deadline sensitivity. Fresh tests are required after a simulator or baseline change.

The [separate follow-up](ou-teacher-rivals.md) uses fresh matchups and reviewed rival adapters. It preserves the interrupted comparison above. [Opening and search controls](ou-teacher-controls.md) test training and decision changes at fixed work.

The installer and default player remain unchanged. No games from these comparisons enter the training count. No claim of rank, overall superiority or performance against Pokerus follows from this study.
