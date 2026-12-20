# Training a policy for Gen 9 OU

The [initial actor](../../../../models/random/policy.safetensors) learned tactics in Random Battle. We adapted it to OU using [PPO self-play](../../../../docs/ou-learning.md) on 16,384 separately generated, Showdown-validated teams. The policy sees a player’s own request, public team preview and public events. It learns to choose legal moves and switches after preview. The training run randomized starting order. Live search uses the separate lead selector.

## Fast development tests

These runs use Pikapro and a development pool of 2,048 teams with a different seed. The players swap sides on 2,048 pairs per comparison. Each network plays without search. Results include a half point for a tie or turn limit. These tests screen candidates for separate Showdown evaluations.

| Candidate | Reference | Wins | Losses | Turn limits | Score | Paired 95% interval |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| OU 250 | Original | 2,384 | 1,709 | 3 | 58.24% | 56.86–59.61% |
| OU 500 | OU 250 | 2,299 | 1,796 | 1 | 56.14% | 54.76–57.48% |
| OU 750 | OU 250 | 2,291 | 1,805 | 0 | 55.93% | 54.59–57.32% |

The second and third tests use the same matchups. They do not establish that update 750 is stronger than update 500. Against the simulator’s built-in Simple player, update 500 won 1,932 of 2,048 games and update 1,000 won 1,972. These games have no direct bearing on win rate against people or other online opponents.

[Settings](config.json) · [Training progress](training.jsonl) · [Simple player results](development.jsonl) · [Two-policy results](comparisons.jsonl)

### Checking inference on actual requests

At update 1,000 we had processed 43,008,000 training examples across 514,232 reported games with 127 turn limits. The maximum probability difference between PyTorch and Rust was 0.00000018 across 437 local Showdown decisions. A separate integration check for an OU-trained value model found the same decisions on one and three threads across 193 requests with fixed simulation counts. It also checked that mislabeled weights are rejected.

See [the matched search comparisons](../guidance/) for the difference between adding guidance and adapting the model to OU. Search still approximates unrevealed information, and an unusual set can invalidate a prediction.
