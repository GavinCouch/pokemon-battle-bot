# Does copying the search player improve it?

**The student predicted more of the teacher’s moves, but won fewer battles.** In [2,000 local Gen 9 Random Battles](summary.json) the student won 941 and lost 1,059. Its score was **47.05%**, with a paired 95% interval of **45.00–49.05%**. The app keeps the original self-play actor.

## Training examples

The [converter](../../../scripts/replay-teacher.mjs) replayed 8,000 local games. It collected the guided player's private observations and choices against search, the standalone policy and Foul Play, plus both players' observations from the [sampling comparison](../sampling/). The labels include the search estimate and final result. The model only receives the actor’s view and its legal action mask. The [source manifest](labels.json) lists the seed ranges and digests.

Of 345,976 examples, 328,849 were used to learn from recorded choices and 17,127 to validate. Both games of a pair went to the same split. After 10 epochs, agreement rose from 67.39% to 69.84% and negative log likelihood fell from 3.156 to 0.873. The validation Brier score for game outcome fell from 0.16783 to 0.16644. The recorded search estimate scored 0.16404. [Training log](training.jsonl)

## Playing the student against the original

Both players used the same search at [89b9ff8](https://github.com/GavinCouch/pokemon-battle-bot/tree/89b9ff8), eight sampled teams, a 1,024 simulation target, the same value network, stratification, disguise detection and an opponent policy weight of 0.72. Replacing the actor changes the weights on both sides of each simulated matchup. It can change the set of moves explored even when the top predicted move is identical.

The 1,000 new seeds started at 51,537,000. Each seed was played twice with players swapped. The student won both in 185 pairs, split 571 and lost both in 244. Neither player needed a fallback. The local simulator verified all 2,000 games and reproduced 689,051 public messages, including the effects of 133 corrected orders. The native state checks covered 71,523 decisions, 403,491 type checks, 551 boost checks and 439 checks with changed opponent data. The student took a median of 17.88 ms per decision and the original took 19.04 ms. The 100 ms field was a timing reference. Training and evaluation were local.

[Pairs](pairs.jsonl) · [Losses](losses.jsonl) · [Audit](audit.json) · [Calibration](calibration.json)

## Repeating the experiment

Follow the [training setup](../../../docs/learning.md#learning-from-recorded-searches). The following recipe requires the four full local runs, including replays and trace files. Filenames below are examples. Use the seats and seeds in the source manifest. The student weight file used for the match had SHA-256 `1648a95223674251146d5253ba1016823ce13c5388176c31924645d042a88df3`. The repository retains the metrics and run settings. Repeating time-limited teacher games may yield different examples and weights.

```sh
node scripts/replay-teacher.mjs runs/recorded.bin 1000 9913000 \
  a@runs/s5-guide a@runs/s5-joint ab@runs/s5-strata a@runs/s5-foul
python learning/imitate.py runs/recorded.bin --init models/random/policy.safetensors \
  --out runs/student.safetensors --seed 57832 --epochs 10 --device cpu --threads 2 --batch 1024 --lr 0.00015
COMMON='"--nodes","1024","--worlds","8","--value","models/random/value.safetensors","--stratified","--illusion","--reply-weight","0.72"'
npm run benchmark -- --pairs 1000 --workers 1 --budget 100 --seed 51537000 --a engineA --b engineB \
  --a-command "[\"engine/target/release/hybrid\",\"--policy\",\"runs/student.safetensors\",$COMMON]" \
  --b-command "[\"engine/target/release/hybrid\",\"--policy\",\"models/random/policy.safetensors\",$COMMON]" \
  --keep all --trace --out runs/compare-student
```
