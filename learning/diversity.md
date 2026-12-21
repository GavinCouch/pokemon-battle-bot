# Gen 9 OU opponent mix experiment

This is an offline schedule for a future training experiment. The running CPU worker still assigns about half its games to current self-play and a quarter each to rolling and archived models. No change to the deployed player or to that run is included here.

| Requested share | Opponent | Evidence required for the pilot |
| ---: | --- | --- |
| 30% | Current self-play | Two learning seats using the same update |
| 20% | Recent and historical | Frozen dated snapshots with known policy and training identities |
| 15% | Strong public bots or validated approximations | Permission, a runnable version and competitive checks at matched time. Measure any approximation against the actual bot on unseen decisions and matchups. |
| 15% | High-rated human imitation | Approved replay source, human and rating criteria, visibility audit and a complete legal policy with out-of-sample checks |
| 10% | Adversarial | Fix a weakness on development data, freeze a challenger and test whether the weakness recurs on unseen matchups |
| 10% | Specialists | Check the intended specialization, coverage and performance against unpredictable opponents |

Use new competitive rosters and tournament strategies across roles. Identify actual provenance before applying a tournament label. Separate team effects from play by fixing the pilot or the lineup in each comparison.

## Schedule and restart

Use the seed and the global attempted-game index in `diversity.slot`. Adjacent groups of 20 shuffle independently. Each gets 6, 4, 3, 3, 2 and 2 assignments respectively. Opponent seats balance over aligned groups of 40. A turn cut still uses its assigned index. Report actual completions and cuts by role because the shares among completed games can differ. An optimizer batch of 512 can end partway through a group. Continue with the next absolute index. Preserve the scheduler version, seed, roster identities and rules in any future input manifest with verified digests.

`bind` refuses a missing role or an identical callable supplied under multiple names. It cannot evaluate an adapter's provenance or quality. Review those independently before binding. Never substitute the current policy for an unavailable role. `audit` rejects missing interior indices, duplicates and malformed outcomes. A caller must check the expected end index. These helpers have no access to the native ledger.

Run `python3 -m unittest discover -s learning -p test_diversity.py` with Python 3.10 or later. The tests cover restart across a 512-game boundary above 2³², seat balance, role counts, missing adapters and rejected duplicate results.

## Development findings

On the M3 Ultra, the unassisted update 32,768 actor against its imported update 15,360 parent scored 49.17% on 1,024 fixed pairs, 50.54% on 1,023 fresh draws and 49.56% on 1,021 unusual pairs. All paired 95% intervals contained even. On 38,644 captured nonforced choices, 1,732 greedy actions changed. None of the 33,024 trainable parameters reached the ±0.12 displacement limit. The weights moved without a demonstrated gain. This is consistent with a plateau, though sampling uncertainty remains.

Three rule-based changes to the current actor emphasized immediate attack pressure, hazards or preservation. They tied in the development screen, so the first was retained for a disjoint check. The current actor scored 49.22% against pressure, 49.41% against hazards and 50.59% against preservation on 511, 510 and 511 intact swapped pairs respectively. All intervals contained even. These are development styles only. There is no validated adversarial opponent yet. A high-rated public replay predictor for action families cannot stand in for a verified human player. The full mix remains blocked.

Before using a new objective, run a separate control and treatment with multiple seeds and matched hardware. Retain the full parent and compare weights, moments, history, game indices and all counters on migration. Recheck generalization, legality, state, replay parity and throughput. Require two independently positive 1,000-pair testing blocks and regression review before promotion. Exclude all diagnostics from training totals. All testing is local.
