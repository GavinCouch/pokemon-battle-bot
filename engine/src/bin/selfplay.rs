//! Offline data generation. Agents only receive views and their own
//! random streams. A separate observer labels synthetic positions after
//! both players have committed. No training log is fed back to the players.
use battle_engine::{
    features::{Features, WIDTH},
    guidance::Guidance,
    model::Network,
    priors::{REVISION, champions_ou_priors, ou_priors, priors},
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
    io::{BufWriter, Seek, Write},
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
    format: Format,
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
        let gimmick = protocol::format_gimmick(self.cfg.tables.format);
        let mask = protocol::playable(mask);
        if mask.is_power_of_two() {
            return (
                protocol::slot_for(mask.trailing_zeros() as usize, gimmick),
                None,
                false,
            );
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
                    .find(|&j| valid[j] && result["action"] == protocol::command_for(j, gimmick))
                    .expect("unoffered demonstration");
                let example = (save && cfg.demonstrations).then(|| {
                    let mut row = Vec::with_capacity(WIDTH + 16);
                    row.push(k as f32);
                    row.push(result["probability"].as_f64().unwrap() as f32);
                    row.extend(valid.map(|v| if v { 1. } else { 0. }));
                    row.extend_from_slice(&x);
                    row
                });
                return (protocol::slot_for(k, gimmick), example, false);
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
        (protocol::slot_for(chosen, gimmick), None, self.use_search)
    }
}

fn play(cfg: &Config, index: usize) -> Trial {
    let mut rng = BattleRng::new(Seed::fast(
        cfg.seed
            .wrapping_add(0x9e3779b97f4a7c15u64.wrapping_mul(index as u64)),
    ));
    let format = cfg.format.clone();
    let mut tracker = PublicTracker::for_format(&format);
    let teams = std::array::from_fn(|_| cfg.generator.team(&mut rng));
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
        let save = step % cfg.stride == offset;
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

fn write_header(out: &mut BufWriter<File>, meta: serde_json::Value) -> std::io::Result<()> {
    let line = meta.to_string();
    if line.len() > 1023 {
        return Err(std::io::Error::other("training header too long"));
    }
    out.rewind()?;
    writeln!(out, "{line:1023}")?;
    out.flush()
}

impl Trial {
    fn usable(&self, demos: bool) -> bool {
        self.cuts == 0
            && self.fallback == 0
            && self.rejected == 0
            && !self.states.is_empty()
            && (!demos || !self.examples.is_empty())
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut a: Vec<_> = env::args().skip(1).collect();
    let pool_path = if let Some(i) = a.iter().position(|a| a == "--pool" || a == "--ou-pool") {
        a.remove(i);
        if i >= a.len() {
            return Err("Missing training pool".into());
        }
        Some(a.remove(i))
    } else {
        None
    };
    let (format, format_id, generator) = if let Some(path) = pool_path {
        let file = flate2::read::GzDecoder::new(File::open(path)?);
        let data: Pool = serde_json::from_reader(file)?;
        if !protocol::is_constructed(&data.format)
            || data.revision != REVISION
            || data.split != "train"
        {
            return Err("Expected a matching constructed training split".into());
        }
        let format = Format::by_id(&data.format).ok_or("Unsupported format in training pool")?;
        if data.format == "gen9championsou" {
            champions_ou_priors();
        } else {
            ou_priors();
        }
        let (pool, rejects) = pikapro_rl::teams::import_pool(&data.teams, &format);
        if pool.is_empty() || !rejects.is_empty() {
            return Err("Invalid training pool".into());
        }
        let teams = pool.into_iter().map(|sheet| sheet.team).collect();
        let format_id = format.id;
        (format, format_id, Source::Ou(teams))
    } else {
        priors();
        let format = Format::gen9_random_battle();
        let g = TeamGenerator::new(&format, Mode::Sets)?;
        let format_id = format.id;
        (format, format_id, Source::Random(Box::new(g)))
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
            "Expected POLICY OUTPUT GAMES SEED THREADS STRIDE NODES WORLDS [DEMONSTRATIONS] [--value CHECKPOINT] [--pool TRAINING_SET]".into(),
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
    let tables = Tables::for_format(&format);
    let cfg = Config {
        format,
        policy: Network::load_for(Path::new(&a[0]), format_id)?,
        critic,
        generator,
        tables,
        options,
        stride,
        demonstrations: a.len() == 9,
        seed: a[3].parse()?,
    };
    let stream = |path: &str, columns: usize| -> std::io::Result<_> {
        let mut out = BufWriter::with_capacity(1 << 20, File::create_new(path)?);
        write_header(
            &mut out,
            json!({"quality_version":1,"sealed":false,"columns":columns}),
        )?;
        Ok(out)
    };
    let mut values = stream(&a[1], 2 * value::SIDE + 2)?;
    let mut demos = a.get(8).map(|path| stream(path, WIDTH + 19)).transpose()?;
    let start = Instant::now();
    let (mut states, mut examples, mut turns, mut cuts, mut fallbacks, mut rejected) =
        (0, 0, 0, 0, 0, 0);
    let mut usable = 0usize;
    for begin in (0..count).step_by(256) {
        let end = count.min(begin + 256);
        let games: Vec<_> = (begin..end)
            .into_par_iter()
            .map(|i| play(&cfg, i))
            .collect();
        for game in games {
            turns += game.turns;
            cuts += game.cuts;
            fallbacks += game.fallback;
            rejected += game.rejected;
            if !game.usable(cfg.demonstrations) {
                continue;
            }
            let outcome = [usable as f32, game.score];
            usable += 1;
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
                json!({"attempted":end,"completed":end-cuts,"discarded":end-cuts-usable,"games":usable,"states":states,"examples":examples,"turns":turns,"cuts":cuts,
                "fallbacks":fallbacks,"rejected":rejected,"seconds":seconds,"gamesPerSecond":usable as f32/seconds})
            );
        }
    }
    values.flush()?;
    if let Some(log) = &mut demos {
        log.flush()?;
    }
    if usable < 2 {
        return Err("Not enough eligible complete games".into());
    }
    let meta = |columns: usize, schema: &str| {
        json!({"quality_version":1,"sealed":true,
        "attempted":count,"completed":count-cuts,"games":usable,"discarded":count-cuts-usable,
        "cuts":cuts,"fallbacks":fallbacks,"rejected":rejected,"states":states,"examples":examples,
        "revision":REVISION,"format":format_id,"columns":columns,"seed":cfg.seed,
        "stride":cfg.stride,"nodes":cfg.options.nodes,"worlds":cfg.options.worlds,"dtype":"<f4",
        "value_guide":cfg.critic.is_some(),"schema":schema})
    };
    if let Some(log) = &mut demos {
        write_header(log, meta(WIDTH + 19, "demos-v1"))?;
    }
    write_header(&mut values, meta(2 * value::SIDE + 2, "matchups-v2"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_partial_examples() {
        let mut t = Trial {
            states: vec![[[0.; value::SIDE]; 2]],
            examples: vec![vec![0.]],
            score: 0.,
            turns: 1,
            cuts: 0,
            fallback: 0,
            rejected: 0,
        };
        assert!(t.usable(true));
        t.cuts = 1;
        assert!(!t.usable(false));
        t.cuts = 0;
        t.fallback = 1;
        assert!(!t.usable(false));
        t.fallback = 0;
        t.rejected = 1;
        assert!(!t.usable(false));
        t.rejected = 0;
        t.examples.clear();
        assert!(!t.usable(true));
        assert!(t.usable(false));
    }
    #[test]
    fn last_standing_revival_chooses_a_fainted_teammate() {
        let revival = 0b111111000000000;
        assert_eq!(protocol::playable(revival), 0b011111000000000);
        assert_eq!(protocol::playable(1 << 14), 1 << 14);
        assert_eq!(protocol::playable(8191), 8191);
    }
}
