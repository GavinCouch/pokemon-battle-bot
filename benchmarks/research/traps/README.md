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

## Reproducing the focused-reply audit failure

In the first leg of seed **93011322**, Garganacl recovered on turn nine. Heatran fainted to Salt Cure after Magma Storm had dealt residual damage. Samurott-Hisui replaced Heatran before the next request. The public end message came later. At turn ten, Showdown offered switches 2 through 6. Both the prior checker and a fresh build of `58d10e4` omitted all five from the reconstructed position.

The [regression test](../../../scripts/check-magma-storm.mjs) generates the pinned fixture locally, plays the prefix with both seat assignments and checks the legal choices before and after Heatran faints. It also checks that the effect has yet to end in the event stream. The player only receives its own request and visible events.

```sh
npm run build
npm run engine:build
node scripts/check-traps.mjs
node scripts/check-magma-storm.mjs
```

The updated checker accepted all **82,033** post-preview requests for player A in the 2,000 archived games starting at seed 93011000. It checked 471,021 defensive type observations, 5,555 boost observations and 332 cases with perturbed hidden data. Replaying the same games produced zero mismatches across 834,621 public events. The original players made their decisions with the earlier reconstruction. Their scores are unchanged and cannot qualify the corrected player.

Use separate files for each seat when reviewing a complete benchmark directory. Both passes must finish. Each examines the named player in both positions across paired games.

```sh
node scripts/check-native.mjs --replays "$RUN" --save
node scripts/check-native.mjs --replays "$RUN" --other-seat --save
node scripts/parity.mjs --replays "$RUN" --save
```

The second command writes `native-reference.json` and leaves `native.json` intact. The correction alone leaves the search settings unchanged. See the [separate focused reply comparison](../retest-20261221/) for two fresh blocks with the correction on both sides and a review of regressions.
