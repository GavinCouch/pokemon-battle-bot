# Adaptive search time in Gen 9 OU

This branch adds `--adaptive-budget` to the local hybrid worker. It is disabled by default. It receives the player’s request and the battle information available to that player at the time.

## How the search uses its clock

The reference worker searches sampled opponent teams in sequence. A long simulation or CPU scheduling delay can leave the later teams very little time. This version visits each plausible team briefly, then returns to the same trees for more simulations until its allowance expires. A sampled team keeps its state, actions, child outcomes, statistics and private random stream between visits.

- The first pass aims for at least four trials and enough to cover our legal actions in each sample. The clock can still expire before this pass finishes.
- Later visits use batches of 48, 32 or 16 trials. The best two mean returns for our actions determine the batch. A gap below 0.08 earns 48, below 0.24 earns 32, and larger gaps earn 16. Returns range from −1 to 1. These thresholds are hypotheses.
- The depth limit starts at six decisions with nine or more surviving Pokémon, nine decisions with five to eight, or fourteen with four or fewer. It increases by two when the previous visit count doubles starting at 64. The configured depth remains an upper bound.
- The 80,000-node limit per CPU lane is shared among the open trees. Each worker checks its clock every four simulations and between batches. A wall-clock allowance can be exceeded during a simulation or a scheduling pause.

The tests cover fixed limits, forced choices, ambiguity and simulating uninterrupted versus re-entering a search four times with identical draws. This includes the optional simultaneous matrix solver. Scheduling a short batch for one tree cannot see the opposing order in the real match.

## Local comparison

The candidate and [reference](https://github.com/GavinCouch/pokemon-battle-bot/tree/7309009) use the same Gen 9 OU policy, value model, eight requested opponent teams, one CPU thread each and a 50 ms target. The candidate binary SHA-256 is `ad3baa4c0fb7ed3c3f02ea4ab25f902d25993325fff6e4c724613aaa5c102491`. Both workers use these model arguments.

```text
--worlds 8 --ou-transfer --ou-policy models/ou/policy.safetensors --value models/random/value.safetensors --stratified --reply-weight 0.72
```

Append `--adaptive-budget` only to the candidate. Start the 1,000 extended-team pairs at seed 92024000 and keep all traces and replays. A second successful comparison on new seeds and a regression review against the integrated default are required for promotion. All tests use local Showdown.
