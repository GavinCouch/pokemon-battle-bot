# When to use Tera

The question is whether spending Tera on a specific move changes the outcome compared with saving it and using the same move. This local diagnostic does not estimate the win rate of a new player.

## Method

Take a contiguous block from the start of a completed, seat-swapped Gen 9 OU benchmark with extended teams, full replays and decision traces. Specify the sample size before looking at outcomes. Follow player A in both seats. Include every start, including wins, losses and games with no qualifying decision.

At the first simultaneous decision where A chose a move, require both versions of that move to be legal, to appear exactly once in the player's estimates and to have at least four visits each. The chosen order must lead the list. Exclude fallback decisions. The estimated scores must be within 0.035. Selection reads the player's own offer and ranking. Only after selection does the referee recover the simultaneous reply.

Replay the same prefix and opponent reply in both branches. On later turns reset the same two OU guided players to identical per-seat random streams for both branches. Each uses 144 simulations, eight sampled worlds and one thread. The original player may differ from this continuation policy. Verify every order, final score and public event digest by replaying both branches. A second pass also checks the first qualifying turn against the original trace.

The primary effect is score with Tera minus score without it, averaged over **all starts**. An ineligible game contributes zero difference and no win or loss. The second contrast reverses the player's initial choice, so a positive effect favors flipping. Resample whole two-game pairs 10,000 times. Timing subgroups are exploratory. A zero-width interval with very few cases conveys little information.

## Local use

Build with `npm run build` and `npm run engine:build`. Point `RUN` to a complete local benchmark recorded with `--format gen9ou --ou-teams extended --trace --keep all`. Use a new output prefix for each experiment. Verification requires the same model files, binary and source traces.

```sh
node scripts/tera-windows.mjs --source "$RUN" --pairs 100 --out runs/tera-first
node scripts/tera-windows.mjs --source "$RUN" --pairs 100 --out runs/tera-first --verify
```

## Pilot on the archived focused-reply repeat

The first 100 pairs beginning at seed 93011000 produced 115 qualifying decisions across 200 starts. Spending Tera improved 18 results, worsened 16 and left 81 unchanged. The average difference was **+1.0 percentage point** with a paired 95% interval from **−4.5 to +6.5**. Reversing the original choice improved 17 and worsened 17. Only four qualifying decisions came after turn five with two or fewer teammates alive.

Both passes agreed across 174,658 events for the original games and continuations. There were zero corrected orders. The pilot used the player from `58d10e4` for continuations and an older experimental search for selection. The interval includes even play. Keep the Tera policy unchanged.
