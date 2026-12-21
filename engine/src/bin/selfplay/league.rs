//! CPU-only OU population training. The tournament referee never loads the
//! optimizer or a live checkpoint. The only input to an agent is its view.
use super::*;
use battle_engine::model::head::{self, FULL, GROUPS, PART};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const ROLLING: usize = 3;

pub(super) struct Round<'a> {
    pub rival: Option<(usize, &'a Network, f32)>,
    pub learning: [Option<Box<Trace>>; 2],
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Job {
    revision: String,
    signature: String,
    initial: PathBuf,
    pool: PathBuf,
    archive: Vec<PathBuf>,
    output: PathBuf,
    resume: Option<PathBuf>,
    batch: usize,
    threads: usize,
    seed: u64,
    #[serde(default)]
    validate_only: bool,
    updates: usize,
    stop: usize,
    goal: u64,
    save: usize,
    report: usize,
    refresh: usize,
    lr: f32,
    entropy: f32,
}

impl Job {
    fn validate(&self) -> Result<()> {
        if self.revision != REVISION
            || self.signature.len() != 64
            || !self.signature.bytes().all(|b| b.is_ascii_hexdigit())
            || !(1..=64).contains(&self.threads)
            || !(8..=8192).contains(&self.batch)
            || !(2..=12).contains(&self.archive.len())
            || !(1..=12_000_000).contains(&self.updates)
            || self.updates.checked_mul(self.batch).is_none()
            || self.save == 0
            || self.report == 0
            || self.refresh == 0
            || self.goal == 0
            || self.stop > self.updates
            || !(0.000001..=0.005).contains(&self.lr)
            || !(0.0..=0.1).contains(&self.entropy)
            || !self.output.is_dir()
        {
            return Err("Invalid OU league schedule".into());
        }
        Ok(())
    }
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Debug)]
struct Totals {
    games: u64,
    cuts: u64,
    turns: u64,
    decisions: u64,
    rejected: u64,
    self_play: u64,
    archive: u64,
    archive_points: u64,
    rolling: u64,
    rolling_points: u64,
}

impl Totals {
    fn add(&mut self, rhs: &Self) {
        self.games += rhs.games;
        self.cuts += rhs.cuts;
        self.turns += rhs.turns;
        self.decisions += rhs.decisions;
        self.rejected += rhs.rejected;
        self.self_play += rhs.self_play;
        self.archive += rhs.archive;
        self.archive_points += rhs.archive_points;
        self.rolling += rhs.rolling;
        self.rolling_points += rhs.rolling_points;
    }
}

// Each game produces at most two contributions. Defer reductions until
// after fan-in so Rayon may steal individual games without changing the
// order of any f32 addition in the original optimizer.
struct Contribution {
    entropy: f64,
    values: Box<[f32; PART]>,
}

struct Game {
    totals: Totals,
    seats: [Option<Contribution>; 2],
}

struct Batch {
    totals: Totals,
    entropy: f64,
    grad: [f32; PART],
}

impl Batch {
    fn empty() -> Self {
        Self {
            totals: Totals::default(),
            entropy: 0.,
            grad: [0.; PART],
        }
    }
    fn add(&mut self, part: Self) {
        self.totals.add(&part.totals);
        self.entropy += part.entropy;
        for (g, v) in self.grad.iter_mut().zip(part.grad) {
            *g += v;
        }
    }

    fn play_one(
        config: &Config,
        league: &Rivals,
        index: usize,
        group: usize,
        entropy: f32,
    ) -> Game {
        // Independently choose the opponent, its seat and its temperature.
        let mut rng = BattleRng::new(Seed::fast(
            config.seed ^ 0x67cbe288a5a7d58e ^ (index as u64).wrapping_mul(0xed734fe114d64a1b),
        ));
        let kind = rng.random(4);
        let mut round = Round {
            rival: if kind < 2 {
                None
            } else {
                let options = if kind == 2 {
                    &league.archive
                } else {
                    &league.rolling
                };
                let model = &options[rng.random(options.len() as u32) as usize];
                Some((
                    rng.random(2) as usize,
                    model,
                    [0.15, 0.6, 0.9, 1.][rng.random(4) as usize],
                ))
            },
            learning: [None, None],
        };
        for (i, seat) in round.learning.iter_mut().enumerate() {
            if round.rival.is_none_or(|r| r.0 != i) {
                *seat = Some(Box::new(Trace::new(group, entropy)));
            }
        }
        let result = play(config, index, Some(&mut round));
        assert_eq!(result.fallback, 0);
        let mut game = Game {
            totals: Totals::default(),
            seats: [None, None],
        };
        let t = &mut game.totals;
        t.games += 1;
        t.turns += result.turns as u64;
        t.rejected += result.rejected as u64;
        if result.cuts > 0 {
            t.cuts += 1;
            return game;
        }
        if let Some((foe, _, _)) = round.rival {
            // Two points for a win, one for a tie, always from the learner's seat.
            let points = (1.
                + if foe == 1 {
                    result.score
                } else {
                    -result.score
                }) as u64;
            if kind == 2 {
                t.archive += 1;
                t.archive_points += points;
            } else {
                t.rolling += 1;
                t.rolling_points += points;
            }
        } else {
            t.self_play += 1;
        }
        for (seat, tape) in round.learning.into_iter().enumerate() {
            if let Some(x) = tape {
                let mut values = Box::new([0.; PART]);
                t.decisions += x.decisions;
                x.finish(
                    if seat == 0 {
                        result.score
                    } else {
                        -result.score
                    },
                    &mut values,
                );
                game.seats[seat] = Some(Contribution {
                    entropy: x.entropy,
                    values,
                });
            }
        }
        game
    }

    fn reduce_eight(games: &[Game]) -> Self {
        let mut batch = Self::empty();
        for game in games {
            batch.totals.add(&game.totals);
            for seat in game.seats.iter().flatten() {
                batch.entropy += seat.entropy;
                for (sum, &v) in batch.grad.iter_mut().zip(seat.values.iter()) {
                    *sum += v;
                }
            }
        }
        batch
    }
}

// Store f32 bit patterns to keep pause/resume exact without a Python pickle.
// A model export uses only weights and the initial policy, never gradients.
#[derive(Serialize, Deserialize)]
struct Checkpoint {
    schema: String,
    signature: String,
    update: usize,
    totals: Totals,
    weights: Vec<u32>,
    first: Vec<u32>,
    second: Vec<u32>,
    history: Vec<Vec<u32>>,
}

fn pack(values: &[f32]) -> Vec<u32> {
    values.iter().map(|v| v.to_bits()).collect()
}
fn unpack(bits: &[u32]) -> Result<Vec<f32>> {
    let values: Vec<_> = bits.iter().copied().map(f32::from_bits).collect();
    if values.len() != FULL || !values.iter().all(|v| v.is_finite()) {
        return Err("Malformed league weights".into());
    }
    Ok(values)
}

struct Rivals {
    archive: Vec<Network>,
    rolling: Vec<Network>,
}

struct Adam {
    anchor: Vec<f32>,
    weights: Vec<f32>,
    first: Vec<f32>,
    second: Vec<f32>,
    update: usize,
    totals: Totals,
}

impl Adam {
    fn new(anchor: Vec<f32>) -> Self {
        Self {
            weights: anchor.clone(),
            anchor,
            first: vec![0.; FULL],
            second: vec![0.; FULL],
            update: 0,
            totals: Totals::default(),
        }
    }

    fn step(&mut self, batch: &Batch, group: usize, lr: f32) -> Result<f32> {
        let n = batch.totals.decisions as f32;
        let norm = batch.grad.iter().map(|g| g * g).sum::<f32>().sqrt() / n;
        if n < 1. || !norm.is_finite() {
            return Err("Empty or nonfinite league gradient".into());
        }
        let scale = 1. / (n * norm.max(1.));
        let rate = lr / (1. + self.update as f32 / 12_000.).sqrt();
        let bias = |t: usize| {
            (
                1. / (1. - 0.9_f32.powi(t as i32)),
                1. / (1. - 0.999_f32.powi(t as i32)),
            )
        };
        let actor = bias(self.update + 1);
        let rows = bias(self.update / GROUPS + 1);
        for (i, g) in batch.grad.iter().enumerate() {
            let j = head::index(group, i);
            let change = self.weights[j] - self.anchor[j];
            let value = g * scale - 0.0005 * change;
            self.first[j] = 0.9 * self.first[j] + 0.1 * value;
            self.second[j] = 0.999 * self.second[j] + 0.001 * value * value;
            let (a, b) = if i < head::WIDTH { actor } else { rows };
            let direction = self.first[j] * a / ((self.second[j] * b).sqrt() + 0.00001);
            let step = rate * if i < head::WIDTH { 0.4 } else { 1. };
            self.weights[j] = self.anchor[j] + (change + step * direction).clamp(-0.12, 0.12);
        }
        self.totals.add(&batch.totals);
        self.update += 1;
        Ok(norm)
    }

    fn save(&self, job: &Job, league: &Rivals) -> Result<()> {
        let history = league
            .rolling
            .iter()
            .map(|p| p.head().map(|v| pack(&v)))
            .collect::<Result<Vec<_>>>()?;
        let data = Checkpoint {
            schema: "ou-league-v1".into(),
            signature: job.signature.clone(),
            update: self.update,
            totals: self.totals.clone(),
            weights: pack(&self.weights),
            first: pack(&self.first),
            second: pack(&self.second),
            history,
        };
        let dst = job.output.join(format!("update-{}.json", self.update));
        let tmp = dst.with_extension("partial");
        let mut file = File::create_new(&tmp)?;
        file.write_all(&serde_json::to_vec(&data)?)?;
        file.sync_all()?;
        fs::hard_link(&tmp, &dst)?;
        fs::remove_file(tmp)?;
        Ok(())
    }

    fn restore(&mut self, job: &Job, league: &mut Rivals, path: &Path) -> Result<()> {
        if fs::metadata(path)?.len() > 8_000_000 {
            return Err("Excessive league state size".into());
        }
        let data: Checkpoint = serde_json::from_reader(File::open(path)?)?;
        let t = &data.totals;
        if data.schema != "ou-league-v1"
            || data.signature != job.signature
            || data.update >= job.updates
            || data.update == 0
            || (job.stop != 0 && data.update >= job.stop)
            || t.games != data.update as u64 * job.batch as u64
            || t.cuts > t.games
            || t.games - t.cuts >= job.goal
            || t.self_play + t.archive + t.rolling != t.games - t.cuts
            || t.archive_points > 2 * t.archive
            || t.rolling_points > 2 * t.rolling
            || t.decisions == 0
            || data.history.len() != ROLLING
        {
            return Err(
                "Checkpoint and OU schedule do not match or training already complete".into(),
            );
        }
        self.weights = unpack(&data.weights)?;
        self.first = unpack(&data.first)?;
        self.second = unpack(&data.second)?;
        if self.second.iter().any(|v| *v < 0.)
            || self
                .weights
                .iter()
                .zip(&self.anchor)
                .any(|(x, y)| (x - y).abs() > 0.121)
        {
            return Err("Invalid Adam state or parameter drift".into());
        }
        for (p, values) in league.rolling.iter_mut().zip(&data.history) {
            p.set_head(&unpack(values)?)?;
        }
        self.update = data.update;
        self.totals = data.totals;
        Ok(())
    }
}

pub(super) fn run(input: &Path) -> Result<()> {
    let job: Job = serde_json::from_reader(File::open(input)?)?;
    job.validate()?;
    rayon::ThreadPoolBuilder::new()
        .num_threads(job.threads)
        .stack_size(4 * 1024 * 1024)
        .build_global()?;
    let pools: Pool =
        serde_json::from_reader(flate2::read::GzDecoder::new(File::open(&job.pool)?))?;
    if pools.revision != REVISION || pools.split != "train" || pools.format != "gen9ou" {
        return Err("Only a matching OU training pool can enter the league".into());
    }
    let format = Format::gen9_ou();
    let (pool, rejects) = pikapro_rl::teams::import_pool(&pools.teams, &format);
    if pool.is_empty() || !rejects.is_empty() {
        return Err("Invalid training teams".into());
    }
    let mut config = Config {
        policy: Network::load_for(&job.initial, "gen9ou")?,
        critic: None,
        generator: Source::Ou(pool.into_iter().map(|x| x.team).collect()),
        tables: Tables::for_format(&format),
        options: Options::default(),
        stride: 1,
        demonstrations: false,
        seed: job.seed,
    };
    let mut rivals = Rivals {
        archive: job
            .archive
            .iter()
            .map(|p| Network::load_for(p, "gen9ou"))
            .collect::<Result<Vec<_>>>()?,
        rolling: (0..ROLLING)
            .map(|_| Network::load_for(&job.initial, "gen9ou"))
            .collect::<Result<Vec<_>>>()?,
    };
    let mut learner = Adam::new(config.policy.head()?);
    if let Some(path) = &job.resume {
        learner.restore(&job, &mut rivals, path)?;
        config.policy.set_head(&learner.weights)?;
    }
    if job.validate_only {
        println!(
            "{}",
            json!({"validated":true,"update":learner.update,"games":learner.totals.games})
        );
        return Ok(());
    }
    let start = Instant::now();
    let prior = learner.totals.games;
    let mut entropy = 0.;
    let mut decisions = 0;
    while learner.update < job.updates {
        // Fixed groups and serial accumulation make floating point sums
        // independent of worker scheduling, including across a restart.
        let group = (learner.update * 5) % GROUPS;
        let begin = learner.update * job.batch;
        let games: Vec<_> = (0..job.batch)
            .into_par_iter()
            .with_max_len(1)
            .map(|i| Batch::play_one(&config, &rivals, begin + i, group, job.entropy))
            .collect();
        let chunks: Vec<_> = games.par_chunks(8).map(Batch::reduce_eight).collect();
        let mut batch = Batch::empty();
        for x in chunks {
            batch.add(x);
        }
        let grad = learner.step(&batch, group, job.lr)?;
        config.policy.set_head(&learner.weights)?;
        let step = learner.update;
        if step.is_multiple_of(job.refresh) {
            let i = (step / job.refresh - 1) % ROLLING;
            rivals.rolling[i].set_head(&learner.weights)?;
        }
        let t = &learner.totals;
        entropy += batch.entropy;
        decisions += batch.totals.decisions;
        let completed = t.games - t.cuts;
        let done = step == job.stop || step == job.updates || completed >= job.goal;
        let save = done || step.is_multiple_of(job.save);
        if save {
            learner.save(&job, &rivals)?;
        }
        if step == 1 || save || step.is_multiple_of(job.report) {
            let sec = start.elapsed().as_secs_f64();
            println!(
                "{}",
                json!({"update":step,"totals":t,"completed":completed,
                "saved":save,"gradient_norm":grad,"entropy":entropy/decisions as f64,
                "games_per_second":(t.games-prior) as f64/sec,"seconds":sec})
            );
            decisions = 0;
            entropy = 0.;
        }
        if done {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_games_reduce_in_reference_order_even_with_a_cut() {
        let games: Vec<_> = (0..9)
            .map(|i| {
                let seat = |n| Contribution {
                    entropy: n as f64 / 7.,
                    values: Box::new([n; PART]),
                };
                let cut = i == 3;
                let mut totals = Totals::default();
                totals.games = 1;
                totals.cuts = u64::from(cut);
                Game {
                    totals,
                    seats: [
                        (!cut).then(|| seat(if i == 0 { 1.0e10 } else { 0.25 })),
                        (!cut && i % 2 == 0).then(|| seat(if i == 2 { -1.0e10 } else { 0.1 })),
                    ],
                }
            })
            .collect();
        let mut expected = Batch::empty();
        for group in games.chunks(8) {
            let mut batch = Batch::empty();
            for game in group {
                batch.totals.add(&game.totals);
                for seat in game.seats.iter().flatten() {
                    batch.entropy += seat.entropy;
                    for (i, g) in batch.grad.iter_mut().enumerate() {
                        *g += seat.values[i];
                    }
                }
            }
            expected.add(batch);
        }
        let parts: Vec<_> = games.par_chunks(8).map(Batch::reduce_eight).collect();
        let mut actual = Batch::empty();
        for part in parts {
            actual.add(part);
        }
        assert_eq!(actual.grad, expected.grad);
        assert_eq!(actual.entropy, expected.entropy);
        assert_eq!(actual.totals, expected.totals);
        assert_eq!((actual.totals.games, actual.totals.cuts), (9, 1));
    }

    #[test]
    fn ascent_modifies_actor_and_exactly_one_projection_block() {
        let mut batch = Batch::empty();
        batch.totals.decisions = 128;
        batch.grad.fill(1.);
        let mut adam = Adam::new(vec![0.; FULL]);
        adam.step(&batch, 4, 0.001).unwrap();
        assert_eq!(adam.weights.iter().filter(|v| **v > 0.).count(), PART);
        assert_eq!(unpack(&pack(&adam.weights)).unwrap(), adam.weights);
        assert_eq!(adam.totals.decisions, 128);
        batch.grad[1] = f32::NAN;
        assert!(adam.step(&batch, 5, 0.001).is_err());
        assert!(unpack(&[0; 8]).is_err());
    }
}
