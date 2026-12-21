# When Magma Storm loses its user

In a local Gen 9 OU game at seed 92014760, Heatran hit Zapdos with Magma Storm and then fainted to Salt Cure damage. An Ogerpon replaced Heatran. At turn five the pinned Showdown referee allowed moves and four switches. The previous reconstruction still bound Zapdos to Ogerpon and omitted switches 2, 4, 5 and 6. A trap belongs to the Pokémon that applied it. The next residual clears the effect after the source leaves the field.

The [fix](../../../engine/src/sample.rs) translates the source's public team entry to its position on the reconstructed roster. It uses this identity even when another Pokémon has taken over the active slot. Leech Seed intentionally follows a slot. Private opponent requests play no part in this check.

## Regression

Build the pinned simulator, then run the test for an active trapper and a replacement on both seats.

```sh
npm run build
cargo build --manifest-path engine/Cargo.toml --locked --release --bin sample_check --bin search
node scripts/check-traps.mjs
```

The previous worker gave the correct eight moves on turn two but omitted four choices on turn five. The corrected worker matched all eight and twelve respectively, from both seats. The [full recheck](recheck.json) then covered 78,595 requests, 448,422 defensive type checks, 5,671 boost checks and 413 hidden-information checks across 2,000 games from seed 92014000.

| Checker | SHA-256 |
| --- | --- |
| Before | `80935202e34e211d098029f62659ecf520b4ce74ff72035761252d94dc7ae4f3` |
| After | `72741e99291e3ae3108f1048083633ded3982f4d4ad20431cb06622479e0dabe` |

The original spread-inference games used the earlier code. The paired scores remain unchanged. The recheck demonstrates a correction to simulated choices. The playing change still needs independent win-rate evidence before deployment.
