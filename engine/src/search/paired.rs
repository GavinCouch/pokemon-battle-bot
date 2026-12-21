//! A common response and random stream for the first sweep of the root.
//! Only use these draws while the player's orders are unvisited. Never share
//! the reply across hidden teams or condition it on the player's actual order.
use super::{Node, indices};

pub(super) struct Sweep {
    reply: usize,
    first_seed: u64,
    count: usize,
}

impl Sweep {
    pub(super) fn new(root: &Node, variate: u32, seed: u32) -> Self {
        let mut draw = (f64::from(variate) + 0.5) / 4294967296.;
        let mut last = None;
        for a in indices(root.mask[1]) {
            last = Some(a);
            draw -= f64::from(root.stats[1][a].prior);
            if draw <= 0. {
                break;
            }
        }
        Self {
            reply: last.expect("a root must have a legal response"),
            first_seed: u64::from(seed),
            count: root.mask[0].count_ones() as usize,
        }
    }

    pub(super) fn trial(&self, visit: usize) -> Option<(usize, u64)> {
        (visit < self.count).then_some((self.reply, self.first_seed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::{Evaluation, Options, PASS};

    fn root(ours: u16, theirs: u16) -> Node {
        Node::new(
            [ours, theirs],
            Evaluation {
                logits: [[0.; 15]; 2],
                value: 0.,
            },
        )
    }

    #[test]
    fn full_sweep_shares_a_reply_without_repetition_of_our_action() {
        let mask = 0b11010101;
        let mut r = root(mask, 1 << 6 | 1 << 12);
        let sweep = Sweep::new(&r, u32::MAX, 443);
        let mut seen = 0;
        for i in 0..mask.count_ones() {
            let (their, seed) = sweep.trial(i as usize).unwrap();
            assert_eq!((their, seed), (12, 443));
            let our = r.select(0, 0.48 * ((i + 1) as f32).sqrt(), true);
            assert_eq!(seen & (1 << our), 0);
            r.record([our, their], if i % 2 == 0 { 1. } else { -1. });
            seen |= 1 << our;
        }
        assert_eq!(mask, seen);
        assert!(sweep.trial(mask.count_ones() as usize).is_none());
    }

    #[test]
    fn draws_follow_the_legal_response_prior_with_holes() {
        let mut r = root(5, (1 << 1) | (1 << 8) | (1 << 12));
        for (a, p) in [(1, 0.1), (8, 0.3), (12, 0.6)] {
            r.stats[1][a].prior = p;
        }
        let mut counts = [0; 15];
        for i in 0..1000u64 {
            let value = ((i * 2 + 1) * (1u64 << 32) / 2000) as u32;
            counts[Sweep::new(&r, value, 0).reply] += 1;
        }
        assert_eq!((counts[1], counts[8], counts[12]), (100, 300, 600));
        assert_eq!(Sweep::new(&r, 0, 0).reply, 1);
        r.stats[1][12].prior = 0.5999999;
        assert_eq!(Sweep::new(&r, u32::MAX, 0).reply, 12);
        assert_eq!(Sweep::new(&root(5, 1 << PASS), u32::MAX, 0).reply, PASS);
    }

    #[test]
    fn sweep_is_opt_in_and_separate_from_the_root_matrix_solver() {
        assert!(!Options::default().paired_root);
        assert!(
            Options::parse(&["--paired-root".into()])
                .unwrap()
                .paired_root
        );
        assert!(Options::parse(&["--matrix".into(), "--paired-root".into()]).is_err());
    }
}
