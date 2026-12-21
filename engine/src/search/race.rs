//! Spend two matched passes on all choices, then two more on the leading
//! half, down to two finalists. Ordinary search can revisit every action
//! afterwards. This is a short allocation rule, never a legality filter.
use super::{BattleRng, Legal, Node, indices};

pub(super) struct Schedule {
    survivors: Legal,
    unused: Legal,
    passes: u8,
    reply: usize,
    seed: u32,
}

fn sample(root: &Node, bits: u32) -> usize {
    let mut q = (f64::from(bits) + 0.5) / 4294967296.;
    let mut last = 0;
    for k in indices(root.mask[1]) {
        last = k;
        q -= f64::from(root.stats[1][k].prior);
        if q <= 0. {
            break;
        }
    }
    last
}

fn leader(root: &Node, mask: Legal) -> usize {
    let score = |i: usize| {
        let x = root.stats[0][i];
        // All survivors have precisely the same visit count. Use only
        // their earlier passes and a small prior tie-break.
        x.total / x.n.max(1) as f32 + 0.03 * x.prior
    };
    indices(mask)
        .max_by(|&i, &j| score(i).total_cmp(&score(j)).then_with(|| j.cmp(&i)))
        .unwrap()
}

impl Schedule {
    pub(super) fn new(legal: [Legal; 2]) -> Option<Self> {
        if legal.iter().any(|m| m.count_ones() < 2) {
            return None;
        }
        Some(Self {
            survivors: legal[0],
            unused: 0,
            passes: 0,
            reply: 0,
            seed: 0,
        })
    }

    fn advance(&mut self, root: &Node) {
        if self.passes != 2 {
            return;
        }
        let n = self.survivors.count_ones();
        if n <= 2 {
            self.survivors = 0;
            return;
        }
        let mut saved = 0;
        for _ in 0..n.div_ceil(2) {
            saved |= 1 << leader(root, self.survivors & !saved);
        }
        self.survivors = saved;
        self.passes = 0;
    }

    pub(super) fn next(
        &mut self,
        root: &Node,
        rng: &mut BattleRng,
        c: f32,
    ) -> Option<([usize; 2], u32)> {
        if self.unused == 0 {
            if self.survivors == 0 {
                return None;
            }
            self.advance(root);
            if self.survivors == 0 {
                return None;
            }
            self.unused = self.survivors;
            // Select against the opponent's marginal statistics on one
            // pass and a fresh draw from its policy on the next. Neither
            // decision observes our next order or the real opponent.
            self.reply = if self.passes == 0 {
                root.select(1, c * ((root.visits + 1) as f32).sqrt(), false)
            } else {
                sample(root, rng.next_u32())
            };
            self.seed = rng.next_u32();
            self.passes += 1;
        }
        let action = leader(root, self.unused);
        self.unused &= !(1 << action);
        Some(([action, self.reply], self.seed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::{Evaluation, Options};
    use pikapro::Seed;
    fn root(n: u16) -> Node {
        Node::new(
            [n, 0b101000010],
            Evaluation {
                logits: [[0.; 15]; 2],
                value: 0.,
            },
        )
    }

    #[test]
    fn every_candidate_faces_the_same_reply_and_roll_before_halving() {
        let mut tree = root(0b111011);
        let mut s = Schedule::new(tree.mask).unwrap();
        let mut rng = BattleRng::new(Seed::fast(11));
        for mask in [0b111011, 0b111011, 0b111000, 0b111000, 0b110000, 0b110000] {
            let mut used = 0_u16;
            let mut first = None;
            while used != mask {
                let (pair, roll) = s.next(&tree, &mut rng, 0.48).unwrap();
                assert_ne!(tree.mask[1] & (1 << pair[1]), 0);
                assert_ne!(mask & (1 << pair[0]), 0);
                assert_eq!(used & (1 << pair[0]), 0);
                used |= 1 << pair[0];
                assert_eq!(*first.get_or_insert((pair[1], roll)), (pair[1], roll));
                tree.record(pair, pair[0] as f32 / 10.);
            }
        }
        assert_eq!(s.next(&tree, &mut rng, 0.48), None);
        assert_eq!(s.next(&tree, &mut rng, 0.48), None);
        assert_eq!(tree.mask[0], 0b111011);
        assert_eq!(tree.visits, 20);
    }

    #[test]
    fn all_masks_return_to_ordinary_search_and_forced_seats_skip_the_race() {
        for n in 2..=14 {
            let mut root = root((1 << n) - 1);
            let mut rng = BattleRng::new(Seed::fast(237));
            let mut s = Schedule::new(root.mask).unwrap();
            while let Some((pair, _)) = s.next(&root, &mut rng, 0.48) {
                root.record(pair, 0.);
                assert!(root.visits <= 54);
            }
            for a in indices(root.mask[0]) {
                assert!(root.stats[0][a].n >= 2);
            }
        }
        for masks in [[1, 3], [0, 3], [3, 1], [7, 1 << 14]] {
            assert!(Schedule::new(masks).is_none());
        }
        assert!(!Options::default().race_root);
        assert!(
            Options::parse(&["--focus-replies".into(), "--race-root".into()])
                .unwrap()
                .race_root
        );
        assert!(Options::parse(&["--matrix".into(), "--race-root".into()]).is_err());
    }

    #[test]
    fn the_sampled_pass_uses_only_legal_reply_probabilities() {
        let r = root(3);
        let mut totals = [0; 15];
        for i in 0..3000_u64 {
            let bits = (((2 * i + 1) << 32) / 6000) as u32;
            totals[sample(&r, bits)] += 1;
        }
        assert_eq!([totals[1], totals[6], totals[8]], [1000; 3]);
    }
}
