//! Positive-advantage PUCT for simultaneous decisions. Each player draws
//! independently from its own marginal statistics. The network gets most
//! of the mass at a new node. Later visits can favor several good replies.
use super::{BattleRng, N, Node, indices};

pub(super) fn select(
    node: &Node,
    side: usize,
    exploration: f32,
    cover: bool,
    rng: &mut BattleRng,
) -> usize {
    let mask = node.mask[side];
    if mask.is_power_of_two() {
        return mask.trailing_zeros() as usize;
    }
    let mut weights = [0.; N];
    let mut sum = 0.;
    let mut fallback = mask.trailing_zeros() as usize;
    let mean = if side == 0 { node.mean() } else { -node.mean() };
    let scale = exploration / ((node.visits + 1) as f32).sqrt();
    let untried = cover && indices(mask).any(|a| node.stats[side][a].n == 0);
    for a in indices(mask) {
        let x = node.stats[side][a];
        if untried && x.n != 0 {
            continue;
        }
        // A lucky critical hit on the first rollout is weak evidence.
        // Shrink towards the parent without changing the sign of advantage.
        let advantage = (x.total - mean * x.n as f32) / (x.n as f32 + 2.);
        let weight = advantage.max(0.) + scale * x.prior;
        weights[a] = weight;
        sum += weight;
        fallback = a;
    }
    let mut draw = (rng.next_u32() >> 8) as f32 * (sum / 16777216.);
    for a in indices(mask) {
        draw -= weights[a];
        if draw < 0. {
            return a;
        }
    }
    fallback
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::Evaluation;
    use pikapro::Seed;

    fn test_root() -> Node {
        Node::new(
            [0b1011, 0b1010],
            Evaluation {
                logits: [[0.; N]; 2],
                value: 0.,
            },
        )
    }

    #[test]
    fn explore_every_legal_own_option_but_do_not_condition_on_the_other_policy() {
        let mut rng = BattleRng::new(Seed::fast(43));
        let mut root = test_root();
        let mut used = 0;
        for _ in 0..3 {
            let a = select(&root, 0, 0.48, true, &mut rng);
            used |= 1 << a;
            root.record([a, 1], 1.);
        }
        assert_eq!(used, root.mask[0]);
        for seed in 1..100 {
            let decide =
                |n: &Node| select(n, 0, 0.48, false, &mut BattleRng::new(Seed::fast(seed)));
            let mut changed = root.clone();
            changed.stats[1][1].total = 8000.;
            assert_eq!(decide(&root), decide(&changed));
        }
    }

    #[test]
    fn repeated_evidence_can_outweigh_a_bad_prior_for_either_seat() {
        let mut rng = BattleRng::new(Seed::fast(71));
        let mut root = test_root();
        for _ in 0..50 {
            root.record([0, 1], -1.);
            root.record([1, 3], 1.);
        }
        for side in 0..2 {
            let wins = (0..1024)
                .filter(|_| select(&root, side, 0.48, false, &mut rng) == 1)
                .count();
            assert!(wins > 900);
        }
    }
}
