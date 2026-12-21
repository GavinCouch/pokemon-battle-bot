# Testing unusual Gen 9 OU EV spreads

This is an evaluation-only branch. The goal is to see how the [spread inference player](https://github.com/GavinCouch/pokemon-battle-bot/blob/39daf8f/docs/research/search/spreads.md) handles investments missing from its tables. The referee can load these test rosters. The players receive the standard private Showdown views. Each player controls both rosters in separate games with the same matchup seed.

## Which allocations?

Use [November 2026 weighted OU statistics](https://www.smogon.com/stats/2026-11/chaos/gen9ou-1695.json), normalized to effective multiples of four. Retain spreads that invest in four or more stats and use all 508 effective EVs. Require a weight under 0.5% of the species' total for that allocation and nature. Exclude every allocation appearing under **any** nature in the Factory, usage or experimental spread tables for that species. Keep up to 64 of the most frequent remaining allocations per species and nature. The resulting [test data](allocations.json.gz) contains 7,230 entries across 55 species.

[Start with a legal OU Factory team](../../../src/formats.ts). Change exactly three members, keeping their original nature, moves, ability, item, IVs and Tera type. Move between 24 and 160 EVs per changed member. Limit the change in each attacking stat to 64 and preserve zero Speed investment on minimum-Speed sets. When there are too few suitable changes, draw another roster. Validate the packed team after the changes.

The [roster audit](draws.json) found 2,000 distinct teams across the 1,000 held-out pairs beginning at seed 94000000. It compared the original and modified sets field by field. The 6,000 changes involved 1,070 distinct species and allocation combinations covering 54 species. Speed EVs increased 1,185 times and decreased 2,846 times. This skew favors bulkier investments. No conclusion about ladder performance follows from this artificial distribution. Usage aggregates do not establish that a particular combination of moves and EVs was played together. The exclusion check covers the three frozen prior tables, not every past training observation.

## Results

The [spread inference player](spreads/summary.json) won 1,009 games and lost 991 at 50 ms per side. Its 50.45% score has a paired 95% bootstrap interval of 48.45% to 52.45%. It won 50.4% in the first seat and 50.5% in the second. The two-sided [paired sign-flip probability](spreads/stability.json) was 0.694. This stress test does not establish a gain.

Both players ran on the same Apple M5 Pro under load. Median times were 63.22 and 62.61 ms. The 95th percentiles were 165.27 and 160.31 ms. There were no fallbacks or corrected orders. The [referee](spreads/parity.json) matched all 790,278 public messages. The [native checks](spreads/native.json) covered 77,989 decisions, 444,699 types, 5,118 boosts and 602 comparisons after changing hidden data.

[Paired outcomes](spreads/pairs.jsonl) · [Losses](spreads/losses.jsonl) · [Audit](spreads/audit.json)

## Reproduce

Use a local copy of the [held-out profile generator's input table](https://github.com/GavinCouch/pokemon-battle-bot/blob/39daf8f/models/ou-spreads.json.gz) at `runs/ou-spreads.json.gz`. Save the linked Smogon statistics as `runs/usage.json`. Both input digests are checked. The checked-in fixture data can also be used directly.

```sh
npm run build
node scripts/rare-spreads.mjs runs/usage.json runs/ou-spreads.json.gz
node scripts/audit-rare.mjs runs/ou-spreads.json.gz 94000000 1000
npm test
```

Build the candidate from [39daf8f](https://github.com/GavinCouch/pokemon-battle-bot/tree/39daf8f) and reference from [a166b85](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85). Save them under the names in the following commands. Both use identical OU policy and value files and a soft 50 ms allowance. The common training models never read the fixture table.

```sh
npm run benchmark -- --format gen9ou --ou-teams rare --pairs 1000 --seed 94000000 \
  --workers 1 --budget 50 --keep all --trace --out runs/rare-spreads \
  --a search --b search-reference \
  --a-command '["runs/spread1","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72","--spread-beliefs"]' \
  --b-command '["runs/main16","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/audit.mjs runs/rare-spreads
node scripts/parity.mjs --replays runs/rare-spreads --save
node scripts/check-native.mjs --replays runs/rare-spreads --save
```

This stress test is separate from the two positive, independently seeded comparisons against the current player required for promotion.

## Focused replies as a separate regression check

On [2,000 new teams](focus-draws.json), we changed 6,000 allocations. Of the 4,073 speed changes, 1,207 increased Speed and 2,866 reduced it. Both players used the standard OU set sampler. We changed only how search explores opposing actions, keeping the same executable, policy and evaluator.

The [focused player](focus/summary.json) won 1,177 of 2,000 games, **58.85%** [56.90%, 60.80%], without ties, fallbacks or corrected orders. The [seat scores](focus/stability.json) were 58.90% and 58.80%. Removing any consecutive block of 100 pairs left the score above 58.27%. This tests robustness on unusual builds. It does not establish that search inferred the exact EVs.

We used two workers on a shared M5 Pro and the companion's 120 ms Eco target. Median latencies were 129.55 and 129.57 ms, and the 95th percentiles reached 235.73 and 237.30 ms. Each side had a single search thread. [The referee](focus/parity.json) reproduced 830,494 public messages. [Native checks](focus/native.json) covered 81,829 decisions, 468,915 types, 5,914 boosts and 500 altered hidden-state comparisons.

[Matched outcomes](focus/pairs.jsonl) · [Losses](focus/losses.jsonl) · [Turn audit](focus/audit.json)

To reproduce, use the same `runs/main16` binary on both sides of the command above. Keep the eight samples and model arguments, replace `--spread-beliefs` on player A with `--focus-replies` and change only the seed to 94001000, the worker count to two, the time target to 120 and the output location to `runs/rare-focus`. Repeat the audits on the new directory.
