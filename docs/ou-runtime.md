# Does the faster native evaluator make the same decisions?

At fixed search effort on an M3 Ultra, throughput increased **5.09%** across six local comparisons with the shipped Gen 9 OU policy. Every recorded order, search result and battle event matched. This measures the native guided player under a specific workload. The transferred league uses a different worker. These trials add zero training games and establish no change in playing strength.

## What changed

The evaluator now keeps damage estimates for matching move slots on one board. It computes fresh estimates for a new target, the Tera matchup and a reserve entering through hazards. The value network reads each weight row once for both orientations and keeps the order of floating-point additions within each orientation. Model files, training state, battle rules, search budgets and user controls are unchanged.

A separate trial caching reserve damage across positions gave inconclusive timings. It is excluded from this build.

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

## Local reproduction

Build the unmodified source at `d6bee60f6669bc38da39801d438232f429d75fd4` and the candidate in separate clean checkouts, using their pinned dependencies. In each checkout run `npm ci`, `npm run build` and `npm run engine:build`. Retain each release `hybrid` executable. In the candidate checkout set `BEFORE` and `AFTER` to those two absolute paths and `OUTPUT` to a fresh private directory.

```sh
node scripts/ou-runtime.mjs run "$BEFORE" "$AFTER" "$OUTPUT"
node scripts/ou-runtime.mjs check "$BEFORE" "$AFTER" "$OUTPUT"
```

The measured binary digests are `67f37ad5b42877e4732c12f359adea07cc4d39316ac67ebd765ef19be4b9c659` and `106d642a87116629f04adafedd894c96ed862c36e79558f25f50020104b059a8`. These identify the two local executables. Rebuilding elsewhere can yield different digests. Use a fresh output directory for an interrupted timing run and retain all original evidence.
