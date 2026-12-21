# Native OU league throughput

The goal is to do the same training work faster. This branch keeps the 512-game update, random streams, learning schedule, turn cap, opponent selection, and 8-game reduction groups. It does not change the deployed player or authorize online play.

## Changes

- Evaluate only available action rows in league play. Keep all rows when an example needs to be saved. Reuse the same damage estimates across moves only inside one observation and Tera state.
- Project into 128-wide layers in 32-column tiles. Keep the nonzero input rows in their original order. Use stack scratch space for the standard width and retain the generic path for other widths.
- Let Rayon schedule individual games. Keep the gradient contribution from each learning seat until it can be folded in deterministic game and seat order, then combine the groups in the original order. No simulation crosses an optimizer update.
- Keep the original Adam update. A 32-step instrumented diagnostic spent 0.424 ms total in Adam, about 13 microseconds per step. An MPS transcription cost about 749 microseconds for one synchronized update. Processing 32 historical snapshots together changed some f32 weight bits. Live updates depend on the previous step.

## Tests on an M3 Ultra

An eight-second sample of the running native worker found 37,892 top-of-stack samples in network inference and 13,143 in damage estimation. These are sample counts, including periods of shared use. A CPU profile and an end-to-end comparison were both needed.

Two stock runs bracketed two runs of the changed binary. The reference was built from [11610ab](https://github.com/GavinCouch/pokemon-battle-bot/tree/11610ab) using the same compiler and dependencies. Each run started from the same initial actor with a separate diagnostic seed (451783011), four archived policies, 28 threads, 96 updates of 512 games and a 256-update refresh interval. Other local work continued. The figures include simulation, inference, gradients, optimizer work and the final save. Cold startup is separate. These deliberately repeated diagnostics contribute **zero** games to the training ledger.

| Run order | Completions/s | Including startup |
| --- | ---: | ---: |
| Reference 1 | 1,832 | 1,687 |
| Changed 1 | 2,388 | 2,120 |
| Changed 2 | 2,326 | 2,059 |
| Reference 2 | 1,942 | 1,617 |

The aggregate wall times within the worker give 1,885 versus 2,357 completions/s, about 25% higher on this shared workload. Each run ended with 49,132 completions, 20 cuts and six rejected choices handled by the simulator. Comparing checkpoints after removing only the binary-dependent signature gave identical weights, Adam moments, counters and opponent history. Separate tests with a faster refresh crossed opponent rotation boundaries. Another diagnostic compared the mask and selected action on 88,092 offers under both builds with no differences. Run the projection and ordered-reduction tests with `cargo test --manifest-path engine/Cargo.toml --locked --lib --bin selfplay`.

## Offload boundary

A separate diagnostic held the initial rolling opponents fixed for four updates. A local queue sent only those opponents’ observations to PyTorch MPS or Core ML. All battle simulation, action sampling, learning and archived opponents stayed native. The CPU controls reached 2,453 and 2,712 completions/s. MPS reached 113–134 and Core ML reached 461. Group sizes averaged only 7–12 requests. These figures include the local bridge, serialization, transfers and synchronization. Larger independent batches cannot be substituted for a queue of simultaneous decisions.

Core ML with integer identifiers and FP16 computation changed 421 sampled decisions on 38,528 recorded inputs. A two-logit margin check and CPU re-evaluation in the four-update trial restored the reference result but repeated 9,146 of 21,035 offloaded decisions. That path reached 419 completions/s. No observed agreement threshold guarantees future numerical parity. Keep these offloads experimental.

## Continuing a run

A new executable changes the input manifest digest. Preserve the parent and all its hashes. The only allowed change in its source identity here is the executable digest. Verify the old checkpoint, construct a separate import with the new signature and compare every other field exactly, including first and second moments and rolling opponents. Verify native loading before allowing a continuation. Use a new output directory. Never treat a standalone policy export as a resumable optimizer. Count cumulative attempts less cuts once per verified save. An increase in throughput establishes no increase in strength.
