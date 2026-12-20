# Opponent inference and search

All games used [the checked Showdown simulator](https://github.com/smogon/pokemon-showdown/tree/fffbaec21d70695badea6bdf6b6c2d2747c56954) for Gen 9 Random Battle singles on December 20, 2026. Each row uses **1,000 separate team pairs**. We played both seats, reset the players each game and replayed all accepted inputs. Intervals resample the two games of a matchup together 10,000 times. There were no draws.

| Player | Opponent | Wins | Losses | Score | Paired 95% interval | Evidence |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| One turn with set inference | Tactical | 1,055 | 945 | 52.75% | 50.90–54.50% | [Report](inference/summary.json) · [Pairs](inference/pairs.jsonl) |
| Tree search | Tactical | 1,689 | 311 | 84.45% | 82.90–86.00% | [Report](search/summary.json) · [Pairs](search/pairs.jsonl) · [Audit](search/audit.json) |
| Tree search | Foul Play | 1,237 | 763 | 61.85% | 59.75–63.90% | [Report](foul/summary.json) · [Pairs](foul/pairs.jsonl) · [Audit](foul/audit.json) |
| Tree search | Laplace 1.1 | 1,521 | 479 | 76.05% | 74.25–77.85% | [Report](laplace/summary.json) · [Pairs](laplace/pairs.jsonl) · [Audit](laplace/audit.json) |

Inference alone had a modest advantage. Search won **23.7 percentage points more games than Foul Play** in this local test, with a paired 95% interval of 19.5 to 27.8 points for the difference. This result applies to these versions, settings, rules and time limits. A ranking across untested bots, private weights, human opponents or other formats would require additional evidence.

## Budgets and recovery

The native search used [revision 0c53ea9](https://github.com/GavinCouch/pokemon-battle-bot/tree/0c53ea9) after a defensive typing correction. The run against Tactical used 3,072 simulations across six team samples per nontrivial decision. Public-bot comparisons used eight samples and a **soft 100 ms** budget per player, one search thread each. Both players ran on the same Apple M5 Pro. Multiple independent games shared the machine. The actual time a player used could differ from the target. Timed results can change across runs.

| Opponent | Our median / 95th percentile | Their median / 95th percentile | Our overruns | Their overruns |
| --- | ---: | ---: | ---: | ---: |
| Foul Play | 98.66 / 105.85 ms | 93.82 / 108.17 ms | 16,875 of 68,519 | 13,169 of 69,673 |
| Laplace 1.1 | 98.57 / 102.94 ms | 104.80 / 169.52 ms | 10,133 of 64,860 | 39,377 of 67,731 |

Search used no fallback in any of the three runs. Foul Play's adapter recovered once from an unavailable Tera request and once from a missing Revival Blessing target. Giving Foul Play both games reduces our score to **61.75%** (59.70–63.80%). Laplace's adapter supplied a Revival Blessing target once. Giving it that game changes our score to **76.00%** (74.20–77.80%). Showdown may reject an initially offered switch when hidden trapping is revealed. The recorder checks the replacement request and replays the correction too. See the [adapter versions and settings](../../bench/README.md).

## Lessons from losses

The [Tactical loss log](search/losses.jsonl), [Foul Play loss log](foul/losses.jsonl) and [Laplace loss log](laplace/losses.jsonl) record the largest drop between our estimated win chances for consecutive choices, with the final result included. A tag describes a visible event in that interval. Multiple things can happen at once. An event alone does not establish a mistake or an unavoidable loss.

| Replay | Decision | What happened |
| --- | --- | --- |
| [Turn 35](reviews/420183437-2.json.gz) | Deoxys-Defense used Night Shade | A critical Close Combat knocked it out before it could attack. Stealth Rock left Dodrio in range of Extreme Speed. |
| [Turn 33](reviews/420183782-2.json.gz) | Choice Scarf Chandelure stayed in | Its only available attack, Fire Blast, missed Okidogi. Search estimated 89% for the attack and 55% for the switch. |
| [Turn 20](reviews/420183196-1.json.gz) | Plusle knocked out Dragon Tera Torkoal | The previously unseen Conkeldurr was at full health with Mach Punch. The score fell from 83% to 3% after the reveal. |
| [Turn 38](reviews/420183812-2.json.gz) | Avalugg used Rapid Spin again | Comfey activated Fairy Tera, recovered with Draining Kiss, then set up Calm Mind. |
| [Turn 26](reviews/420183772-1.json.gz) | Vikavolt used Thunderbolt | Hydrapple's Assault Vest mattered. Earlier turns lacked the recovery or recoil expected from other candidate items. |
| [Turn 34](reviews/420183672-1.json.gz) | Hariyama used Steel Tera and Knock Off | Heracross used Close Combat. A deterministic pair of simulated players had been too predictable. |

For Foul Play, the largest declines included 89 incoming critical hits, 81 missed attacks, 90 opposing switches and 61 opposing Tera uses. We lost 78 games with Tera unspent. Among 7,161 decisions estimated between 70% and 80%, the average estimate was 74.7% and 85.3% eventually won. The overall Brier score was 0.16879, with lower values better. These counts weight long games more heavily because every scored decision contributes.

### Check an endgame independently

`node scripts/endgame.mjs 16384` loads the completed Hariyama game after verifying the replay. For a separate post-game analysis, the Showdown referee holds both real teams fixed and varies the last pair of commands and the random draws. No playing policy receives either the teams or the result. Compare Close Combat with and without Steel Tera against Facade and Close Combat. All four pairings resolve immediately. The [recorded matrix](reviews/endgame.json) lists Hariyama's win fraction in each case and the mixing probabilities that make the two choices equally good for the other player. The estimated value is **54.01%** over 65,536 trials, with Steel Tera used 43.69% of the time. This describes the restricted two-by-two game. The original timed search assigned 76.2% to its chosen line.

## Verification and reproduction

The saved pair files contain both outcomes and turn counts per matchup. `npm test` recomputes the summaries, intervals and loss counts. Six extra full replays above support the case reviews. The [regression fixtures](examples/) cover Tera, Wish, Healing Wish, Lunar Dance, a delayed attack and mid-turn Roost.

After further reconstruction fixes in [579238b](https://github.com/GavinCouch/pokemon-battle-bot/tree/579238b), the native simulator reproduced 574,307 public messages from the Tactical comparison, 665,988 from Foul Play and 640,942 from Laplace without a mismatch. The separate player-view checks found no differences in offered actions over 57,467, 68,519 and 64,860 requests respectively. They checked 327,552, 388,650 and 369,570 defensive types across sampled worlds. On a subset of 1,099 decisions, altering the other seat's private request and switching from one to three threads produced identical fixed-work results. These tests check the recorded paths. They cannot certify every possible branch.

Follow [the build guide](../../docs/search.md) and [opponent setup](../../bench/README.md). Examples assume Cargo's default target directory and the reviewed simulator pin. `--current` additionally requires the pin to match the live repository. For historical runs leave it off. A timed rerun can give different choices. To replay an exact loss, use `npm run replay -- benchmarks/stage-4/reviews/420183672-1.json.gz`.

```sh
export PYTHONHASHSEED=0 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
npm run benchmark -- --a inference --b tactical --pairs 1000 --seed 4201000 \
  --budget 1000 --workers 4 --out runs/check-inference
npm run benchmark -- --a s4 --b tactical --pairs 1000 --seed 420171000 \
  --a-command '["engine/target/release/search","--nodes","3072","--worlds","6"]' \
  --budget 100 --workers 4 --keep all --trace --out runs/check-search
npm run benchmark -- --a s4 --b foul --pairs 1000 --seed 420183000 \
  --a-command '["engine/target/release/search","--worlds","8"]' \
  --b-command '["runs/opponents/foul-env/bin/python","bench/foul_play.py","runs/opponents/foul"]' \
  --budget 100 --workers 9 --keep all --trace --out runs/check-search-foul
npm run benchmark -- --a s4 --b laplace11 --pairs 1000 --seed 420191000 \
  --a-command '["engine/target/release/search","--worlds","8"]' \
  --b-command '["runs/opponents/laplace-env/bin/python","bench/laplace.py","runs/opponents/laplace"]' \
  --budget 100 --workers 5 --keep all --trace --out runs/check-search-laplace
node scripts/audit.mjs runs/check-search-foul
node scripts/parity.mjs --replays runs/check-search-foul
node scripts/check-native.mjs --replays runs/check-search-foul
```
