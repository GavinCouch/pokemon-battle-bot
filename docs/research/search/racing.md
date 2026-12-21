# Matched trials at the root

`--race-root` is an experimental allocation strategy for the OU search. In each hypothesized position the first pass tests every legal order against the reply selected from the opponent's own marginal statistics. The second pass draws a reply from the opponent's policy. The reply and a random seed are shared across a pass. Both are fixed before any of our choices in that pass are simulated. The two players cannot inspect each other's submitted orders.

The [schedule](../../../engine/src/search/race.rs) ranks our actions by the average return from completed passes plus 0.03 times the policy prior. It keeps half the actions, rounding up, and assigns two further passes to the survivors. After the two finalists get their passes, ordinary search can return to any legal action. A fourteen-action root spends at most 54 simulations on the schedule. The normal clock and node limits can stop it earlier. A one-action seat skips it, and the matrix solver cannot schedule the same root.

This is a way to compare close decisions under similar conditions. A shared seed cannot guarantee the same rolls after different mechanics consume random events. The elimination order can favor an action that happened to receive a lucky roll. A later pass may visit a deeper part of the tree if earlier visits already expanded that reply.

The unit tests exercise all action counts from two to fourteen, legal masks with gaps, a controlled ranking, replayed seeds and the return to ordinary search. The ten-game smoke test ended 5–5 with no fallback orders. It checks execution only. A full comparison must use the same models, eight samples, `--focus-replies`, a matched clock and one thread on both sides, adding `--race-root` only to the candidate.
