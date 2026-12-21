# Which decisions actually changed?

All players received the same **5,307 post-preview observations** from [128 local Gen 9 OU games](positions.jsonl), with 5,216 decisions offering at least two legal orders. The original game always proceeds along its recorded path, even after a disagreement. The comparison uses the controlled seat from the original focused-reply test, alternating P1 and P2 on each pair. It gives each worker 1,024 simulations across eight opponent teams. The [reference](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85) reproduced every order in a second run.

| Local player | Changed | Of non-forced | Tera alone | To switch | From switch | Other switch | Other move |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Identical reference](decision-same.json) | 0 | 0.00% | 0 | 0 | 0 | 0 | 0 |
| [Opponent behavior](decision-behavior.json) | 520 | 9.97% | 15 | 63 | 76 | 25 | 341 |
| [Counterfactual regret](decision-cfr.json) | 1210 | 23.20% | 31 | 217 | 160 | 79 | 723 |
| [Endgame](decision-ending.json) | 2 | 0.04% | 0 | 0 | 0 | 0 | 2 |
| [Focused replies](decision-focus.json) | 702 | 13.46% | 22 | 153 | 62 | 40 | 425 |
| [Regret matching](decision-mix.json) | 1419 | 27.20% | 29 | 249 | 148 | 164 | 829 |
| [Spread inference](decision-spreads.json) | 507 | 9.72% | 12 | 71 | 60 | 61 | 303 |
| [Tera timing](decision-tera.json) | 251 | 4.81% | 16 | 39 | 38 | 13 | 145 |
| [Information sets](decision-information.json) | 975 | 18.69% | 19 | 135 | 129 | 124 | 568 |
| [Neural PUCT](decision-puct.json) | 909 | 17.43% | 25 | 148 | 94 | 129 | 513 |
| [Transformer](decision-attention.json) | 599 | 11.48% | 9 | 70 | 85 | 61 | 374 |
| [Population training](decision-population.json) | 671 | 12.86% | 18 | 84 | 84 | 73 | 412 |
| [Diverse rosters, 500 updates](decision-diverse.json) | 695 | 13.32% | 22 | 80 | 90 | 69 | 434 |
| [Learned dynamics](decision-dynamics.json) | 351 | 6.73% | 14 | 38 | 51 | 38 | 210 |
| [Tera value](decision-spend.json) | 20 | 0.38% | 20 | 0 | 0 | 0 | 0 |
| [Diverse rosters, 1,500 updates](decision-rosters.json) | 697 | 13.36% | 21 | 84 | 87 | 71 | 434 |
| [Continuation policy](decision-continuation.json) | 807 | 15.47% | 17 | 142 | 88 | 132 | 428 |
| [Reply adjustment](decision-response.json) | 122 | 2.34% | 3 | 28 | 17 | 7 | 67 |

A Tera toggle for the same move counts only in **Tera alone**. Switching between two reserves counts only under **Other switch**. Changing the move and the Tera flag together counts under **Other move**. The five categories sum to the number of changes.

The Tera timing experiment changed 251 orders, including 16 switches between ordinary and Terastallized versions of the same move. Changing how a search spends its work can shift unrelated decisions too. The endgame experiment changed two orders here. A [separate replay test](https://github.com/GavinCouch/pokemon-battle-bot/tree/222c091/docs/research/decisions.md) looks for more last-pair decisions and plays both branches out. It also replays all 336 continuations of close Tera decisions changed by the learned model.

## Verification

Build the project and install the pinned simulator. Run this check from the repository root.

```sh
npm run build
d=benchmarks/research/choices
node scripts/choice-corpus.mjs verify "$d/positions.jsonl" "$d/decision-same.json" \
  "$d/decision-behavior.json" \
  "$d/decision-cfr.json" \
  "$d/decision-ending.json" \
  "$d/decision-focus.json" \
  "$d/decision-mix.json" \
  "$d/decision-spreads.json" \
  "$d/decision-tera.json" \
  "$d/decision-information.json" \
  "$d/decision-puct.json" \
  "$d/decision-attention.json" \
  "$d/decision-population.json" \
  "$d/decision-diverse.json" \
  "$d/decision-dynamics.json" \
  "$d/decision-spend.json" \
  "$d/decision-rosters.json" \
  "$d/decision-continuation.json" \
  "$d/decision-response.json"
```

The [reader](../../../src/choice-corpus.ts) regenerates both teams and every public event from seeds and recorded orders. It checks the 53,996 public events by game hash and recomputes the digest of the histories, legal options and player views. It verifies the reported examples against their legal orders, compares reference order digests and checks the category counts. Repeating the [worker comparison](../#did-the-decision-change) additionally requires the original binaries and policies. The archive does not execute paths found in data files.

Each report records at most the first eight examples. These are repeated observations from related turns. The percentages measure agreement with one player on those histories. Only independent [head-to-head games](../) can establish a change in playing strength.
