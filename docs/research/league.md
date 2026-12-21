# Native Gen 9 OU league

This branch trains the last two stages of the [OU actor](../../models/ou/) on CPU. It keeps the feature extraction, embeddings, state representation, value and opponent prediction layers fixed. A normal `shared-v2` inference file is the only artifact needed by the player. Neither the app nor existing PPO runs read the optimizer.

## Opponents and teams

The [sampler](../../engine/src/bin/selfplay/league.rs) chooses one of three match types, independently of the current teams and outcome.

| Probability | Match type | Sides that train |
| ---: | --- | --- |
| 50% | Current actor on both sides | Both |
| 25% | Current actor versus a uniformly sampled permanent checkpoint | Current only |
| 25% | Current actor versus one of three rolling snapshots | Current only |

The rolling slots start as copies of the starting policy. Replace one slot every 256 updates in round-robin order. The frozen side is chosen uniformly and uses temperature 0.15, 0.6, 0.9 or 1. The learning side always samples at unit temperature. The [population training pool](https://github.com/GavinCouch/pokemon-battle-bot/blob/f1eaf26/docs/research/search/population.md) has 28,000 slots spanning balance, offense, stall, weather and terrain. Initial leads are randomized. Each actor sees its own request and the public event tracker. A hidden restriction can lead to another request. The referee checks legality.

## Learning rule

For an action selected with probability π, terminal score z in {−1, 0, 1}, frozen estimate v and entropy H, accumulate

```text
(z − v) ∇ log π(action | observation) + 0.008 ∇ H(π).
```

The [gradient implementation](../../engine/src/model/head.rs) accumulates the coefficient of z separately. Only after a completed game does it multiply by the result from the player's own perspective. Rejected attempts remain part of the trajectory that led to a new request. Forced choices have no gradient. A cutoff at 200 turns or 450 requests discards that game’s entire gradient. The trainer counts cutoffs separately, and only completed games count toward the target.

The optimizer maximizes the mean gradient over trainable decisions. Each update trains all 128 final action weights plus a rotating block of eight hidden units, including each unit’s action weights, context weights and one bias. Sixteen updates cover every hidden unit. This covers 33,024 trainable parameters across a cycle, with 2,184 active per update. Adam uses independent update counts for the final vector and the less frequently visited blocks. The norm is clipped at one, and a small pull toward the initial parameters and a per-parameter displacement bound of 0.12 limit drift. The actor multiplier is 0.4. The initial step size decays by the square root of one plus updates divided by 12,000.

A fixed partition of eight games per simulation task, followed by ordered accumulation, keeps the reduction independent of scheduling. The trainer checkpoints actual game counts, Adam moments, weights and all rolling heads, using their exact bit patterns. A saved update ends on a complete batch. The [driver](../../learning/league.py) verifies the binary, driver, base policy, training pool, archived models, seed and optimization schedule by digest. Changing worker count is allowed. Keep the old output and resume into a new directory. Do not add cumulative counts from two points in the same run.

## Verified counts

The [checkpoint report](../../benchmarks/research/league/counts.json) gives the exact completed-game count at the latest published save. It lists the model, pool, source driver and training executable digests. Cumulative records include earlier saves in the same run. The [first actor](https://github.com/GavinCouch/pokemon-battle-bot/blob/6ea7d22/models/research/variety-1500.safetensors) and the four [fixed opponents](../../benchmarks/research/league/league-a/manifest.json) remain unchanged. Training before the league is excluded from these counts.

At update 512 we verified 261,952 completed games out of 262,144 starts. Of these, 131,094 used self-play on both sides, 65,481 used the fixed archive and 65,377 used rolling opponents. The 192 cutoffs are excluded. The [export](../../benchmarks/research/league/export-512.json) agreed with PyTorch on the top action in all 437 inference checks. It scored [2,076 wins and 2,018 losses](../../benchmarks/research/league/dev-512.jsonl) against its starting policy in separate raw-policy development games, with two cuts scored as draws. The paired score was **50.71%** with a 95% interval of **49.55–51.84%**. This is inconclusive.

At update 1,024, [523,878 games finished](../../benchmarks/research/league/export-1024.json) from 524,288 starts. The cumulative 410 cutoffs are excluded. The exported model again agreed on all 437 top actions. Against its starting policy on the same [development seeds](../../benchmarks/research/league/dev-1024.jsonl) it won 2,057 and lost 2,033 with six cuts. Its **50.29%** score has a paired 95% interval of **49.12–51.45%**. The two evaluations use the same draws and cannot serve as independent confirmations.

The [2,048-update export](../../benchmarks/research/league/export-2048.json) reached **1,047,727 completed games** and excluded 849 cuts. Of these completed games, 524,668 used the current policy on both sides, 261,598 used an archived opponent and 261,461 used a rolling opponent. The run logged 67,390,312 decisions and 248 rejected attempts. The actor matched all 437 native checks. On the [archive development pool](../../benchmarks/research/league/dev-2048.jsonl) the score against its parent was 49.87% [48.68, 51.09] with 2,041 wins, 2,052 losses and three cuts. This interval includes an even result.

At update 4,096, the [export](../../benchmarks/research/league/export-4096.json) recorded **2,095,527 completions** and 1,625 cuts from 2,097,152 starts. The run logged 134,096,918 decisions. The exported actor matched all 437 checks. Against the parent in 2,048 pairs on the [archive development pool](../../benchmarks/research/league/dev-4096.jsonl), it won 2,108 and lost 1,982 with six cuts for **51.54%** [50.26, 52.82]. The first training segment ends here. The second begins with these weights, optimizer state and rolling opponents.

At update 8,192 the [export](../../benchmarks/research/league/export-8192.json) had **4,191,070 completed games** out of 4,194,304 starts, excluding 3,234 cuts. These included 2,095,905 games with the current policy on both sides, 1,048,090 against the archive and 1,047,075 against rolling opponents. Across 157,346,231 turns we recorded 267,140,784 decisions. The export matched all 437 top choices. On the [archive development pool](../../benchmarks/research/league/dev-8192.jsonl) it won 2,049 and lost 2,043 with four cuts for **50.07%** [48.80, 51.32]. The advantage seen at update 4,096 is uncertain at this later checkpoint.

### Factory development pool

On the original [factory development teams](../../benchmarks/research/league/factory.jsonl), update 512 scored **51.05%** against its starting policy, with 2,089 wins, 2,003 losses and four cuts [49.83, 52.23]. Update 1,024 scored **51.34%**, with 2,102 wins, 1,992 losses and two cuts [50.06, 52.58]. Both intervals resample whole pairs with cuts scored as draws. These are repeated development checks using the same 2,048 seeds. The second interval narrowly excludes 50% before any correction for checkpoint selection. Its result on the distinct archive distribution is still inconclusive.

Update 2,048 scored **51.81%** on this pool, with 2,121 wins, 1,973 losses and two cuts [50.54, 53.04]. Cuts score half in these development comparisons. The corresponding archive comparison is inconclusive. These repeated development tests share seeds and opponents. A favorable score here does not establish an improvement with search.

Update 4,096 scored **51.75%** [50.46, 53.05] with 2,118 wins, 1,975 losses and three cuts on the factory teams. The nominal intervals favor the newer actor on both development pools. We repeatedly examined the same two sets of seeds, so treat these intervals as exploratory. The [4,096-update actor](../../models/research/league-4096.safetensors) is available for replication.

Update 8,192 scored **52.95%** [51.62, 54.28] with 2,168 wins, 1,926 losses and two cuts on the factory pool. The two pools tell different stories at this checkpoint. The newer actor remains a development candidate. The [saved actor](../../models/research/league-8192.safetensors) can be loaded into the same local tests.

We froze [update 1,024](../../models/research/league-1024.safetensors) for local Showdown tests. Use the same pilot and one CPU thread per player, 50 ms per decision and eight samples. Start at seed 92021000 against [the registered main actor](https://github.com/GavinCouch/pokemon-battle-bot/tree/a166b85), then 94100000 against the [starting actor](https://github.com/GavinCouch/pokemon-battle-bot/blob/6ea7d22/models/research/variety-1500.safetensors). The latter trial isolates the contribution of the league training. Each uses 1,000 new team pairs played from both seats. Confirm a gain against main on a further independent block and check for regressions before changing any shipped actor.

Against its own starting actor, [update 1,024 scored 48.75%](../../benchmarks/research/league/origin/summary.json) with 975 wins and 1,025 losses. The paired 95% interval was 46.75% to 50.70%. The [two seats](../../benchmarks/research/league/origin/stability.json) scored 47.7% and 49.8%. The [opponent audit](../../benchmarks/research/league/origin/draws.json) found no full-team overlap with the three source pools. The [recorded commands](../../benchmarks/research/league/origin/recipe.json) differed only in policy file. Neither seat needed a fallback or a request correction. We verified 788,327 public messages and 77,841 native requests. Median times were 58.70 and 58.78 ms. The 95th percentiles reached 124.05 and 125.67 ms on the busy M5 Pro.

Against the previous main actor the same checkpoint won 1,027 and lost 973 for 51.35% [49.40%, 53.35%]. Neither result is conclusive.

```sh
python learning/compare.py runs/variety-1500.safetensors runs/league-a/actor-512.safetensors models/research/league-1024.safetensors runs/league-a/actor-2048.safetensors models/research/league-4096.safetensors models/research/league-8192.safetensors --ou-dev runs/ou-dev.json.gz --pairs 2048 --threads 1 --batch 512 --seed 74571001 --device cpu
```

To audit the actual number of training games after a resume, pass the last checkpoint of each successive segment. The [counter](../../learning/league_report.py) checks the predecessor hash, goal, inputs and all incremental counts. It stops at the requested update even when training continued in the same directory.

```sh
python learning/league_report.py runs/league-a/update-512.json runs/league-b/update-1024.json
```

## Run locally

Build the [OU environment](../ou-learning.md) first. The paths below refer to the starting policy, four independent archives and the training split generated from the population recipe. The development and test teams stay out of the training pool.

```sh
cargo build --manifest-path engine/Cargo.toml --locked --release --bin selfplay --bin policy
cargo test --manifest-path engine/Cargo.toml --locked --release --lib --bin selfplay
OU_LEAGUE_BINARY=engine/target/release/selfplay python -m unittest discover -s learning -p test_league.py

set -- --binary engine/target/release/selfplay --initial runs/variety-1500.safetensors \
  --pool runs/pop.json.gz --archive models/ou/policy.safetensors runs/ou-250.safetensors \
  runs/ou-2000.safetensors runs/population-2000.safetensors \
  --batch 512 --updates 200000 --goal 100000000 --refresh 256 --save 512 --report 32 \
  --seed 68150314 --threads 8
python learning/league.py train "$@" --out runs/league-a --stop 512
python learning/league.py train "$@" --out runs/league-b --resume runs/league-a/update-512.json
python learning/league.py export runs/league-a/update-512.json runs/variety-1500.safetensors runs/actor-512.safetensors
npm run build
python learning/check_inference.py engine/target/release/policy runs/actor-512.safetensors
```

The original 100 million figure sets the training schedule. The 24-hour project cutoff takes precedence. See the logs for actual totals. Compare exported actors with their parent on independent seeds. The [Showdown gate](../../benchmarks/research/) still requires the whole player to improve on two independent blocks at equal budgets. Training scores and win rates against older snapshots do not determine promotion.
