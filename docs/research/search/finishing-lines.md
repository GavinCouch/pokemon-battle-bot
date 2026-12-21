# Finishing a short OU game

The optional `--finishing-lines` evaluation asks whether one healthy attacker could finish the opposing team with a series of knockouts. It runs on the simulated board after a search step, using a single sampled opponent set. It never reads a private referee snapshot. It leaves one-on-one positions and any board with more than three survivors on either side alone.

The [estimator](../../../engine/src/search/finish.rs) scores a move against each defender with damage ranges, accuracy, speed order, Trick Room and priority. An earlier counterattack can knock the attacker out or leave it too weak for the next fight. A Choice lock limits the candidate to one attack across the line. A reserve has to survive entry hazards. The score discounts lines that require switching in and lines the other player might interrupt by spending Tera. Nonrepeatable attacks such as Explosion and First Impression cannot supply the whole line.

The final correction is `0.16 × (1 − value²) × (our best − their best)`. It is antisymmetric under a seat swap, shrinks as the value approaches a terminal result, and does not change a terminal score. The ordinary simulator still decides the result of a game. A fast leaf estimate cannot prove that a sweep is forced. It approximates status, chip, secondary effects and replies, and ignores possible changes in move power and field conditions across future turns.

Unit tests cover immunity, a Choice user that needs different attacks, priority under Trick Room, status, option independence and the bounds on the correction. A six-game local smoke test exercised the feature with focused replies on both sides. It carries no release weight. A full test must compare with the same search, models, clock and samples, varying only this option.
