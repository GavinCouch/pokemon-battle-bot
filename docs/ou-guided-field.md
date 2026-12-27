# Guided search against a newer Gen 9 OU simulator

These local tests used [the upstream Showdown revision checked December 27](https://github.com/smogon/pokemon-showdown/commit/3d8b6ce765e3545403a6f0e69b916681716b59ee) and [the frozen player source](https://github.com/GavinCouch/pokemon-battle-bot/tree/e94f4f496a8be0ef8f9890adeb453f160a502671). The [aggregate evidence](ou-guided-field.json) includes every paired score, timing summaries, team digests and state counts. No game earned training credit. The simulator test did not update the training pin, production dependencies or existing replays.

The release decision uses the two prespecified comparisons with the previous policy, the separate regression review and the integration checks. Both direct intervals cleared 50% and stayed positive when late pairs were removed. The larger style checks did not reproduce the initial negative point changes. The rival comparisons have wide intervals, including at 750 ms. They cannot rule out smaller regressions.

## Direct comparison with the previous policy

Both arms ran on a single M3 Ultra. The control used the OU command on main `f0e4583`. Both arms used the same trap correction, startup preload, weights, tactical lead selector, executable and decision target of 50 ms, with eight sampled worlds, one thread per player and 19 concurrent workers. The candidate added `--ou-guided --ou-beliefs`. Every matchup used a fixed seed with both seats swapped. We sampled 10,000 sets of whole pairs for each interval.

| Pool | Guided wins and losses | Score | Paired 95% interval | P1 / P2 | Median ms, guided / control |
| --- | ---: | ---: | ---: | ---: | ---: |
| Extended | 1,100–900 | 55.00% | 53.05–56.85% | 56.1% / 53.9% | 48.378 / 48.349 |
| Mixed | 1,079–921 | 53.95% | 52.10–55.90% | 53.9% / 54.0% | 48.376 / 48.347 |

The 4,000 distinct direct-test rosters had no matches among 23,728 checked earlier rosters. The fixtures used the upstream team generator and OU validator. The original simulator generated the prior rosters for the overlap check. November 2026 OU usage and leads at cutoff 1695 were checked separately. The full comparison retained all games. Excluding pairs containing any decision over target left 999 extended pairs at 55.06% [53.10%, 56.96%] and 997 mixed pairs at 54.01% [52.11%, 55.92%]. Removing identical action sequences separately also left both intervals above even. The four exploratory mixed guest groups ranged from 51.50% to 56.89%.

Decision-weighted Brier scores for guided and control were 0.16432 and 0.16613 on extended, 0.16392 and 0.16621 on mixed. Lower is better. Decisions in the same match are correlated and the estimates still have calibration error. In the 70–80% prediction band the mean estimate was 74.75% on extended and the observed score was 84.82%. On mixed those figures were 74.89% and 78.56%. The [earlier study](ou-guided.md) used different matchups and a different simulator pin.

## Independent rivals and longer clocks

Each version played the same rival twice per matchup, once in each seat. A paired change uses all four results for that matchup. Different rivals, budgets and pools have separate intervals. Records show wins and losses. The small samples are regression checks. No individual comparison here establishes a gain against that opponent.

| Rival | Target | Pairs per version | Control | Guided | Change, points | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Focused search | 120 ms | 128 | 127–129 | 139–117 | +4.69 | −1.56 to +10.55 |
| Focused search | 750 ms | 8 | 8–8 | 7–9 | −6.25 | −31.25 to +18.75 |
| Metamon Kakuna | 50 ms | 64 | 85–43 | 91–37 | +4.69 | −3.91 to +13.28 |
| Metamon Alakazam | 50 ms | 64 | 98–30 | 96–32 | −1.56 | −10.16 to +7.81 |
| Metamon Kakuna | 1000 ms | 24 | 36–12 | 37–11 | +2.08 | −10.42 to +14.58 |
| Fouler Play | 120 ms | 32 | 58–6 | 60–4 | +3.12 | −3.12 to +9.38 |
| Foul Play | 1000 ms | 16 | 24–8 | 22–10 | −6.25 | −21.88 to +9.38 |

Focused search is the earlier `--focus-replies` configuration. The 120 ms and 750 ms rows used the Eco and Balanced search settings respectively, including four threads and 20 worlds at 750 ms. Other rows used one thread and eight worlds for the native player. Public rivals kept their own lead policies. Their versions and limitations affect these scores.

* [Metamon](https://github.com/UT-Austin-RPL/metamon/tree/0a00a759c9a4382a2877088d828302ec294a05a5) used Kakuna epoch 34 and Alakazam epoch 8 through the strict-mask CPU adapter with random leads. Replaying all opponent choices from private-seat observations reproduced the actions. Kakuna used no fallbacks at 50 ms. At one second it needed three against the control and one against guided. Alakazam used two against the control. Awarding every game affected by the one-second Kakuna fallback to the rival leaves both versions at 36/48.
* [Fouler Play](https://github.com/RJW34/fouler-play/tree/d17126135127aac0404c5badf9a7d832ba702375) exceeded 120 ms on 2,028 of 2,217 decisions against control and 2,112 of 2,306 against guided. It used 24 and 25 fallbacks respectively. Against guided, 21 were forced-switch overrides and four followed rejected proposals. Awarding those games to the rival reduces guided to 36/64. Exclude this opponent from any clean competitive comparison.
* [Foul Play](https://github.com/pmariglia/foul-play/tree/8f541f80f91f960603673796559f796b10ccf0fb) was a separate follow-up after observing the clock issues. Neither side used fallback orders. The rival's median decision times were 1,018 and 1,016 ms, exceeding the one-second target in both arms. These results describe soft targets only.

## Style checks

These stress policies perturb a native player's choices using its own visible state. They are diagnostic rivals. None represents a human rating. Across the seven initial groups guided won 85/168 and control won 83/168. The paired change was +1.19 points [−7.14, +9.52]. After this screen we fixed new seeds for two larger checks of the previously problematic conservative and desperate styles. The initial screen remains separate.

| Rival | Target | Pairs per version | Control | Guided | Change, points | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Conservative | 50 ms | 12 | 14–10 | 11–13 | −12.50 | −33.33 to +8.33 |
| Desperate | 50 ms | 12 | 9–15 | 8–16 | −4.17 | −29.17 to +20.83 |
| Deceptive | 50 ms | 12 | 16–8 | 15–9 | −4.17 | −29.17 to +25.00 |
| Adaptive | 50 ms | 12 | 8–16 | 13–11 | +20.83 | +0.00 to +41.67 |
| Noisy | 50 ms | 12 | 14–10 | 15–9 | +4.17 | −12.50 to +20.83 |
| Trap | 50 ms | 12 | 11–13 | 13–11 | +8.33 | −8.33 to +25.00 |
| Stall | 50 ms | 12 | 11–13 | 10–14 | −4.17 | −20.83 to +12.50 |
| Conservative confirmation | 50 ms | 128 | 147–109 | 150–106 | +1.17 | −6.25 to +8.59 |
| Desperation confirmation | 50 ms | 128 | 128–128 | 140–116 | +4.69 | −2.34 to +11.72 |

## Validation and limits

The benchmark replayed 6,704 games and the independent simulator comparison checked 2,876,087 public events. Native state checks covered 573,378 post-preview requests in both seats. Fixed-node tests on the first 12 games per arm and seat included 30,718 hidden-request perturbations with thread-count comparisons. The simulator recorded 0 mismatches, 0 rejected submitted orders and 0 unavailable orders. Neither native version required fallback orders. The 55 overrides described above came from public adapters before submission. The original missing-switch test at seed 93011322 restored five switches for each seat. The second trapping fixture, 92014760, also passed. Upstream OU validation agreed on all 6,078 reserve proposals.

An isolated arm64 build with guided search selected passed tests for local installation, native messaging, selected-tab controls, late attachment, optional history and local browser play. Website advice opened no HTTP listener. No online matches or account checks took place. The proposed weighted field lacks a validated high-rated imitation player. There is no weighted field score, Pokerus result or ladder prediction. A better result against the frozen control does not establish an advantage against every rival.

## Reproducing the referee test

Use a disposable checkout of `e94f4f496a8be0ef8f9890adeb453f160a502671`. The [study-only diff](ou-guided-referee.patch) binds the local Gen 9 OU handshake to the upstream hash and verifies the original model and proposal provenance separately. Never apply this diff to a shipping build. The package integrity field pins the upstream source archive. Use the independent freshness check when network access for public metadata is available. All battle commands are offline.

```sh
git apply /path/to/ou-guided-referee.patch
npm ci
npm run build
npm run engine:build
node scripts/check-ou-reserve.mjs
node scripts/check-native.mjs 12 --ou --guided
node scripts/check-traps.mjs
node scripts/check-magma-storm.mjs
```

Use the [original protocol](ou-guided.md#local-reproduction) with the explicit control and candidate commands below on that detached source. The starting seeds were 261010000 for extended and 261020000 for mixed. Use new private output directories for each run. The JSON records each later fixture range, pool, clock and worker count. Its score strings use L, D and W for loss, draw and win, grouped by matchup. Timed searches can vary. Only the recorded actions reproduce a game exactly.

```sh
a=$(node -e "const b=require('./dist/src/models').nativeCommand('hybrid','gen9ou'); console.log(JSON.stringify([...b,'--ou-guided','--ou-beliefs','--worlds','8','--threads','1']))")
b=$(node -e "const b=require('./dist/src/models').nativeCommand('hybrid','gen9ou'); console.log(JSON.stringify([...b,'--worlds','8','--threads','1']))")
```
