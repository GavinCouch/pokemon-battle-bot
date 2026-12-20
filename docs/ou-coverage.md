# Gen 9 OU opponent sets

## What the engine uses

At preview the opponent's species are public. Their moves, stats, items and Tera types are still unknown. For each search simulation, the engine restores what has been revealed and draws a possible set for the remaining information. The first choice is an empirical set from 125,000 independent, legal OU Battle Factory teams. This covers 55 species and preserves the associations between moves, items, abilities and stats.

For less common species the engine now has a second source. The [generator](../scripts/ou-usage-sets.mjs) processes the [November 2026 Smogon OU aggregate file at cutoff 1695](https://www.smogon.com/stats/2026-11/chaos/gen9ou-1695.json). It draws abilities, spreads, held items and Tera types by frequency. It samples moves without replacement, giving higher odds to common moves and penalizing moves that conflict with the item or investment. Every candidate must pass Showdown’s Gen 9 OU validator. There are 18,493 accepted samples, 14,538 distinct sets and 291 species. The current rules excluded Roaring Moon.

For a species already covered by the first source, [the sampler](../engine/src/priors.rs) uses the extended data only if it can explain observed facts better. A revealed move stays on the simulated set even if it appears on none of the sampled sets. The usage data is a collection of marginal frequencies. A legal combination generated from it can still be strategically poor or rare. The opponent may have a set outside either source.

Rebuild after reviewing the source hash and month. The input file can be passed as the first argument for an offline build. Rebuild the native workers to embed the new sample.

```sh
node scripts/ou-usage-sets.mjs
npm run engine:build
npm run engine:test
```

## Independent test teams

The benchmark’s original test pool is unchanged. Two other choices give each seed a distinct pair of team indices. Replays record the exact indices. The two players exchange seats on the second game. No team indices or simulator seeds enter the player's view.

- `--ou-teams extended` draws additional Battle Factory OU teams.
- `--ou-teams mixed` brings in two members per side from UU, RU, NU or PU factory teams before validation. Each whole team must pass OU rules. This stresses the hidden-set model with less common opponents. It is a synthetic test and does not estimate the distribution of ladder teams.

In [2,000 mixed-team games](../benchmarks/stage-6/ou/coverage/), search with the extended sample won 56.70% against search with the original sample alone. The paired 95% interval was 54.75–58.70%.

Neither pool draws any sets from the file used by the search engine. Use `search-reference` alongside `search` with an explicit `--b-command` to compare two native binaries with identical preview handling.

```sh
npm run benchmark -- --format gen9ou --ou-teams mixed --a search --b tactical \
  --pairs 5 --seed 84244300 --trace --keep all --out runs/mixed
node scripts/audit.mjs runs/mixed
node scripts/parity.mjs --replays runs/mixed
node scripts/check-native.mjs --replays runs/mixed
```

## Learning from turn order

The experimental [Speed estimator](../benchmarks/stage-6/ou/speed/) reweights candidate sets after ordinary attacks. It tracks possible ties, priority and effects that can change move order. In two 2,000-game tests the evidence changed about 1% of post-preview predictions. On changed positions the most likely Speed was correct more often. The linked report explains the sample restrictions and how to enable the option.
