# Does the faster native evaluator make the same decisions?

At fixed search effort on an M3 Ultra, throughput increased **5.09%** across six local comparisons with the shipped Gen 9 OU policy. Every recorded order, search result and battle event matched. This measures the native guided player under a specific workload. The transferred league uses a different worker. These trials add zero training games and establish no change in playing strength.

## What changed

The evaluator now keeps damage estimates for matching move slots on one board. It computes fresh estimates for a new target, the Tera matchup and a reserve entering through hazards. The value network reads each weight row once for both orientations and keeps the order of floating-point additions within each orientation. Model files, training state, battle rules, search budgets and user controls are unchanged.

An earlier trial caching individual reserve damage estimates across positions gave inconclusive timings. That implementation was dropped. A separate, optional optimization now reuses the complete reserve-versus-reserve matchup features in the 192-input-per-side OU evaluator. See the second study below.

## Local measurements

Both seats ran the same build within each batch. Each batch used 72 fresh mixed-pool matchup seeds, two seat assignments, 16 workers, one native thread per player, eight sampled worlds and 3,072 simulations for each nontrivial battle decision. The 5,000 ms safety budget was never exceeded. Team preview and forced actions can require no search. The benchmark records elapsed wall time, including the referee and trace recording. The first build alternates to reduce ordering effects.

| First seed | First build | Original seconds | Candidate seconds |
| ---: | :--- | ---: | ---: |
| 271170000 | Original | 43.895 | 41.746 |
| 271170100 | Candidate | 26.616 | 25.338 |
| 271170200 | Original | 28.821 | 27.699 |
| 271170300 | Candidate | 26.585 | 25.195 |
| 271170400 | Original | 26.311 | 25.232 |
| 271170500 | Candidate | 43.250 | 40.797 |
| **Total** | | **195.478** | **186.007** |

Throughput increased from 4.420 to 4.645 legs per second. The gain ranged from 4.05% to 6.01% across batches. The two seat assignments use the same teams and random seed. Count 432 workloads and 864 recorded legs per build. The duplicated builds and seats provide no independent win-rate evidence.

Each build produced 78,230 orders, 382,608 events, 230,928,384 simulations and 600,046,216 traversed edges. The check compares the uncompressed referee logs byte for byte and every field of each decision except elapsed time. Both builds had zero fallback orders, unavailable choices or timing overruns. Differences in compiler, hardware and other workloads may affect timing. A wall-clock search can make different choices when it finishes more simulations.

## Optional OU value model

The 192-feature evaluator compares up to five reserves on each team. Within one sampled world, the search stores both directions for each of the 25 possible reserve matchups. It reuses an entry only if the field and both complete combatant records match. It always recalculates active matchups and team reductions. The table is discarded with that world. The shipped value weights do not use these extra features.

For this separate test, **both builds already had the first optimizations**. Both used the same privately trained OU value file with identical search settings. Each batch used 48 new mixed-pool seeds. The table shows elapsed times in seconds, including the local referee. The first study compared the original and intermediate builds. This one compared the intermediate and final builds. Their gains cannot be added.

| First seed | First build | Without table | With table |
| ---: | :--- | ---: | ---: |
| 271230000 | Without | 43.641 | 37.602 |
| 271230100 | With | 27.862 | 25.242 |
| 271230200 | Without | 29.160 | 27.667 |
| 271230300 | With | 23.889 | 22.541 |
| 271230400 | Without | 28.719 | 26.342 |
| 271230500 | With | 29.853 | 27.306 |
| **Total** | | **183.124** | **166.700** |

All six batches were faster. Across 288 matched workloads and 576 legs per build, throughput increased **9.85%**. All 51,344 orders, 249,696 events, 151,474,176 simulations and 391,094,862 edges agreed under the same exact comparison. There were no timing overruns, unavailable choices or fallback orders. This evidence concerns one offline workload. It does not establish a speedup on an arbitrary model, clock or processor.

## Local reproduction

Build the unmodified source at `d6bee60f6669bc38da39801d438232f429d75fd4` and the intermediate build at `9121198916169850fbbdd06eda4934f929ee84a5` in separate clean checkouts, using their pinned dependencies. In each checkout run `npm ci`, `npm run build` and `npm run engine:build`. Retain each release `hybrid` executable. In the final checkout set `BEFORE` and `AFTER` to those two absolute paths and `OUTPUT` to a fresh private directory.

```sh
node scripts/ou-runtime.mjs run "$BEFORE" "$AFTER" "$OUTPUT"
node scripts/ou-runtime.mjs check "$BEFORE" "$AFTER" "$OUTPUT"
```

The measured binary digests are `67f37ad5b42877e4732c12f359adea07cc4d39316ac67ebd765ef19be4b9c659` and `106d642a87116629f04adafedd894c96ed862c36e79558f25f50020104b059a8`. These identify the two local executables. Rebuilding elsewhere can yield different digests. Use a fresh output directory for an interrupted timing run and retain all original evidence.

For the optional table comparison, build this branch too. Set `BEFORE` to the intermediate executable, `AFTER` to the final executable and `OUTPUT` to a different empty location. Supply the directory containing the repository models and a compatible local OU value file.

```sh
node scripts/ou-runtime.mjs run "$BEFORE" "$AFTER" "$OUTPUT" "$PWD/models" "$OU_VALUE"
node scripts/ou-runtime.mjs check "$BEFORE" "$AFTER" "$OUTPUT" "$PWD/models" "$OU_VALUE"
```

The local table-enabled binary had digest `8e7e04462faafdf7bd2eca4e4c30e9ac611c9537f370811bc020adbb32d53551`. The OU value file had digest `562e2ce245c2f60766bd749646de4317866eab3d490cd2dc552029ed506ee35a`. Private weights and traces are excluded. A different local fit tests the same comparison on a different workload.
