# Gen 9 OU policy

[policy.safetensors](policy.safetensors) is a 128-unit shared actor trained on local Gen 9 OU self-play after initialization from the [Random Battle actor](../random/policy.safetensors). The first packaged candidate is update 1,000. Its 14 outputs cover four move slots with and without Terastallization and six switch slots. The worker masks illegal actions on every request.

In the companion, the OU actor guides the first decision of each search and the estimates of the opponent's responses. A separate, explicitly transferred [value network](../random/value.safetensors) estimates outcomes inside the search tree. The actor cannot see the actual opponent’s private request. A sampled set may nevertheless be wrong. Other formats never automatically use these OU weights.

[Training and reproduction](../../docs/ou-learning.md) · [Evaluation](../../benchmarks/stage-6/ou/learning/) · [Pinned digests and model selection](../../src/models.ts)
