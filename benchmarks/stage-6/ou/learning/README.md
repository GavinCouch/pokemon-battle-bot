# Training a policy for Gen 9 OU

The [initial actor](../../../../models/random/policy.safetensors) learned tactics in Random Battle. We adapted it to OU using [PPO self-play](../../../../docs/ou-learning.md) on 16,384 separately generated, Showdown-validated teams. The policy sees a player’s own request, public team preview and public events. It learns to choose legal moves and switches after preview. The training run randomized starting order. Live search uses the separate lead selector.

## Fast development tests

These runs use Pikapro and a development pool of 2,048 teams with a different seed. The players swap sides on 2,048 pairs per comparison. Each network plays without search. Results include a half point for a tie or turn limit. These tests screen candidates for separate Showdown evaluations.

| Candidate | Reference | Wins | Losses | Turn limits | Score | Paired 95% interval |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| OU 250 | Original | 2,384 | 1,709 | 3 | 58.24% | 56.86–59.61% |
| OU 500 | OU 250 | 2,299 | 1,796 | 1 | 56.14% | 54.76–57.48% |
| OU 750 | OU 250 | 2,291 | 1,805 | 0 | 55.93% | 54.59–57.32% |
| OU 1,000 | OU 750 | 2,145 | 1,951 | 0 | 52.37% | 51.03–53.74% |
| OU 1,500 | OU 750 | 2,225 | 1,868 | 3 | 54.36% | 52.99–55.73% |
| OU 1,500 | OU 1,000 | 2,145 | 1,951 | 0 | 52.37% | 51.00–53.71% |
| OU 2,000 | OU 1,000 | 2,170 | 1,926 | 0 | 52.98% | 51.59–54.39% |

Candidates tested against the same reference share matchups within each block. The reference changes between blocks. A direct comparison is needed to rank two candidates. At 2,000 updates the actor had seen 86,016,000 examples across 1,025,510 reported games including 297 turn limits.

Against the simulator’s built-in Simple player, updates 500, 1,000, 1,500 and 2,000 won 1,932, 1,972, 1,932 and 1,950 of 2,048 games respectively. The later models beat the packaged policy head to head and won fewer of their games against Simple. For deployment we also test full turns with search on the local Showdown simulator. None of these tests establishes a win rate against people.

[Settings](config.json) · [Training progress](training.jsonl) · [Simple player results](development.jsonl) · [Two-policy results](comparisons.jsonl)

### Checking inference on actual requests

At update 1,000 we had processed 43,008,000 training examples across 514,232 reported games with 127 turn limits. The maximum probability difference between PyTorch and Rust was 0.00000018 across 437 local Showdown decisions. A separate integration check for an OU-trained value model found the same decisions on one and three threads across 193 requests with fixed simulation counts. It also checked that mislabeled weights are rejected.

See [the matched search comparisons](../guidance/) for the difference between adding guidance and adapting the model to OU. Search still approximates unrevealed information, and an unusual set can invalidate a prediction.

## Does an OU-trained position evaluator help?

A separate [200,000-game run](value-games.jsonl) supplied 2,388,582 positions. The generator finished without rejected orders or fallbacks and hit its turn limit 30 times. We held out the last 5% of games. The [winning validation epoch](value-training.jsonl) scored 74.35% accuracy on 119,306 positions and had a Brier score of 0.16506. A simpler estimate based on remaining Pokémon and HP scored 0.18676. Lower is better. The maximum absolute difference between Python and Rust on 1,030 pairs of boards was below 0.0000003.

The full search comparison gave the OU evaluator 51.40% against the transferred evaluator. Its [paired interval](../guidance/value750/summary.json) includes 50%. The current player retains the transferred evaluator.

Use the [checkpoint archive](checkpoints/) and [hash list](checkpoints/sha256.txt) to reproduce the comparisons at updates 250 and 750. The dedicated evaluator is `ou-v1.safetensors`. The trained files are for offline experiments and are separate from the packaged [OU policy](../../../../models/ou/).
