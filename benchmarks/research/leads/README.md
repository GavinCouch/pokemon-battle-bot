# Does a learned lead improve OU play?

**Inconclusive.** The learned lead with a usage-weighted opponent prior won 990 games and lost 1,010. Its score of **49.50%** has a paired 95% interval of **47.70–51.30%**. The existing lead selector stays in the app.

## Training

[Collect four outcomes per matchup](../../../docs/ou-learning.md#isolating-the-value-of-a-lead) to compare lead pairs with teams and player settings fixed. We collected [512,000 local games](collection.jsonl) starting at seed 86400000, including 84 games cut short at the turn limit. After discarding incomplete quartets and 57 repeated team pairings, the split held 102,295 training groups, 12,787 validation groups and 12,787 test groups. The [trainer](../../../learning/train_lead.py) chose epoch seven on validation error. Accuracy on 21,218 decisive test comparisons was 52.63%. This measures pairwise prediction in the fast simulator. Actual preview play chooses among six leads and faces uncertain replies.

[Training record](training.jsonl) · [Frozen opening network](model.json). The generated training CSV has SHA-256 `b52006ad5c9ae1d36c8a3d8b2de69c3b426f92e53bc43d2c74e9a43e3698d866`.

## Held-out Showdown comparison

Both players used the same OU policy at update 1,000, transferred value model and search settings after preview. We used fresh extended Factory teams for 1,000 seat-swapped pairs and a fixed 1,024 simulations across eight sampled teams. The learned selector ran through an extra local worker. Median latencies were 26.02 and 22.45 ms, with 95th percentiles of 135.71 and 130.03 ms. The 100 ms setting measures overruns here. The simulation target controls work. Both players completed all requests without fallback or correction.

The [preview audit](openings.json) independently reproduced all 4,000 preview choices from the corresponding player views. The two methods chose a different lead for 1,200 of 2,000 rosters. Every game input and result agreed across the two plays of an unchanged matchup.

| Rosters where the lead differed | Pairs | Wins | Losses |
| --- | ---: | ---: | ---: |
| Neither | 153 | 153 | 153 |
| One | 494 | 489 | 499 |
| Both | 353 | 348 | 358 |

The second simulator matched all 841,608 public battle events. A separate player-view check reconstructed 83,464 post-preview requests, including 413 hidden-information checks. No change to the app follows from this trial.

[Summary](summary.json) · [Pairs](pairs.jsonl) · [Losses](losses.jsonl) · [Audit](audit.json) · [Public events](parity.json) · [Player requests](native.json)

## Reproduce

Use [the search build](https://github.com/GavinCouch/pokemon-battle-bot/tree/211a973) as `runs/hybrid`. Run the local benchmark and the preview audit from this branch after building the Node code.

```sh
npm run benchmark -- --format gen9ou --ou-teams extended --a preview --b search \
  --budget 100 --pairs 1000 --workers 1 --seed 87082048 --trace --keep all --out runs/lead-usage \
  --a-command '["node","scripts/ou-preview.mjs","benchmarks/research/leads/model.json","usage","runs/hybrid","--nodes","1024","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]' \
  --b-command '["runs/hybrid","--nodes","1024","--worlds","8","--ou-transfer","--ou-policy","models/ou/policy.safetensors","--value","models/random/value.safetensors","--stratified","--reply-weight","0.72"]'
node scripts/lead-audit.mjs runs/lead-usage benchmarks/research/leads/model.json usage
node scripts/audit.mjs runs/lead-usage
node scripts/parity.mjs --replays runs/lead-usage --save
node scripts/check-native.mjs --replays runs/lead-usage --save
```
