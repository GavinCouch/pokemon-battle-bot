//! Offline data generation. Agents only receive views and their own
//! random streams. A separate observer labels synthetic positions after
//! both players have committed. No training log is fed back to the players.
use battle_engine::{
    features::{Features, WIDTH},
    guidance::Guidance,
    model::Network,
    priors::{REVISION, ou_priors, priors},
    protocol,
    search::{self, Information, Options},
    value::{self, Input},
};
use pikapro::{
    Battle, BattleEvent, BattleOptions, BattleRng, Choice, Format, Request, Seed, SideId,
    SlotAction, Team,
};
use pikapro_protocol::{Perspective, Renderer};
use pikapro_rl::{
    encode::{Encoder, ViewCtx},
    env::shown,
    tables::Tables,
};
use pikapro_teams::{Mode, TeamGenerator};
use pikapro_view::{OwnOverlay, OwnTeam, PlayerView, PublicTracker, Unavailable};
use rayon::prelude::*;
use serde_json::json;
use std::{
    env,
    error::Error,
    fs::File,
    io::{BufWriter, Write},
    path::Path,
    time::Instant,
};

#[derive(serde::Deserialize)]
struct Pool {
    revision: String,
    format: String,
    split: String,
    teams: Vec<String>,
}

enum Source {
    Random(Box<TeamGenerator>),
    Ou(Vec<Team>),
}

impl Source {
    fn team(&self, rng: &mut BattleRng) -> Team {
        match self {
            Source::Random(g) => g.team(draw_u64(rng)).unwrap(),
            Source::Ou(pool) => pool[rng.random(pool.len() as u32) as usize].clone(),
        }
    }
}

struct Config {
    tables: Tables,
    generator: Source,
    policy: Network,
    critic: Option<value::Value>,
    options: Options,
    stride: usize,
    demonstrations: bool,
    seed: u64,
}
struct Trial {
    states: Vec<Input>,
    examples: Vec<Vec<f32>>,
    score: f32,
    turns: usize,
    cuts: usize,
    fallback: usize,
    rejected: usize,
}

fn draw_u64(r: &mut BattleRng) -> u64 {
    (r.next_u32() as u64) << 32 | r.next_u32() as u64
}

struct Agent<'a> {
    cfg: &'a Config,
    rng: BattleRng,
    temp: f32,
    use_search: bool,
}

impl Agent<'_> {
    fn choose(
        &mut self,
        view: PlayerView<'_>,
        history: &[String],
        mask: u16,
        mid_turn: bool,
        save: bool,
    ) -> (SlotAction, Option<Vec<f32>>, bool) {
        let mask = protocol::playable(mask);
        if mask.is_power_of_two() {
            return (protocol::slot(mask.trailing_zeros() as usize), None, false);
        }
        let valid: [bool; 14] = std::array::from_fn(|k| mask & (1 << k) != 0);
        let cfg = self.cfg;
        let mut x = [0.; WIDTH];
        Features.encode(&view, &cfg.tables, &mut x);
        let prediction = cfg.policy.predict(&x, &valid);
        if self.use_search {
            let ctx = ViewCtx::new(&view, &cfg.tables);
            let info = Information {
                ctx: &ctx,
                history,
                mask,
                mid_turn,
                seed: draw_u64(&mut self.rng),
                start: Instant::now(),
                budget_ms: 1000,
            };
            let guide = Guidance {
                prediction: Some(prediction),
                reply: None,
                value: cfg.critic.as_ref(),
                policy_weight: 0.57,
                rival_weight: 0.3,
                blend: 0.65,
            };
            if let Some(result) = search::consider(&info, &cfg.options, &guide) {
                let k = (0..14)
                    .find(|&j| valid[j] && result["action"] == protocol::command(j))
                    .expect("unoffered demonstration");
                let example = (save && cfg.demonstrations).then(|| {
                    let mut row = Vec::with_capacity(WIDTH + 16);
                    row.push(k as f32);
                    row.push(result["probability"].as_f64().unwrap() as f32);
                    row.extend(valid.map(|v| if v { 1. } else { 0. }));
                    row.extend_from_slice(&x);
                    row
                });
                return (protocol::slot(k), example, false);
            }
        }
        let mut best = f32::NEG_INFINITY;
        let mut chosen = 14;
        for (k, logit) in prediction.logits.iter().enumerate() {
            if !valid[k] {
                continue;
            }
            let u = (self.rng.next_u32() as f64 + 0.5) / 4294967296.;
            let score = logit - self.temp * (-u.ln()).ln() as f32;
            if score > best {
                best = score;
                chosen = k;
            }
        }
        assert!(chosen < 14);
        (protocol::slot(chosen), None, self.use_search)
    }
}

fn play(cfg: &Config, index: usize) -> Trial {
    play_pair(cfg, index, None)
}

fn play_pair(cfg: &Config, index: usize, fixture: Option<[Team; 2]>) -> Trial {
    let mut rng = BattleRng::new(Seed::fast(
        cfg.seed
            .wrapping_add(0x9e3779b97f4a7c15u64.wrapping_mul(index as u64)),
    ));
    let format = if matches!(cfg.generator, Source::Ou(_)) {
        Format::gen9_ou()
    } else {
        Format::gen9_random_battle()
    };
    let mut tracker = PublicTracker::for_format(&format);
    let generate = fixture.is_none();
    let teams = fixture.unwrap_or_else(|| std::array::from_fn(|_| cfg.generator.team(&mut rng)));
    let mut own = teams
        .each_ref()
        .map(|team| OwnTeam::from_team(team, &format));
    let renderer = Renderer::new(&format, Perspective::Spectator);
    let mut b = Battle::new(
        format,
        teams,
        BattleOptions::new(Seed::fast(draw_u64(&mut rng))),
    )
    .unwrap();
    let mut players = SideId::BOTH.map(|side| Agent {
        cfg,
        rng: BattleRng::new(Seed::fast(draw_u64(&mut rng))),
        temp: [0.08, 0.55, 0.85, 1.05][rng.random(4) as usize],
        use_search: cfg.options.nodes > 0 && (side == SideId::P1 || !index.is_multiple_of(3)),
    });
    let mut result = Trial {
        states: vec![],
        examples: vec![],
        score: 0.,
        turns: 0,
        cuts: 0,
        fallback: 0,
        rejected: 0,
    };
    let mut before_upkeep = true;
    let mut history = vec![];
    let offset = rng.random(cfg.stride as u32) as usize;
    for step in 0..450 {
        if cfg.options.nodes > 0 {
            history.extend(renderer.log(b.events()));
        }
        for event in b.drain_events() {
            match &event {
                BattleEvent::Turn { .. } => before_upkeep = true,
                BattleEvent::Upkeep => before_upkeep = false,
                _ => {}
            }
            tracker.apply(&event);
        }
        if let Some(end) = b.result() {
            result.score = match end.winner {
                Some(SideId::P1) => 1.,
                Some(SideId::P2) => -1.,
                None => 0.,
            };
            return result;
        }
        if let Request::TeamPreview { bring } = b.request(SideId::P1) {
            assert_eq!(bring, 6);
            for side in SideId::BOTH {
                let mut order = [0, 1, 2, 3, 4, 5];
                players[side.index()].rng.shuffle(&mut order);
                b.submit(side, Choice::team(&order)).unwrap();
            }
            continue;
        }
        result.turns = b.state().turn as usize;
        if result.turns >= 200 {
            break;
        }
        let save = generate && step % cfg.stride == offset;
        let mut choices = [None, None];
        for side in SideId::BOTH {
            let i = side.index();
            if b.request(side) == Request::Wait {
                continue;
            }
            let mut overlay = OwnOverlay::from_battle(&b, side);
            let mid_turn = before_upkeep && matches!(b.request(side), Request::ForceSwitch { .. });
            for _ in 0..8 {
                own[i].observe(&overlay);
                let mask = shown(&b, &overlay, &tracker, side)
                    .slot(0)
                    .iter()
                    .fold(0u16, |m, a| m | (1 << protocol::index(*a)));
                assert_ne!(mask, 0);
                let view = PlayerView::new(side, &tracker, &overlay).with_team(&own[i]);
                let (act, example, fallback) =
                    players[i].choose(view, &history, mask, mid_turn, save);
                let choice = Choice::single(act);
                if b.legal_actions(side).is_legal(&choice) {
                    if let Some(mut example) = example {
                        example.push(if side == SideId::P1 { 1. } else { -1. });
                        result.examples.push(example);
                    }
                    result.fallback += usize::from(fallback);
                    choices[i] = Some(choice);
                    break;
                }
                let refusal = match act {
                    SlotAction::Move { index, .. } => Unavailable::Move { index },
                    SlotAction::Switch(_) => Unavailable::Switch,
                    _ => panic!("unrecognized refusal"),
                };
                assert!(overlay.reject(&b, 0, refusal));
                result.rejected += 1;
            }
            assert!(choices[i].is_some());
        }
        // This observer is the only non-referee reader of the full state.
        // The decisions above are already final and have no handle to it.
        if save {
            result.states.push(value::encode(&b, true));
        }
        for (side, choice) in SideId::BOTH.into_iter().zip(choices) {
            if let Some(c) = choice {
                b.submit(side, c).unwrap();
            }
        }
    }
    result.cuts = 1;
    result
}

fn floats(dst: &mut impl Write, row: &[f32]) -> std::io::Result<()> {
    for v in row {
        dst.write_all(&v.to_le_bytes())?;
    }
    Ok(())
}

// The caller selects entire legal teams. The decision policy, game seed,
// preview randomization and opponent set are common to every candidate.
#[derive(serde::Deserialize)]
struct League {
    format: String,
    revision: String,
    seed: u64,
    candidates: Vec<String>,
    opponents: Vec<String>,
}

fn rank_teams(args: &[String]) -> Result<(), Box<dyn Error>> {
    if args.len() != 4 {
        return Err("Expected --rank-teams POLICY INPUT THREADS".into());
    }
    let league: League = serde_json::from_reader(File::open(&args[2])?)?;
    let threads: usize = args[3].parse()?;
    if league.format != "gen9ou"
        || league.revision != REVISION
        || !(1..=64).contains(&threads)
        || league.candidates.is_empty()
        || league.opponents.is_empty()
        || league
            .candidates
            .len()
            .saturating_mul(league.opponents.len())
            > 500_000
    {
        return Err("Invalid OU tournament".into());
    }
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .stack_size(4 * 1024 * 1024)
        .build_global()?;
    let format = Format::gen9_ou();
    let (candidates, bad) = pikapro_rl::teams::import_pool(&league.candidates, &format);
    let (opponents, other) = pikapro_rl::teams::import_pool(&league.opponents, &format);
    if !bad.is_empty() || !other.is_empty() {
        return Err("Invalid OU team in league".into());
    }
    let cfg = Config {
        policy: Network::load_for(Path::new(&args[1]), "gen9ou")?,
        critic: None,
        generator: Source::Ou(vec![]),
        tables: Tables::for_format(&format),
        options: Options::default(),
        stride: 1,
        demonstrations: false,
        seed: league.seed,
    };
    let rows: Vec<_> = candidates.par_iter().enumerate().map(|(i, candidate)| {
        let (mut wins, mut losses, mut cuts, mut rejections) = (0,0,0,0);
        let mut paired = Vec::new();
        for (j, opponent) in opponents.iter().enumerate() {
            let mut points = 0;
            for reverse in [false, true] {
                let mut teams = [candidate.team.clone(), opponent.team.clone()];
                if reverse { teams.swap(0,1); }
                let game = play_pair(&cfg,j,Some(teams));
                let score = if reverse { -game.score } else { game.score };
                wins += usize::from(score > 0.);
                losses += usize::from(score < 0.);
                cuts += game.cuts;
                rejections += game.rejected;
                points += (score + 1.) as u8;
            }
            paired.push(points);
        }
        json!({"candidate":i, "wins":wins, "losses":losses, "cuts":cuts, "rejections":rejections, "halfPoints":paired})
    }).collect();
    println!("{}", serde_json::to_string(&rows)?);
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut a: Vec<_> = env::args().skip(1).collect();
    if a.first().is_some_and(|x| x == "--rank-teams") {
        return rank_teams(&a);
    }
    let ou_pool = if let Some(i) = a.iter().position(|a| a == "--ou-pool") {
        a.remove(i);
        if i >= a.len() {
            return Err("Missing OU training pool".into());
        }
        Some(a.remove(i))
    } else {
        None
    };
    let format_id = if ou_pool.is_some() {
        "gen9ou"
    } else {
        "gen9randombattle"
    };
    let critic = if let Some(i) = a.iter().position(|a| a == "--value") {
        a.remove(i);
        let path = a.get(i).ok_or("Expected path after --value")?;
        let v = value::Value::load_for(Path::new(path), format_id)?;
        a.remove(i);
        Some(v)
    } else {
        None
    };
    if a.len() != 8 && a.len() != 9 {
        return Err(
            "Expected POLICY OUTPUT GAMES SEED THREADS STRIDE NODES WORLDS [DEMONSTRATIONS] [--value CHECKPOINT] [--ou-pool TRAINING_SET]".into(),
        );
    }
    let count: usize = a[2].parse()?;
    let threads: usize = a[4].parse()?;
    let stride: usize = a[5].parse()?;
    let mut options = Options::parse(&[
        "--nodes".into(),
        a[6].clone(),
        "--worlds".into(),
        a[7].clone(),
    ])?;
    options.inspect = false;
    if !(1..=64).contains(&threads)
        || !(1..=64).contains(&stride)
        || !(1..=10_000_000).contains(&count)
        || (a.len() == 9 && options.nodes == 0)
    {
        return Err("Invalid generator settings".into());
    }
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .stack_size(4 * 1024 * 1024)
        .build_global()?;
    let (format, generator) = if let Some(path) = ou_pool {
        ou_priors();
        let file = flate2::read::GzDecoder::new(File::open(path)?);
        let data: Pool = serde_json::from_reader(file)?;
        if data.format != format_id || data.revision != REVISION || data.split != "train" {
            return Err("Expected a matching OU training split".into());
        }
        let format = Format::gen9_ou();
        let (pool, rejects) = pikapro_rl::teams::import_pool(&data.teams, &format);
        if pool.is_empty() || !rejects.is_empty() {
            return Err("Invalid OU training pool".into());
        }
        let teams = pool.into_iter().map(|sheet| sheet.team).collect();
        (format, Source::Ou(teams))
    } else {
        priors();
        let format = Format::gen9_random_battle();
        let g = TeamGenerator::new(&format, Mode::Sets)?;
        (format, Source::Random(Box::new(g)))
    };
    let cfg = Config {
        policy: Network::load_for(Path::new(&a[0]), format_id)?,
        critic,
        generator,
        tables: Tables::for_format(&format),
        options,
        stride,
        demonstrations: a.len() == 9,
        seed: a[3].parse()?,
    };
    let stream = |path: &str, columns: usize| -> std::io::Result<_> {
        let mut out = BufWriter::with_capacity(1 << 20, File::create_new(path)?);
        writeln!(
            out,
            "{}",
            json!({"revision":REVISION,"format":format_id,"columns":columns,
            "games":count,"seed":cfg.seed,"stride":cfg.stride,"nodes":cfg.options.nodes,
            "worlds":cfg.options.worlds,"dtype":"<f4", "value_guide":cfg.critic.is_some(),
             "schema":"matchups-v2"})
        )?;
        Ok(out)
    };
    let mut values = stream(&a[1], 2 * value::SIDE + 2)?;
    let mut demos = a.get(8).map(|path| stream(path, WIDTH + 19)).transpose()?;
    let start = Instant::now();
    let (mut states, mut examples, mut turns, mut cuts, mut fallbacks, mut rejected) =
        (0, 0, 0, 0, 0, 0);
    for begin in (0..count).step_by(256) {
        let end = count.min(begin + 256);
        let games: Vec<_> = (begin..end)
            .into_par_iter()
            .map(|i| play(&cfg, i))
            .collect();
        for (i, game) in games.into_iter().enumerate() {
            let outcome = [(begin + i) as f32, game.score];
            turns += game.turns;
            cuts += game.cuts;
            fallbacks += game.fallback;
            rejected += game.rejected;
            for x in game.states {
                floats(&mut values, &outcome)?;
                floats(&mut values, &x[0])?;
                floats(&mut values, &x[1])?;
                states += 1;
            }
            if let Some(log) = &mut demos {
                for row in game.examples {
                    floats(log, &outcome)?;
                    floats(log, &row)?;
                    examples += 1;
                }
            }
        }
        if begin == 0 || end == count || end.is_multiple_of(4096) {
            let seconds = start.elapsed().as_secs_f32();
            println!(
                "{}",
                json!({"games":end,"states":states,"examples":examples,"turns":turns,"cuts":cuts,
                "fallbacks":fallbacks,"rejected":rejected,"seconds":seconds,"gamesPerSecond":end as f32/seconds})
            );
        }
    }
    values.flush()?;
    if let Some(log) = &mut demos {
        log.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_standing_revival_chooses_a_fainted_teammate() {
        let revival = 0b111111000000000;
        assert_eq!(protocol::playable(revival), 0b011111000000000);
        assert_eq!(protocol::playable(1 << 14), 1 << 14);
        assert_eq!(protocol::playable(8191), 8191);
    }
}
