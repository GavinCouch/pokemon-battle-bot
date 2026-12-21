# Risk when protecting a lead or trying to recover

This branch adds `--risk-aware` to the local hybrid worker. It is disabled by default. It receives the player’s request and the battle information available to that player at the time.

## How the decision is adjusted

For each legal choice, the engine measures its return relative to the average return in the same sampled world. A hard matchup that lowers every action equally has no effect on this measure. The sample standard deviation of these differences captures how much the choice depends on the hidden sets.

The adjustment is zero within 0.10 of an even position on the −1 to 1 scale, or with fewer than three samples of the order. Otherwise the magnitude is the smaller of 0.06 and 0.22 times the deviation. It scales linearly with lead magnitude from 0.10 to 0.65 and sample count from two to eight, capped at full strength. A lead subtracts the adjustment, a deficit adds it. Each alternative reports its adjustment separately. The displayed win estimate remains the original mean.

Favoring variable outcomes when behind is a hypothesis. The variation includes search noise and it can favor a worse order. The tests cover shifting every world by the same amount, missing samples, an even game, stable choices, reversal of the lead and the cap.

## Local comparison

The candidate and [reference](https://github.com/GavinCouch/pokemon-battle-bot/tree/7309009) use the same Gen 9 OU policy, value model, eight requested opponent teams, one CPU thread each and a 50 ms target. The candidate binary SHA-256 is `3abb80ce663fbb2ef06c7bdfd772ebe9ed10638ef78d753464ffa7ba531787f7`. Both workers use these model arguments.

```text
--worlds 8 --ou-transfer --ou-policy models/ou/policy.safetensors --value models/random/value.safetensors --stratified --reply-weight 0.72
```

Append `--risk-aware` only to the candidate. Start the 1,000 extended-team pairs at seed 92025000 and keep all traces and replays. A second successful comparison on new seeds and a regression review against the integrated default are required for promotion. All tests use local Showdown.
