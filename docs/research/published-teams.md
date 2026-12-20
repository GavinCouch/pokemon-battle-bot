# Testing with published Gen 9 OU teams

**Pokerus head-to-head result remains unverified.** The [author's account and team examples](https://www.smogon.com/forums/threads/pokerus-selfplay-teambuilder-bot-reached-1-on-gen9-ou-ladder.3790884/) describe a private player. A team paste cannot reproduce its policy or Tera timing. This branch evaluates two other players using the following seven disclosed lineups as local fixtures. No Pokerus player, private weights or online matches are involved.

- [November sample](https://pokepast.es/9f2601a00e667d95)
- [Latios semi-stall](https://pokepast.es/a235efc1f44d9111)
- [Specs Val](https://pokepast.es/352c522760167a20)
- [Double Trick + Moltres](https://pokepast.es/0184cabeeb565801)
- [Banded Pult + Garg](https://pokepast.es/a89eca37682ea63e)
- [Veil](https://pokepast.es/2820c537844f93be)
- [Glimmora](https://pokepast.es/d975bc8f7976c354)

The importer checks each normalized paste against a fixed hash before parsing it. The Veil text omits move prefixes. Only that exact version can receive a repair, and all 24 move names must be recognized. Each roster must pass a Gen 9 OU validation before and after a round trip through Showdown's team format. Of 42 Pokémon, 19 invest EVs in more than three stats. No model trains on this test fixture directory.

## Test locally

Build the app's [OU player](../ou-learning.md) and [Foul Play with OU caches](../../bench/README.md#search-opponents). The first command below is an explicit download step for missing public team text. Existing files are verified in place. The checks, player decisions, matches and replay analysis all work offline.

```sh
node scripts/prepare-team-samples.mjs
node scripts/check-team-samples.mjs
PYTHONHASHSEED=0 npm run benchmark -- --format gen9ou --ou-teams pokerus-teams \
  --a search --b foul --budget 100 --pairs 1000 --workers 2 --seed 95100000 \
  --keep all --trace --out runs/samples-foul \
  --a-command '["engine/target/release/hybrid","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/opponents/foul-env/bin/python","bench/foul_play.py","runs/opponents/foul"]'
node scripts/audit.mjs runs/samples-foul
node scripts/battle-breakdown.mjs runs/samples-foul
```

Player A runs the [a166b85 OU engine](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85). Player B runs [Foul Play at 8f541f8](https://github.com/pmariglia/foul-play/tree/8f541f80f91f960603673796559f796b10ccf0fb). Each published lineup faces 142 or 143 fresh Battle Factory draws. Both players get a turn with the published roster and a turn against it using the same initial seed. Both request the same time budget. Timing, upstream search overhead, repeat lineups and the adaptation to local play limit generalization.

The breakdown reports scores with and against each lineup and a paired bootstrap interval. It counts Tera use, timing, immediate faints and the final member. An action followed by a faint may save a teammate, trigger recoil or be the least bad option. These counts describe the game logs. A causal test of timing requires its own isolated player comparison.

Any future direct test requires an authorized runnable Pokerus release. Keep the test offline, use both seats on at least 1,000 fresh pairs under equal budgets, verify every replay and repeat a positive result on new seeds. Record the opponent revision, inference settings and fallback rates.
