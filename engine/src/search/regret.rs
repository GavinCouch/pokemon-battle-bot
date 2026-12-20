//! Regret matching on the sampled marginal returns at each simultaneous
//! node. Only the two actors' own histories of choices and rewards enter
//! their updates. There is no joint-action payoff table.
use super::{BattleRng, N, Node, indices};

#[derive(Clone, Default)]
pub(super) struct Regrets {
    cumulative: [[f32; N]; 2],
    average: [f32; N],
}

impl Regrets {
    fn strategy(&self, node: &Node, side: usize) -> [f32; N] {
        let mut p = [0.; N];
        let mut total = 0.;
        // A small prior gives legal unexplored alternatives a way back
        // into the distribution after a run of bad luck.
        for i in indices(node.mask[side]) {
            let weight = self.cumulative[side][i] + 0.32 * node.stats[side][i].prior;
            total += weight;
            p[i] = weight;
        }
        for i in indices(node.mask[side]) {
            p[i] /= total;
        }
        p
    }

    pub(super) fn select(
        &self,
        node: &Node,
        side: usize,
        root: bool,
        rng: &mut BattleRng,
    ) -> usize {
        let legal = node.mask[side];
        if legal.is_power_of_two() {
            return legal.trailing_zeros() as usize;
        }
        if root
            && side == 0
            && let Some(i) = indices(legal)
                .filter(|&a| node.stats[side][a].n == 0)
                .max_by(|&i, &j| {
                    node.stats[side][i]
                        .prior
                        .total_cmp(&node.stats[side][j].prior)
                })
        {
            return i;
        }
        let p = self.strategy(node, side);
        let epsilon = (1.8 / (6. + node.visits as f32).sqrt()).min(0.46);
        let mut draw = (rng.next_u32() >> 8) as f32 / 16777216.;
        let mut result = 0;
        for i in indices(legal) {
            result = i;
            draw -= (1. - epsilon) * p[i] + epsilon * node.stats[side][i].prior;
            if draw < 0. {
                break;
            }
        }
        result
    }

    pub(super) fn update(&mut self, node: &Node) {
        let n = node.visits as f32;
        for side in 0..2 {
            let p = self.strategy(node, side);
            let base = if side == 0 { node.mean() } else { -node.mean() };
            let q = node.stats[side].map(|s| (s.total + 2. * base) / (s.n as f32 + 2.));
            let value = indices(node.mask[side]).map(|i| p[i] * q[i]).sum::<f32>();
            for i in indices(node.mask[side]) {
                let r = &mut self.cumulative[side][i];
                *r = (*r + q[i] - value).max(0.);
                if side == 0 {
                    self.average[i] += 2. * (p[i] - self.average[i]) / (n + 1.);
                }
            }
        }
    }

    pub(super) fn mean(&self) -> [f32; N] {
        self.average
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::Evaluation;
    use pikapro::Seed;

    fn play(game: [[f32; 2]; 2]) -> [f32; N] {
        let mut node = Node::new(
            [3, 3],
            Evaluation {
                value: 0.,
                logits: [[0.; N]; 2],
            },
        );
        let mut regret = Regrets::default();
        let mut rng = BattleRng::new(Seed::fast(93751));
        for _ in 0..4096 {
            let pair = [0, 1].map(|k| regret.select(&node, k, true, &mut rng));
            node.record(pair, game[pair[0]][pair[1]]);
            regret.update(&node);
        }
        regret.mean()
    }

    #[test]
    fn dominated_actions_lose_mass_without_putting_any_on_illegal_slots() {
        let mean = play([[1., 0.9], [-0.6, -0.8]]);
        assert!(mean[0] > 0.98);
        assert!(mean[2..].iter().all(|&p| p == 0.));
        assert!((mean.iter().sum::<f32>() - 1.).abs() < 0.0001);
    }

    #[test]
    fn matching_pennies_is_reproducible_and_has_no_dominant_pure_choice() {
        let matrix = [[1., -1.], [-1., 1.]];
        let mean = play(matrix);
        assert_eq!(mean, play(matrix));
        assert!(mean[0] > 0.1 && mean[0] < 0.9, "{mean:?}");
    }
}
