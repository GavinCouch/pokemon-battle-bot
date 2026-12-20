//! Optional root solver for simultaneous moves. Two independent draws
//! explore a joint payoff table. Cumulative positive regrets are updated
//! against the *previous* mixed strategies on that table, never against a
//! peek at the action just drawn. Returns are always from seat one's view.
use super::{BattleRng, N, Node, indices};

#[derive(Default, Copy, Clone)]
struct Cell {
    total: f32,
    count: u32,
}

type Policy = [[f32; N]; 2];

pub(super) struct Matrix {
    table: [[Cell; N]; N],
    regret: Policy,
    policy: Policy,
    mean: Policy,
}

impl Matrix {
    pub(super) fn new(root: &Node) -> Self {
        Self {
            table: [[Cell::default(); N]; N],
            policy: root.stats.map(|row| row.map(|s| s.prior)),
            regret: [[0.; N]; 2],
            mean: [[0.; N]; 2],
        }
    }

    // Mix the policy with the tactical prior for exploration, and visit
    // each legal choice at least once. The independent random draws avoid
    // the synchronized ties of two deterministic exploration schedules.
    pub(super) fn select(&self, root: &Node, rng: &mut BattleRng) -> [usize; 2] {
        [0, 1].map(|k| {
            let count = root.mask[k].count_ones() as f32;
            let explore = (count / (count + root.visits as f32 * 0.38))
                .sqrt()
                .min(0.65);
            let mut draw = (rng.next_u32() >> 8) as f32 / 16777216.;
            let mut choice = None;
            let mut new = None;
            let mut high = -1.;
            for a in indices(root.mask[k]) {
                let x = root.stats[k][a];
                if x.n == 0 && x.prior > high {
                    high = x.prior;
                    new = Some(a);
                }
                if draw >= 0. {
                    choice = Some(a);
                    draw -= (1. - explore) * self.policy[k][a] + explore * x.prior;
                }
            }
            new.or(choice).expect("Empty action set")
        })
    }

    fn returns(&self, root: &Node, policy: &Policy) -> Policy {
        let mut q = [[0.; N]; 2];
        let mean = root.mean();
        let prior: Policy = std::array::from_fn(|k| {
            let base = if k == 0 { mean } else { -mean };
            root.stats[k].map(|x| (x.total + 2. * base) / (x.n as f32 + 2.))
        });
        for i in indices(root.mask[0]) {
            for j in indices(root.mask[1]) {
                let x = self.table[i][j];
                // When data are sparse, infer a missing cell from row and
                // column effects, then defer to direct rollouts as they arrive.
                let base = (prior[0][i] - prior[1][j] - mean).clamp(-1., 1.);
                let v = (x.total + 0.45 * base) / (x.count as f32 + 0.45);
                q[0][i] += policy[1][j] * v;
                q[1][j] -= policy[0][i] * v;
            }
        }
        q
    }

    pub(super) fn update(&mut self, root: &Node, [i, j]: [usize; 2], result: f32) {
        let cell = &mut self.table[i][j];
        cell.count += 1;
        cell.total += result;
        let q = self.returns(root, &self.policy);
        let n = root.visits as f32;
        for (k, values) in q.iter().enumerate() {
            let expected = indices(root.mask[k])
                .map(|a| values[a] * self.policy[k][a])
                .sum::<f32>();
            let mut mass = 0.;
            for a in indices(root.mask[k]) {
                self.mean[k][a] += (self.policy[k][a] - self.mean[k][a]) * (2. / (n + 1.));
                let r = (self.regret[k][a] + values[a] - expected).max(0.);
                self.regret[k][a] = r;
                let w = r + 0.14 * root.stats[k][a].prior;
                self.policy[k][a] = w;
                mass += w;
            }
            for a in indices(root.mask[k]) {
                self.policy[k][a] /= mass;
            }
        }
    }

    // Preserve actual allocation counts. Every action is now evaluated
    // against the same distribution over the opposing player's replies.
    pub(super) fn finish(self, root: &mut Node) {
        let q = self.returns(root, &self.mean);
        let value = indices(root.mask[0])
            .map(|i| q[0][i] * self.mean[0][i])
            .sum::<f32>();
        root.sum = value * root.visits as f32;
        for (k, values) in q.iter().enumerate() {
            for a in indices(root.mask[k]) {
                let x = &mut root.stats[k][a];
                x.total = values[a] * x.n as f32;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::Evaluation;
    use pikapro::Seed;

    fn play(payoffs: [[f32; 2]; 2]) -> Node {
        let mut node = Node::new(
            [3, 3],
            Evaluation {
                value: 0.,
                logits: [[0.; N]; 2],
            },
        );
        let mut game = Matrix::new(&node);
        let mut rng = BattleRng::new(Seed::fast(49598));
        for _ in 0..2048 {
            let pair = game.select(&node, &mut rng);
            let result = payoffs[pair[0]][pair[1]];
            node.record(pair, result);
            game.update(&node, pair, result);
        }
        game.finish(&mut node);
        node
    }

    #[test]
    fn matching_pennies_has_no_deterministic_winner() {
        let game = play([[1., -1.], [-1., 1.]]);
        assert!(game.mean().abs() < 0.03);
        for side in game.stats {
            for action in &side[..2] {
                assert!(action.n > 800 && action.n < 1250);
                assert!((action.total / action.n as f32).abs() < 0.08);
            }
        }
    }

    #[test]
    fn a_safe_line_beats_a_read_against_a_strong_reply() {
        let game = play([[0.25, 0.25], [1., -1.]]);
        assert!((game.mean() - 0.25).abs() < 0.03);
        assert!(game.stats[0][0].n > 1700);
    }
}
