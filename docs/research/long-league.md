# Extending the Gen 9 OU league

This branch raises the native ceiling to 12 million updates on 64-bit Apple Silicon. At 512 games per batch that gives space for 6.144 billion attempts. Set the completed-game goal to 5000000000. The trainer stops after a full batch reaches the goal or the schedule ends. It counts turn cuts separately. A high cutoff rate could exhaust the schedule first.

The optional JSON job field `validate_only` loads the team pool, policies, optimizer and opponent history, then exits before sampling a game. Test a relocated checkpoint this way before continuing.

Changing the binary and update limit changes the training signature. Preserve the parent manifest, verify its checkpoint and import the same state under the extended schedule in a new directory. Record the original digest and imported counter totals. Only the signature changes inside the imported checkpoint. The import contributes zero new games. The private M3 transfer includes both files and their manifests.

Use `cargo test --locked --release --bin selfplay` and `cargo build --locked --release --bin selfplay` in the engine directory. Rebuilding may change the binary hash. Use the bundled worker to continue the signed input set.

This budget funds the CPU league's policy head and projection blocks. It does not train a full transformer. Measure progress against earlier checkpoints and held-out opponents. Keep the released player unchanged until independently confirmed gains survive regression checks.
