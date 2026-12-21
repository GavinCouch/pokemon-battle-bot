//! When both UCB selectors explore at once, a move can be evaluated
//! disproportionately against unusually strong or weak replies. Estimate
//! the reply effect on completed simulations, separately per hidden team.
//! No extra simulations, RNG draws or actions from the live opponent.

use super::{N, Node, indices};

#[derive(Default)]
pub(super) struct Counts([[u32; N]; N]);

impl Counts {
    pub(super) fn push(&mut self, [i, j]: [usize; 2]) {
        self.0[i][j] += 1;
    }

    pub(super) fn shift(self, root: &Node) -> [f32; N] {
        let mut out = [0.; N];
        let [own, foe] = root.mask;
        let [ours, theirs] = &root.stats;
        if root.visits < 8
            || indices(own).filter(|&i| ours[i].n > 0).count() < 2
            || indices(foe).filter(|&j| theirs[j].n > 0).count() < 2
        {
            return out;
        }
        // If there is no common response, observed differences cannot
        // distinguish an action effect from a response effect.
        if !indices(foe).any(|j| indices(own).filter(|&i| self.0[i][j] > 0).count() > 1) {
            return out;
        }
        let mean = root.mean();
        let mut rows = [0.; N];
        let mut cols = [0.; N];
        // Coordinate descent on sum((return - mean - row - column)^2)
        // with ridge penalties 2*||row||^2 and 4*||column||^2. The node
        // already stores the two marginal sums with opposite signs.
        for _ in 0..6 {
            for i in indices(own) {
                let n = ours[i].n as f32;
                let across: f32 = indices(foe).map(|j| self.0[i][j] as f32 * cols[j]).sum();
                rows[i] = (ours[i].total - n * mean - across) / (n + 2.);
            }
            for j in indices(foe) {
                let n = theirs[j].n as f32;
                let across: f32 = indices(own).map(|i| self.0[i][j] as f32 * rows[i]).sum();
                cols[j] = (-theirs[j].total - n * mean - across) / (n + 4.);
            }
        }
        let shared = indices(foe)
            .map(|j| theirs[j].n as f32 * cols[j])
            .sum::<f32>()
            / root.visits as f32;
        for i in indices(own) {
            if ours[i].n == 0 {
                continue;
            }
            let observed = indices(foe)
                .map(|j| self.0[i][j] as f32 * cols[j])
                .sum::<f32>()
                / ours[i].n as f32;
            // Preserve row-specific interactions in the original scores.
            // Clip on the [-1,1] utility scale, not probability units.
            out[i] = (0.85 * (shared - observed)).clamp(-0.32, 0.32);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{evaluate::Evaluation, search::Options};

    fn sample(cells: &[(usize, usize, usize, f32)]) -> (Node, [f32; N]) {
        let mut n = Node::new(
            [7, 7],
            Evaluation {
                value: 0.,
                logits: [[0.; N]; 2],
            },
        );
        let mut counts = Counts::default();
        for &(i, j, count, v) in cells {
            for _ in 0..count {
                counts.push([i, j]);
                n.record([i, j], v);
            }
        }
        let shift = counts.shift(&n);
        (n, shift)
    }

    #[test]
    fn balanced_replies_retain_even_strong_move_interactions() {
        let (_, shift) = sample(&[
            (0, 0, 15, 1.),
            (0, 1, 15, -0.3),
            (1, 0, 6, -1.),
            (1, 1, 6, 0.4),
        ]);
        assert!(shift.iter().all(|x| x.abs() < 1e-6));
    }

    #[test]
    fn uneven_response_rates_can_reverse_a_conditional_advantage() {
        // Order zero is 0.2 better against either reply. The bad response
        // was explored nine times as often against order zero as order one.
        let (node, shift) = sample(&[
            (0, 0, 90, -0.15),
            (0, 1, 10, 0.65),
            (1, 0, 10, -0.35),
            (1, 1, 90, 0.45),
        ]);
        let score = |i: usize| node.stats[0][i].total / node.stats[0][i].n as f32;
        assert!(score(0) < score(1));
        assert!(score(0) + shift[0] > score(1) + shift[1]);
        assert!(shift[0] > 0. && shift[1] < 0. && shift[2] == 0.);
    }

    #[test]
    fn no_adjustment_for_sparse_unidentifiable_or_one_sided_tables() {
        for cells in [
            [(0, 0, 2, -1.), (0, 1, 1, 1.), (1, 0, 1, 1.)],
            [(0, 0, 10, -1.), (0, 0, 12, -1.), (1, 1, 21, 1.)],
            [(0, 0, 8, -1.), (0, 1, 8, 1.), (0, 2, 8, 0.)],
            [(0, 0, 8, -1.), (1, 0, 8, 1.), (2, 0, 8, 0.)],
        ] {
            assert_eq!(sample(&cells).1, [0.; N]);
        }
    }

    #[test]
    fn empirical_returns_remain_separate_from_the_matrix_solver() {
        assert!(!Options::default().adjust_replies);
        assert!(
            Options::parse(&["--adjust-replies".into()])
                .unwrap()
                .adjust_replies
        );
        assert!(Options::parse(&["--adjust-replies".into(), "--matrix".into()]).is_err());
    }
}
