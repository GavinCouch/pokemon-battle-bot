## Three policies for Gen 9 OU

This experiment changes the prior on our current legal choices. At the first search node, apply a masked softmax separately to three models, then blend their probabilities. The search receives the log of this mixture. A nearly certain prediction by one member cannot dominate two others through the arbitrary scale of its logits. The selected team's private observations, public battle history and advertised legal choices are the same for every member. No opponent-private inputs are available.

| Source | Weight | SHA-256 |
|---|---:|---|
| `models/ou/policy.safetensors` from `db4793f` | 50% | `d62443b03038fb9d069f5a63f46f5b76aed2795594ffe1b9ac7f18f73f2c6d3a` |
| `models/research/league-4096.safetensors` from `stage-6-ou-league` | 25% | `1b116ba067ee76e2544a89e203184f574f13e46c7304860a05fe8ae45ab438a6` |
| `models/research/population-4000.safetensors` from `stage-6-population` | 25% | `4e2feccb0e983ea61fea325d111bb67a697b14751d90ca3417407979ac088704` |

Add `--ou-member-a ../ou-league/models/research/league-4096.safetensors --ou-member-b ../ou-pop/models/research/population-4000.safetensors` to the existing local hybrid OU command, with paths adjusted to the two checkouts. The extra inference runs inside the same search deadline. All value, reply, future node and opponent predictions retain the baseline implementation. Omitting both flags retains the original behavior.

The four-game integration check used seeds 99664000 and 99664001, both seats and 50 ms per side. All four replays verified with zero fallback decisions. This checks wiring only. Measure strength on fresh seat-swapped teams independently of the pilot. Related self-play runs may have correlated errors and the extra inferences can reduce search throughput.
