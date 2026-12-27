# Gen 9 OU against Foul Play and Metamon Alakazam

**Keep the shipped guided policy.** The combined changes improved a measure of opponent prediction accuracy but gave up 19 wins in 384 Alakazam games compared with shipped. The paired 95% interval for that version versus shipped was −9.64 to −0.26 percentage points. Foul Play results went in opposite directions in the two blocks. These comparisons cannot justify a promotion.

## What went wrong in the smaller tests

Each [original dip](ou-guided-field.md#independent-rivals-and-longer-clocks) was two wins. The original paired intervals spanned zero. A reconstruction of all 320 saved games checked both sides’ legal orders, public events and winners.

* Against Foul Play, five former wins turned into losses and three former losses became wins. Foul Play made the first differing choice in 13 of the 32 games, including two team previews. Its search varies across runs. The score gap cannot be attributed entirely to our changed decisions.
* Against Alakazam, 19 wins flipped to losses and 17 losses flipped to wins. Unfamiliar items were a plausible concern in the changed results. In the longer test with fresh teams the shipped policy actually won **18 more games** than the previous policy. Its matched interval still included zero. Teams and clocks both changed between studies.
* The search allocated too many replies to switches early, especially against Alakazam. With at most two opposing Pokémon left, the direction depended on the opponent. In the original Foul Play games it allocated the equivalent of 10.1 switches in 151 decisions, compared with 26 actual switches. Against Alakazam it allocated 51.0 in 703 decisions, compared with 28. A single correction can move the forecast in the wrong direction in a particular endgame.

Two losses illustrate what the engine could have known at decision time. We reconstructed the player's own views and searched with 8,192 nodes, eight worlds and one thread. Actual items and outcomes were used only to audit the choices afterward. The scores below are uncalibrated estimates.

| Seed, seat, turn | What the player saw | What the replay showed |
| --- | --- | --- |
| 261170004, P1, 35 | Boosted Dragonite against Meowscarada. Meowscarada had used Triple Axel before Tornadus-T’s U-turn. A fast unboosted set could already do that. | Both versions sampled Choice Scarf in 3/8 worlds and chose Ice Spinner over switching to Heatran. Triple Axel moved first and knocked out Dragonite. Missing Scarf support fails to explain this loss. |
| 261060027, P2, 57 | Golurk on 20 HP and locked into Earthquake, Darkrai on the bench. Florges had just taken Stealth Rock damage. | All eight shipped worlds used Leftovers. A legal fast alternative appeared once in the experiment. The estimate for Earthquake fell from 99.8% to 87.4%. It still looked better than the switch. The loss does not establish that a different move could have saved the game. |

## Experimental fixes

The native hybrid accepts `--ou-uncertainty` only with `--ou-guided --ou-beliefs`. Defaults, trained weights and production pins are unchanged.

1. Apply eligible move order evidence once. The previous immediate and historical estimates could penalize a single contradiction twice. Preserve evidence across ordinary non-Speed ability announcements. Discard misleading evidence from priority overrides, exchanges and other confounders. Reapply an observed Protosynthesis or Quark Drive bonus exactly once after replacing a proposed stat spread in the damage estimate.
2. Expand missing Choice Scarf support using a compatible usage set or, for species absent from both OU sources, an alternate offensive spread validated by Showdown. The added share is capped at one eighth before historical evidence when compatible base proposals exist. Reveals override hypotheses. These synthetic sets probe Speed risk and are imperfect strategic models. The legality mask contains only eligibility flags. The pinned and newer simulator both approved the same 5,052 transformations of 6,078 source proposals.
3. In the combined experiment, reduce the initial weight on Tera and large switch menus. Ease the switch discount when only one switch remains. Keep the legal action mask and payoffs unchanged. Use the same rules against every player.

The original guided games provided 1,078 simultaneous decisions with a reply prior against Foul Play and 4,625 against Alakazam. Replaying those positions with 256 nodes reduced the three-class Brier score for ordinary moves, Tera and switches from 0.28985 to 0.28295 and from 0.23565 to 0.22794, respectively. These are development observations. On the new trajectories the corresponding values also fell, from 0.29625 to 0.28671 and from 0.26678 to 0.25840. A search allocation can match the average response mix more closely while paying too little attention to a decisive reply. Decisions within a battle are correlated, and the players encountered different positions.

## Larger blocks and longer clocks

The original tests used 16 Foul Play pairs at 1,000 ms and 64 Alakazam pairs at 50 ms per arm. Each new block used the paired teams below with seats swapped. The 480 distinct initial rosters had no exact matches in 29,080 checked prior rosters. All arms shared the same tactical preview, model files, eight worlds, one native search thread and one M3 Ultra. The opponent adapters also ran locally on CPU. The clocks are soft targets. Each rival had a fixed worker count across versions.

| Rival and block | Start seed | Pool | Pairs per arm | Target (ms) | Workers | Reference | Shipped | Combined | Evidence only |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Foul Play A | 271110000 | extended | 24 | 1500 | 24 | 35–13 | 33–15 | 40–8 | 31–17 |
| Foul Play B | 271120000 | extended | 24 | 1500 | 24 | 38–10 | 36–12 | 32–16 | 33–15 |
| Alakazam A | 271130000 | mixed | 96 | 300 | 16 | 139–53 | 147–45 | 140–52 | 141–51 |
| Alakazam B | 271140000 | mixed | 96 | 300 | 16 | 146–46 | 156–36 | 144–48 | 151–41 |

The reference used the previous OU policy. Shipped used guided search with beliefs on main `d6bee60`. The combined experimental policy was fixed before reviewing the new scores. Reference ran first in block A and shipped first in B. The combined candidate ran after both. The **evidence-only** column is a follow-up chosen after observing the combined result. It restores the shipped reply weights with [a one-line patch](ou-rivals-evidence.patch) and keeps the new belief logic. It reuses all four fixture blocks. Every score includes all saved outcomes. It supplies no independent confirmation.

| Pooled within opponent | Record | Score | Change vs shipped, points | Matched 95% interval | Win estimate Brier |
| --- | ---: | ---: | ---: | ---: | ---: |
| Foul Play reference | 73–23 | 76.04% | +4.17 | −6.25 to +14.58 | 0.15937 |
| Foul Play shipped | 69–27 | 71.88% | — | — | 0.14937 |
| Foul Play combined | 72–24 | 75.00% | +3.13 | −8.33 to +14.58 | 0.15678 |
| Foul Play evidence only | 64–32 | 66.67% | −5.21 | −15.63 to +5.21 | 0.15159 |
| Alakazam reference | 285–99 | 74.22% | −4.69 | −9.64 to +0.26 | 0.16854 |
| Alakazam shipped | 303–81 | 78.91% | — | — | 0.15269 |
| Alakazam combined | 284–100 | 73.96% | −4.95 | −9.64 to −0.26 | 0.15843 |
| Alakazam evidence only | 292–92 | 76.04% | −2.86 | −5.99 to +0.26 | 0.15174 |

Against Alakazam, the combined experiment lost ground in both blocks. Restoring the original response settings recovered eight wins, leaving the version with just the belief changes 11 wins behind shipped. Against Foul Play, restoring those settings cost eight wins. The matched differences for evidence only versus combined were +2.08 points [−1.82 to +6.25] against Alakazam and −8.33 [−18.75 to +3.13] against Foul Play. Both intervals span zero. This comparison cannot establish which individual belief change helped or hurt. Shipped had the lowest decision-weighted win estimate Brier score against Foul Play. Evidence only narrowly led that metric against Alakazam despite its lower win rate. Lower Brier is better.

For example, with two or fewer opponents remaining, Foul Play switched 72 times in 551 shipped positions against 51.3 expected from the search prior. In the combined run it switched 86 times in 507 positions against 55.2 expected. Alakazam switched 89 times in 2,186 shipped positions against 158.2 expected and 82 times in 2,001 combined positions against 182.7 expected. The next test should condition on the credibility of specific exits and observed switching behavior, with prospective positions held out for evaluating that forecast.

## Checks and limits

* All 1,920 saved games replayed with matching public events and outcomes. The audit found no unavailable orders or state mismatches across 161,365 decisions. The four versions within each block share fixtures. No repeated control game was added to the follow-up count.
* Both sides passed 157,525 non-preview state checks. In the first 12 games of every run we repeated decisions using 144 nodes, three worlds and one versus three threads, with 14,890 opposing-request mutations. The experimental sampler also ran across the full candidate replays. This verifies the fixed-work probe and player-visible state, without assuming timed search will reproduce the same move twice.
* Foul Play exceeded 1,500 ms on 15,808 of 17,335 decisions. Its block medians were 1,538–1,542 ms. Our players exceeded that target on 102 of 16,842 decisions. Every matched Foul Play pair had a late decision. No clean strict-clock comparison survives. We replayed recorded Foul Play orders and did not assume its stochastic search was deterministic.
* The Alakazam adapter reproduced all 64,995 actions including four fallback orders after invalid predictions. Our players used no fallback orders. Alakazam stayed inside 300 ms. Our side exceeded it once across 62,193 decisions. Excluding the two affected fallback pairs from the original combined versus shipped comparison left the matched interval below zero [−9.74 to −0.26 points].
* All games were local evaluations. The transferred league stayed stopped. No game counted toward training.

The score difference resamples whole four-game observations with both seats for both versions on each seed. We used 10,000 paired percentile bootstrap draws. Pooled estimates combine only blocks for the same opponent. Intervals are descriptive, without a multiple-testing correction. There is no evidence here about Pokerus, ladder rank or a live service. The two independent positive 1,000-pair promotion blocks, regression checks and the remaining release requirements still apply to any proposed successor.

## Reproducing the comparisons

[Results and per-seat scores](ou-rivals.json) include the seeds, soft clocks, timing, fallbacks and aggregate checks. The compact results exclude team data, private logs and opponent assets. From a built checkout, recompute all displayed score intervals locally.

```sh
node scripts/check-ou-rivals.mjs
```

For a new simulator run use isolated copies. Apply [the study-only referee update](ou-guided-referee.patch) before building. It binds the OU study to [Showdown 3d8b6ce7](https://github.com/smogon/pokemon-showdown/commit/3d8b6ce765e3545403a6f0e69b916681716b59ee) while retaining the original model revision. That was upstream HEAD at the December 27 check. The November 2026 OU usage input at 1695 remained pinned. Apply the evidence-only patch in a separate copy for the follow-up. Follow the [engine setup](ou-guided-field.md#reproducing-the-referee-test) and run the additional checks below.

```sh
node scripts/check-ou-reserve.mjs
node scripts/check-native.mjs 12 --ou --guided --uncertainty
```

Build the player command with `ouBaselineCommand()` for reference or `guidedOUCommand()` for shipped from `dist/src/models.js`. Append `--worlds 8 --threads 1` to each and add `--ou-uncertainty` to the guided command for the last two versions. Use the [benchmark harness](../src/benchmark.ts) with format `gen9ou`, the listed pool, workers, pairs, budget and seed, plus `--a search --trace --keep all`. Pass the player and opponent as JSON argument arrays via `--a-command` and `--b-command`. Use only authorized local copies with networking disabled.

* [Foul Play](https://github.com/pmariglia/foul-play/tree/8f541f80f91f960603673796559f796b10ccf0fb) used [the CPU adapter](../bench/foul_play.py), a frozen offline cache and one search thread.
* [Metamon](https://github.com/UT-Austin-RPL/metamon/tree/0a00a759c9a4382a2877088d828302ec294a05a5) used Alakazam epoch 8 with [the CPU adapter](../bench/metamon_opponent.py) and `--strict-mask`.

Time-limited search can vary on the same machine. The recorded seat scores reproduce the statistics exactly. A new run can produce different choices.
