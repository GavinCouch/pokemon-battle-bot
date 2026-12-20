//! Counterfactual regret minimization in a restricted root subgame. Nature
//! draws one set of hidden equipment. Our player acts at a single information
//! set, while the rival knows which set it has but cannot see our action.
use super::{BattleRng, N, Node, Seed, Summary, Value, indices, json, protocol};

#[derive(Default, Clone)]
pub(super) struct Returns {
    observations: [[(f32, u32); N]; N],
}

impl Returns {
    pub(super) fn record(&mut self, [a, b]: [usize; 2], value: f32) {
        let (sum, n) = &mut self.observations[a][b];
        *sum += value;
        *n += 1;
    }

    fn estimate(&self, root: &Node, a: usize, b: usize) -> f32 {
        let row = root.stats[0][a];
        let col = root.stats[1][b];
        let mean = root.mean();
        let baseline = ((row.total + 2. * mean) / (row.n as f32 + 2.)
            - (col.total - 2. * mean) / (col.n as f32 + 2.)
            - mean)
            .clamp(-1., 1.);
        let (sum, n) = self.observations[a][b];
        // Unobserved cells are backed off to their row and column effects.
        // Do not confuse a missing visit with a guaranteed loss or win.
        (sum + baseline * 1.5) / (n as f32 + 1.5)
    }
}

const K: usize = 3;
type Row = [f32; K];
type Payoff = [Row; K];

fn normalize(r: Row, n: usize) -> Row {
    let total = r[..n].iter().sum::<f32>();
    std::array::from_fn(|a| {
        if a >= n {
            0.
        } else if total > 0. {
            r[a] / total
        } else {
            1. / n as f32
        }
    })
}

// Perfect recall at this one decision. The opponent's counterfactual
// reach is chance times our strategy. Our reach excludes our own actions.
fn solve(games: &[(Payoff, usize)], choices: usize, steps: usize) -> Row {
    let mut us = [0.; K];
    let mut them = vec![[0.; K]; games.len()];
    let mut avg = [0.; K];
    let chance = 1. / games.len() as f32;
    for t in 1..=steps {
        let our_play = normalize(us, choices);
        let mut delta = [0.; K];
        for ((payoff, replies), r) in games.iter().zip(&mut them) {
            let their_play = normalize(*r, *replies);
            let mut rows = [0.; K];
            let mut columns = [0.; K];
            let mut mean = 0.;
            for i in 0..choices {
                for j in 0..*replies {
                    let v = payoff[i][j];
                    rows[i] += their_play[j] * v;
                    columns[j] += our_play[i] * v;
                }
                mean += rows[i] * our_play[i];
            }
            for i in 0..choices {
                delta[i] += chance * (rows[i] - mean);
            }
            for j in 0..*replies {
                r[j] = (r[j] + chance * (mean - columns[j])).max(0.);
            }
        }
        for i in 0..choices {
            us[i] = (us[i] + delta[i]).max(0.);
            avg[i] += t as f32 * our_play[i];
        }
    }
    normalize(avg, choices)
}

pub(super) fn refine(out: &mut Value, samples: &[Summary], seed: u64) -> Option<()> {
    let options = out["alternatives"].as_array()?;
    let leader = options.first()?["mean"].as_f64()?;
    // Focus extra work on meaningful, uncertain choices. A score is an
    // approximate rollout mean, not a calibrated probability.
    if !(0.09..=0.91).contains(&leader) {
        return None;
    }
    let candidates: Vec<_> = options
        .iter()
        .take(K)
        .enumerate()
        .filter_map(|(idx, option)| {
            let a = (0..N - 1).find(|&k| protocol::command(k) == option["action"])?;
            let gap = (option["mean"].as_f64()? - leader).abs();
            (gap <= 0.085 && option["visits"].as_u64()? >= 4).then_some((idx, a))
        })
        .collect();
    if candidates.len() < 2 || candidates[0].0 != 0 {
        return None;
    }
    let mut games = vec![];
    let mut crossing = false;
    let mut observed = 0;
    for s in samples {
        let root = &s.root;
        let table = s.payoffs.as_ref()?;
        if root.mask[1].is_power_of_two()
            || candidates.iter().any(|&(_, a)| root.stats[0][a].n == 0)
        {
            continue;
        }
        let mut replies: Vec<_> = indices(root.mask[1])
            .filter(|&j| root.stats[1][j].n >= 2)
            .collect();
        replies.sort_by_key(|&j| std::cmp::Reverse(root.stats[1][j].n));
        replies.truncate(K);
        if replies.len() < 2 {
            continue;
        }
        let mut game = [[0.; K]; K];
        for (i, &(_, a)) in candidates.iter().enumerate() {
            for (j, &b) in replies.iter().enumerate() {
                game[i][j] = table.estimate(root, a, b);
                observed += usize::from(table.observations[a][b].1 > 0);
            }
        }
        // At least two plausible replies prefer different moves on our
        // side. Dominance alone does not call for a mixed strategy.
        for i in 1..candidates.len() {
            crossing |= (0..replies.len()).any(|j| game[i][j] > game[0][j] + 0.02)
                && (0..replies.len()).any(|j| game[i][j] < game[0][j] - 0.02);
        }
        games.push((game, replies.len()));
    }
    let cells: usize = games.iter().map(|(_, n)| n * candidates.len()).sum();
    if !crossing || games.len() * 2 < samples.len() || observed * 2 < cells {
        return None;
    }
    let policy = solve(&games, candidates.len(), 96);
    let mut rng = BattleRng::new(Seed::fast(seed ^ 0x66f07e16d3857005));
    let mut draw = (rng.next_u32() >> 8) as f32 / 16777216.;
    let mut chosen = 0;
    let mut mix = Vec::new();
    for (i, &(idx, _)) in candidates.iter().enumerate() {
        mix.push(json!({"action":options[idx]["action"], "weight":policy[i]}));
        if draw >= 0. {
            chosen = idx;
            draw -= policy[i];
        }
    }
    let action = options[chosen]["action"].clone();
    let probability = options[chosen]["mean"].clone();
    out["action"] = action;
    out["probability"] = probability;
    out["alternatives"].as_array_mut()?.swap(0, chosen);
    out["cfr"] = json!({"mixture":mix,"worlds":games.len(),"observed":observed,"cells":cells});
    out["reason"] =
        json!("Compared mixed strategies because different replies favor different choices");
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_strategy_fusion_when_the_secret_world_changes_the_best_move() {
        let a = [[1.; K], [-1.; K], [0.3; K]];
        let b = [[-1.; K], [1.; K], [0.3; K]];
        assert!(solve(&[(a, 2)], 3, 96)[0] > 0.98);
        assert!(solve(&[(b, 2)], 3, 96)[1] > 0.98);
        assert!(solve(&[(a, 2), (b, 2)], 3, 96)[2] > 0.98);
    }

    #[test]
    fn unequal_guessing_game_uses_the_equilibrium_mix_and_masks_unused_actions() {
        let a = [[1., -1., 0.], [-0.5, 0.5, 0.], [1.; K]];
        let p = solve(&[(a, 2)], 2, 4096);
        assert!((p[0] - 1. / 3.).abs() < 0.02, "{p:?}");
        assert!((p[1] - 2. / 3.).abs() < 0.02);
        assert_eq!(p[2], 0.);
    }
}
