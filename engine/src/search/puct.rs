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

// Retain the reference reply rule exactly. No reply observes our sampled
// order. One independent draw is sufficient for the player's choice.
pub(super) fn own_pair(
    node: &Node,
    exploration: f32,
    cover: bool,
    rng: &mut BattleRng,
) -> [usize; 2] {
    let opponent = node.select(1, exploration * ((node.visits + 1) as f32).sqrt(), false);
    [select(node, 0, exploration, cover, rng), opponent]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::Evaluation;
    use pikapro::Seed;

    #[test]
    fn own_puct_cannot_silently_override_another_experiment() {
        let args = ["--own-puct".to_string(), "--focus-replies".to_string()];
        assert!(crate::search::Options::parse(&args[..1]).is_err());
        assert!(crate::search::Options::parse(&args).unwrap().own_puct);
        for flag in ["--neural-puct", "--matrix"] {
            let mut conflict = args.to_vec();
            conflict.push(flag.to_owned());
            assert!(crate::search::Options::parse(&conflict).is_err());
        }
    }

    #[test]
    fn focused_reply_is_unchanged_as_our_root_draw_varies() {
        let mut node = test_root();
        for visit in 0..20 {
            let reply = node.select(1, 0.48 * ((node.visits + 1) as f32).sqrt(), false);
            let mut seen = 0;
            for seed in 1..80 {
                let pair = own_pair(&node, 0.48, true, &mut BattleRng::new(Seed::fast(seed)));
                assert_eq!(pair[1], reply);
                assert_ne!(node.mask[0] & (1 << pair[0]), 0);
                seen |= 1 << pair[0];
            }
            if visit == 0 {
                assert_eq!(seen, node.mask[0]);
            }
            node.record([0, reply], -0.3);
        }
    }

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
