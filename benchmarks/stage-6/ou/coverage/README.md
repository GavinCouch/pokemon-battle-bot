# Gen 9 OU with less common opponents

**The expanded sampler won 1,134 of 2,000 games.** Both players used identical team preview, plain search, eight samples and a fixed target of 1,024 simulations. The wider prior scored **56.70%**, paired 95% interval **54.75–58.70%**. It swept 278 pairs, split 578 and lost both games in 144. Both sides completed every game without fallbacks or unavailable orders.

The [sampler](../../../../docs/ou-coverage.md) can now use the 291-species usage table when the usual 55-species team draw is missing or contradicted. Each synthetic test team includes two members from lower-tier factory pools. Every team passed Gen 9 OU validation. This intentionally stresses coverage and does not estimate a ladder win rate. The extension can still encounter sets outside these samples.

[Summary](summary.json) · [Paired results](pairs.jsonl) · [Losses](losses.jsonl) · [Audit](audit.json)

## Verification

The simulator reproduced 791,112 public messages across 68,400 turns with no mismatch. We checked 77,977 native requests, including 444,987 type checks, 3,516 boost checks and 329 checks on hidden information. The extended model took 9.44 ms at the median and 66.01 ms at the 95th percentile compared with 8.63 and 57.14 ms for the original. There were 1,409 and 962 decisions over the 100 ms reference respectively. The fixed simulation budget left the clock uncapped.

## Reproduce

Build [the original native search](https://github.com/GavinCouch/pokemon-battle-bot/tree/a80ddd2) separately and copy it to `runs/search-original`. Build [the expanded variant](https://github.com/GavinCouch/pokemon-battle-bot/tree/e26b966) and use that checkout’s local benchmark scripts. The original upstream check is dated in the summary. The following command runs offline.

```sh
npm run benchmark -- --format gen9ou --ou-teams mixed --a search --b search-reference \
  --pairs 1000 --seed 84247000 --workers 1 --budget 100 --trace --keep all --out runs/ou-mixed \
  --a-command '["engine/target/release/search","--worlds","8","--nodes","1024"]' \
  --b-command '["runs/search-original","--worlds","8","--nodes","1024"]'
node scripts/audit.mjs runs/ou-mixed
node scripts/parity.mjs --replays runs/ou-mixed
node scripts/check-native.mjs --replays runs/ou-mixed
```
