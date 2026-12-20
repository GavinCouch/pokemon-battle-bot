//! Summarize a sampled team's answers to every member of the opposite
//! team. Inputs depend on matchups, not the order of the bench.
use crate::{
    damage::{Field, Hit, Unit, flag},
    evaluate::{Analysis, best, threat},
};
use pikapro_view::StatusKind;

const METRICS: usize = 8;
type Metrics = [f32; METRICS];

fn playable(u: &Unit) -> f32 {
    match u.status {
        StatusKind::Sleep | StatusKind::Freeze => 0.3,
        StatusKind::Paralysis => 0.75,
        _ => 1.,
    }
}

fn duel(f: &Field, a: &Unit, b: &Unit, h: Hit, r: Hit) -> Metrics {
    let before = if h.priority == r.priority {
        a.before(b, f)
    } else {
        flag(h.priority > r.priority)
    };
    let ready = playable(a);
    let risk = playable(b);
    let momentum = threat(f, a, b, h, r) - threat(f, b, a, r, h);
    let damage = h.expected(b.hp) * ready / b.hp;
    let reply = r.expected(a.hp) * risk / a.hp;
    // A faster knockout avoids retaliation. A slower attacker can
    // still win if it endures the first hit or the foe misses.
    let first_ko = h.ko * ready * before;
    let survives = 1. - r.ko * risk * (1. - first_ko);
    let two = flag(2. * h.damage >= b.hp) * ready * ready * h.hit * h.hit;
    let trade = (1. - reply) * damage;
    [
        damage,
        first_ko,
        h.ko * ready * (1. - (1. - before) * r.ko * risk),
        two * survives * (before + (1. - before) * (1. - reply)),
        survives,
        trade,
        (momentum + 1.) * 0.5,
        flag(damage > reply || (damage == reply && before > 0.5)),
    ]
}

#[derive(Clone, Copy)]
struct Opponents {
    min: Metrics,
    sum: Metrics,
    max: Metrics,
    count: usize,
}

impl Default for Opponents {
    fn default() -> Self {
        Self {
            min: [1.; METRICS],
            sum: [0.; METRICS],
            max: [0.; METRICS],
            count: 0,
        }
    }
}

impl Opponents {
    fn see(&mut self, row: Metrics) {
        self.count += 1;
        for (j, v) in row.into_iter().enumerate() {
            self.min[j] = self.min[j].min(v);
            self.sum[j] += v;
            self.max[j] = self.max[j].max(v);
        }
    }
}

fn aggregate(rows: &[Opponents], dst: &mut [f32]) {
    let n = rows.iter().filter(|r| r.count > 0).count();
    if n == 0 {
        return;
    }
    let out = dst.as_chunks_mut::<METRICS>().0;
    out[5].fill(1.);
    for (i, row) in rows.iter().enumerate().filter(|(_, r)| r.count > 0) {
        for (j, sum) in row.sum.iter().enumerate() {
            let mean = sum / row.count as f32;
            // Best sweeper by worst matchup and by average matchup.
            out[0][j] = out[0][j].max(row.min[j]);
            out[1][j] = out[1][j].max(mean);
            // Team-wide distribution. A reserve with a single favorable
            // matchup may be essential even if its average is poor.
            out[2][j] += mean / n as f32;
            out[3][j] += row.max[j] / n as f32;
            out[4][j] += row.min[j] / n as f32;
            out[5][j] = out[5][j].min(row.max[j]);
            if i == 0 {
                out[6][j] = row.min[j];
                out[7][j] = mean;
            }
        }
    }
}

pub(super) fn encode(board: &mut Analysis<'_>, dst: &mut super::Input) {
    let b = board.battle;
    let field = board.field;
    let f = &field;
    let teams = std::array::from_fn::<_, 2, _>(|side| {
        let mut party = [None; 6];
        for (i, mon) in b.state().sides[side].team.iter().enumerate() {
            if mon.hp == 0 {
                continue;
            }
            let u = if i == 0 {
                board.current[side]
            } else {
                board.reserve(side, i).unit
            };
            if u.hp > 0. {
                party[i] = Some(u);
            }
        }
        party
    });
    let mut rows = [[Opponents::default(); 6]; 2];
    for (i, a) in teams[0].iter().enumerate() {
        let Some(a) = a else { continue };
        for (j, b) in teams[1].iter().enumerate() {
            let Some(b) = b else { continue };
            let (h, r) = match (i, j) {
                (0, 0) => (board.hits[0].0, board.hits[1].0),
                (0, _) => {
                    let v = board.reserve(1, j);
                    (v.incoming, v.attack)
                }
                (_, 0) => {
                    let v = board.reserve(0, i);
                    (v.attack, v.incoming)
                }
                _ => (best(f, a, b).0, best(f, b, a).0),
            };
            rows[0][i].see(duel(f, a, b, h, r));
            rows[1][j].see(duel(f, b, a, r, h));
        }
    }
    for k in 0..2 {
        aggregate(&rows[k], &mut dst[k][128..]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewards_checks_and_sweepers_and_skips_fainted_reserves() {
        let mut lineup = [Opponents::default(); 4];
        for (i, scores) in [[0.8, 1.], [1., 0.1], [0.2, 0.]].into_iter().enumerate() {
            for score in scores {
                lineup[i].see([score; METRICS]);
            }
        }
        let mut x = [0.; 64];
        aggregate(&lineup, &mut x);
        assert_eq!(x[0], 0.8);
        assert_eq!(x[8], 0.9);
        assert_eq!(x[40], 0.2);
        assert_eq!(x[48], 0.8);
        lineup.swap(1, 3);
        let mut y = [0.; 64];
        aggregate(&lineup, &mut y);
        assert!(x.iter().zip(y).all(|(a, b)| (a - b).abs() < 1e-6));
    }
}
