# Would the recorded first move have won more often?

**We found no reliable advantage from copying a high-rated opening.** On supported decisions where guided search disagreed, substituting the recorded order changed the average score by **+0.04 percentage points**, with a 95% paired interval of **−1.61 to +1.72**. The comparison covered 1,137 source games. Keep the player unchanged. These diagnostic branches supplied no training, league or qualification games.

In each counterfactual we fixed the opposing order, teams and initial random stream, changed one order and then let both players adapt. Both sides used the same guided continuation policy. We tested whether this intervention helped in hypothetical games. We cannot reconstruct the players' private sets or the outcome of their real battle.

## What the bot could see

The [screened public data](ou-expert.md#which-games-teach-the-model) supplied two development cohorts with **both pregame ratings at least 1,800**. The final test and later transfer samples stayed closed. We used either seat regardless of the winner and included unambiguous turns from forfeited games. We fixed both leads so that changing a lead or lineup could not explain an advantage.

| Stage | Retained | Exclusions |
| --- | ---: | --- |
| Source replays | 1,484 of 1,559 | 75 lacked a usable first decision from one or both seats |
| Hypothetical teams and opening | 4,677 of 5,936 | 456 missing species entries, 802 different encoded states, one forced replacement before turn one |
| Supported orders | 6,809 of 9,354 | 2,358 absent moves, 187 Tera orders whose recorded labels omitted Tera type |
| Disagreements | 4,049 of 6,809 | 2,760 already agreed |
| Primary comparison | 4,046 of 4,049 | Three disagreements in two conditions with rejected switches |

For each eligible source replay we drew four sets of two complete teams using the observed species, fixed leads and November 2026 OU usage at cutoff 1695. The sampler saw no labels or results and made no retries to accommodate an observed action. We checked team legality on the pinned simulator `fffbaec2`. Both spectator encodings and the encodings from both private channels had to match the historic opening features exactly. This matched 1,305 source games. The feature representation omits some battle details. Historical and simulated metagames differ.

Each guided player received only its own legal requests and event history. It searched 4,096 simulations across eight hidden worlds on one thread. We saved both proposals and their state digests before mapping either recorded order. A missing move stayed missing. No action was reconstructed by looking at later turns. We did not assume the player knew the simulated opponent's set.

## Counterfactual scores

At least one player disagreed in 3,197 sampled positions. We crossed all distinct supported choices for both seats. For each joint order we used two chance draws with common starting streams across alternatives. After the first decision, both guided players used 1,536 simulations per searched order. Different actions can consume randomness differently. A tie earns half a point.

We averaged the draws and then the decisions within each original game. Every contributing game has equal weight. We resampled entire source games 10,000 times with the preselected seed `202612272301`. The unit of uncertainty is the original game. Repeated players and related teams within a cohort may still correlate. Subgroups are descriptive. The decision comparison and all 16 summaries were independently recomputed from the audited branch grid.

| Recorded choice minus guided choice | Source games | Decisions | Change in percentage points | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| Primary, same guided reply | 1,137 | 4,046 | +0.04 | −1.61 to +1.72 |
| Include agreements as zero change | 1,268 | 6,806 | −0.07 | −1.02 to +0.87 |
| Both ratings at least 1,900 | 197 | 730 | +0.74 | −2.99 to +4.57 |
| Full knockout | 511 | 1,806 | −0.77 | −3.29 to +1.74 |
| Recorded move | 927 | 2,566 | −0.22 | −2.35 to +1.96 |
| Recorded switch | 472 | 1,480 | −0.99 | −3.61 to +1.57 |
| Later development cohort | 104 | 369 | −2.08 | −7.76 to +3.51 |
| All quarantined disagreements count against the recorded order | 1,137 | 4,049 | −0.07 | −1.71 to +1.61 |
| All quarantined disagreements favor the recorded order | 1,137 | 4,049 | +0.10 | −1.56 to +1.79 |

The primary comparison favored the recorded order in 398 games and guided search in 404. The remaining 335 had equal average scores. On the 2,925 comparable disagreements with both recorded orders available, changing the fixed response from guided to recorded yielded an identical pooled estimate of +0.05 points. That equality is a consequence of the design.

## Why the opponent's reply can still matter

Consider the following **synthetic** table of first-seat win points. The two players must decide simultaneously.

| First seat | Opponent chooses guided order | Opponent chooses recorded order |
| --- | ---: | ---: |
| Guided order | 1 | 0 |
| Recorded order | 0 | 1 |

The best response changes completely. The first seat's gain from replacing its own choice changes by +2. The other seat's gain changes by −2. Averaging those changes gives zero. When both seats disagree, this cancellation happens for every zero-sum table. When just one seat disagrees, its opposing reply is unchanged. Therefore the pooled interaction contributes no evidence about the importance of guessing a switch, predicting a double switch or covering multiple lines.

### How often did the preferred order change?

A [follow-up check](ou-opening-sensitivity.json) examined the **851 complete tables from 471 source games** in which both players had a different supported order. We compared each player's two actions against each opposing reply. On the two-draw averages, the first seat's preferred action reversed in 142 tables and the second seat's reversed in 147. We counted a reversal only when both preferences were strict. Requiring the same direction on each draw separately left **9 tables per seat**. Two draws are too few to label an individual decision as a mistake.

To avoid cancellation we fixed the first seat's perspective. For each draw, let `D` be the score change from switching to the recorded order against the recorded reply, minus the same change against the guided reply. Each value lies between −2 and 2. Scores here use win points, so a value of 1 is a whole win.

| Quantity | Estimate | Paired 95% interval |
| --- | ---: | ---: |
| Signed change in the effect of switching orders | 0.026 | −0.027 to 0.080 |
| Average of the two squared contrasts | 0.857 | 0.797 to 0.919 |
| Square of the average contrast | 0.465 | 0.417 to 0.516 |
| Product of the two contrasts | 0.073 | 0.007 to 0.140 |

If the two draws are conditionally independent samples of the same position, their product estimates the squared underlying interaction. Squaring one draw also captures chance variation. The gap suggests considerable noise in a single simulated line. We averaged within source games and resampled the 471 games together with all of their branches 10,000 times using seed `202612272512`. These retrospective comparisons have no multiplicity correction. They justify testing more continuations for an uncertain decision. They cannot identify the better player or justify imitating a particular move.

## Failure record and verification

A pre-turn replacement first exposed an unsupported starting state. The revised sampler rejects it before offering a first turn. The first full play attempt subsequently stopped on a different problem. A faster switch brought in an Intimidate user, which activated a slower player's Eject Pack while its voluntary switch was pending. The raw replacement menu still included the reserved destination. The simulator rejected a duplicate switch.

The local referee now stores its **own submitted** voluntary switch and the current event cursor. It removes that destination only for a matching same-turn interruption while the same active Pokémon and reserve remain. Both seats, all reserve slots, the duplicate failure and successful alternatives were tested on simulator revisions `fffbaec2` and `3d8b6ce7`. Both builds also replayed the corrected incident with the same player-state digest, 62 orders and 304 public events. No hidden request, queue entry or unsubmitted order is an input to the player.

We froze the failed run and its 16,128 completed branches. All 9,354 opening proposals and mappings reproduced. A strict import stopped on one additional changed menu among 204 continuations with a visible Eject Pack event. After reviewing the difference, we regenerated the entire eight-branch position. The only change was one search becoming a forced order. All eight order sequences, event streams and results matched. The remaining 16,120 saved branches passed exact request, legal-menu, state, event and result checks. All 168 independently recomputed branches in the 32 preselected replication positions matched. We completed the 68 missing branches once. The interrupted run and replication checks add no observations.

The final audit covered 16,196 synthetic continuations, **1,390,463 orders** and **6,794,928 public events**. All matched the independent native replay. No player used a fallback. Four initially offered switches in three continuations were rejected when a possible trap became a confirmed trap. The corrected request excluded the rejected order each time. We excluded every branch of both affected positions from the main estimate. Agreement across simulators cannot prove that the simulator captures every real-world mechanic.

## Reproduce the experiment locally

Use a checkout with the pinned simulator and the [screened public decisions](ou-expert.md#reproduce-the-prior-comparisons), the corresponding token vocabulary and the pinned aggregate sets. Keep the input files, reconstructed teams, decisions and full logs in a private directory outside the repository. Use an empty folder for each changed study. The current procedure includes the pending-switch repair. It does not require the interrupted run or import any of its files.

~~~sh
umask 077
mkdir -p "$PRIVATE"
npm run build
npm run engine:build
bin="${CARGO_TARGET_DIR:-engine/target}/release"
python3 learning/expert_openings.py "$STUDY/development.bin" "$STUDY/vocabulary.json" "$PRIVATE/data"
for stage in prepare propose map play audit; do
  node scripts/expert-openings.mjs "$stage" "$PRIVATE/data" "$STUDY/tokens.json" \
    "$bin/opening_check" "$bin/hybrid" 14 || exit 1
done
python3 learning/expert_forks.py "$PRIVATE/data" "$PRIVATE/report.json"
node scripts/check-opening-parity.mjs "$PRIVATE/data" "$bin/parity" "$PRIVATE/check.json"
python3 learning/reply_sensitivity.py "$PRIVATE" "$PRIVATE/sensitivity.json"
~~~

Use the same model files and locally prepared rules through all stages. The first command that reads the recorded opening labels after extraction is `map`. A clean rerun may take time. Resume a stopped stage only with identical inputs and after verifying the saved files against your copy of their checksums. A changed simulator, legal menu or policy needs a new study. Never combine a previous file and a replacement in the same sample.

[Aggregate counts and paired estimates](ou-openings.json) include every reported comparison and all technical exclusions. No raw replay, player identity, private team, launch command containing a local path, model or training record is distributed here.
