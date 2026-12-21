# Gen 9 OU against public opponents

Every test here uses the local Showdown referee, 1,000 team pairs and both seats per pair. Intervals are paired 95% bootstrap intervals, with ties scoring half. Actual decision times include communication with local worker processes. Each comparison runs on an Apple M5 Pro alongside other jobs. The targets are soft.

## Metamon Alakazam

The [earlier search player](https://github.com/GavinCouch/pokemon-battle-bot/tree/a80ddd2) uses eight sampled teams. It chooses its lead by matchup and uses a heuristic for later positions. These measurements predate the learned OU guide. The [local adaptation](../../../../bench/metamon.md) of Alakazam uses the public epoch-eight model, one CPU inference thread, a temperature of one and random leads without a preview network. The results apply to that configuration. Small numerical differences from the original GPU execution are possible.

### Strict mask

Our player won [1,177 of 2,000 games](alakazam-strict/summary.json), a score of **58.85%** [56.80, 60.85]. There were no ties or fallbacks. Lowering the probability floor for masked choices to zero prevents invalid draws. The official default uses a positive floor.

Both players received the same 100 ms target. The medians were 107.81 ms for our player and 128.03 ms for Alakazam. The 95th percentiles were 207.10 and 768.51 ms. Our player exceeded the target on 67,275 of 84,517 decisions. Alakazam exceeded it on 48,628 of 86,536. The harness resumed from 1,441 completed games following interruptions. Every saved match was checked against the local referee. The [replay audit](alakazam-strict/parity.json) compared 838,825 messages with no rejections or mismatches. [State reconstruction](alakazam-strict/native.json) covered 82,517 post-preview requests and 473,463 type checks.

[Pairs](alakazam-strict/pairs.jsonl) · [Losses](alakazam-strict/losses.jsonl) · [Audit](alakazam-strict/audit.json)

### Default sampling

Keeping the default probability floor yielded [1,237 wins in 2,000 games](alakazam/summary.json), **61.85%** [59.85, 63.80] on the same team draws. Read the strict-mask result first. The opponent [fell back to a random legal order](alakazam/fallbacks.json) 226 times in 207 games. Our search never needed a fallback. Awarding all 207 games to the opponent leaves [1,100 wins](alakazam/audit.json), **55.00%** [52.95, 57.05]. This is a sensitivity check. Neither result measures the effect of changing our own engine.

Median time for search and Alakazam was 108.40 and 144.70 ms. The 95th percentiles were 211.03 and 785.31 ms. Search passed the target 66,916 times in 83,456 decisions and Alakazam 51,588 times in 85,708. This run resumed after 1,154 games. The [referee](alakazam/parity.json) matched 831,549 public messages and [state checks](alakazam/native.json) covered 81,456 post-preview requests.

[Pairs](alakazam/pairs.jsonl) · [Losses](alakazam/losses.jsonl) · [Affected games](alakazam/fallbacks.jsonl)

### Reproduction

Build the search worker from [a80ddd2](https://github.com/GavinCouch/pokemon-battle-bot/tree/a80ddd2/engine), save it under `runs/ou-search`, then use the [opponent setup](../../../../bench/metamon.md) and the current referee. Use `--resume` only to recover a run with the same identity and unchanged binaries. The same seed block produces the same team draws, while the timed search can explore different paths.

```sh
export PYTHONHASHSEED=0
npm run benchmark -- --format gen9ou --a search --b alakazam-strict \
  --pairs 1000 --workers 1 --seed 8202240 --budget 100 --keep all --trace \
  --a-command '["runs/ou-search","--worlds","8"]' \
  --b-command '["runs/opponents/mm/bin/python","bench/metamon_opponent.py","Alakazam","runs/opponents/alakazam.pt","--strict-mask"]' \
  --out runs/alakazam-strict
node scripts/audit.mjs runs/alakazam-strict
node scripts/parity.mjs --replays runs/alakazam-strict --save
node scripts/check-native.mjs --replays runs/alakazam-strict --save
```

To use default sampling, omit the `--strict-mask` argument from the opponent command, change `--b` to `alakazam` and use `runs/alakazam` for all output and audit paths.

Pokerus remains unverified. A test against one of its published teams would assess that team with the selected local player. A direct comparison requires the actual runnable Pokerus policy.
