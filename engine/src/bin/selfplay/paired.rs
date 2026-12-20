use super::*;
use battle_engine::tera_value::{self, DIM};

#[derive(PartialEq, Debug)]
pub(super) struct Position {
    pub turn: usize,
    pub owner: usize,
    pub ordinary: usize,
    pub action: usize,
    pub opposing: usize,
    pub input: [f32; DIM],
}

pub(super) fn target(seed: u64, index: usize) -> (usize, usize) {
    // Independent of the battle RNG, sampled lineups and result.
    let mut r = BattleRng::new(Seed::fast(
        seed ^ (index as u64).wrapping_mul(0xa24baed4963ee407),
    ));
    let side = r.random(2) as usize;
    let limit = [5, 12, 20, 34][r.random(4) as usize];
    (side, r.random(limit) as usize + 1)
}

pub(super) fn position(
    view: PlayerView<'_>,
    cfg: &Config,
    owner: usize,
    turn: usize,
    action: usize,
) -> Position {
    let mut board = [0.; WIDTH];
    Features.encode(&view, &cfg.tables, &mut board);
    let ordinary = action & !1;
    Position {
        turn,
        owner,
        ordinary,
        action,
        opposing: 14,
        input: tera_value::encode(&board, ordinary),
    }
}

struct Row {
    position: Option<Position>,
    outcomes: [f32; 2],
    games: usize,
    cuts: usize,
    rejected: usize,
    turns: usize,
}

fn run_pair(cfg: &Config, index: usize) -> Row {
    let first = play(cfg, index, Some(false));
    assert_eq!(first.fallback, 0);
    let mut row = Row {
        position: None,
        outcomes: [0.; 2],
        games: 1,
        cuts: first.cuts,
        rejected: first.rejected,
        turns: first.turns,
    };
    let Some(position) = first.paired else {
        return row;
    };
    let second = play(cfg, index, Some(true));
    // Each game was replayed from the initial RNG streams, up to the same
    // observation, planned move and simultaneous opposing action.
    assert_eq!(Some(&position), second.paired.as_ref());
    assert_eq!(second.fallback, 0);
    row.games += 1;
    row.turns += second.turns;
    row.cuts += second.cuts;
    row.rejected += second.rejected;
    if row.cuts == 0 {
        let sign = if position.owner == 0 { 1. } else { -1. };
        row.outcomes = [first.score, second.score].map(|v| (1. + v * sign) * 0.5);
        row.position = Some(position);
    }
    row
}

pub(super) fn collect(cfg: &Config, count: usize, path: &str) -> Result<(), Box<dyn Error>> {
    let mut output = BufWriter::with_capacity(1 << 20, File::create_new(path)?);
    writeln!(
        output,
        "{}",
        json!({"revision":REVISION,"format":"gen9ou","columns":DIM+6,
        "positions":count,"seed":cfg.seed,"dtype":"<f4","schema":"paired-tera-v1"})
    )?;
    let mut games = 0;
    let mut cuts = 0;
    let mut turns = 0;
    let mut saved = 0;
    let mut rejected = 0;
    let mut changed = 0;
    let mut better = 0;
    let start = Instant::now();
    for begin in (0..count).step_by(256) {
        let end = count.min(begin + 256);
        let rows: Vec<_> = (begin..end)
            .into_par_iter()
            .map(|i| run_pair(cfg, i))
            .collect();
        for (i, row) in rows.into_iter().enumerate() {
            games += row.games;
            cuts += row.cuts;
            turns += row.turns;
            rejected += row.rejected;
            if let Some(p) = row.position {
                let [normal, tera] = row.outcomes;
                floats(
                    &mut output,
                    &[
                        (begin + i) as f32,
                        p.turn as f32,
                        p.owner as f32,
                        p.ordinary as f32,
                        normal,
                        tera,
                    ],
                )?;
                floats(&mut output, &p.input)?;
                saved += 1;
                changed += usize::from(normal != tera);
                better += usize::from(tera > normal);
            }
        }
        if begin == 0 || end == count || end.is_multiple_of(4096) {
            output.flush()?;
            println!(
                "{}",
                json!({"attempts":end,"games":games,"turns":turns,"cuts":cuts,
                "rejected":rejected,"paired":saved,"outcomesChanged":changed,"teraBetter":better,
                "seconds":start.elapsed().as_secs_f32()})
            );
        }
    }
    Ok(())
}
