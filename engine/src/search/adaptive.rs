//! Search the requested hidden teams in short rounds. Spend more of the
//! remaining allowance where the best two orders are hard to separate.
use super::{
    Battle, BattleRng, Instant, Legal, Node, Options, Scorer, Summary, Tree, ViewCtx, indices,
};

pub(super) struct Plan<'a, 'b> {
    pub worlds: usize,
    pub mask: Legal,
    pub end: Instant,
    pub ctx: &'a ViewCtx<'b>,
    pub survivors: usize,
}

struct World {
    id: usize,
    state: Battle,
    rng: BattleRng,
    tree: Tree,
}

// The limit on player inputs is an upper bound, even for forced chains.
// Earlier in a game, favor breadth over long speculative continuations.
fn horizon(cap: usize, remaining: usize, visits: usize) -> usize {
    let early = if remaining > 8 {
        6
    } else if remaining > 4 {
        9
    } else {
        14
    };
    cap.min(early + 2 * (visits.max(32) / 32).ilog2() as usize)
}

// Estimate ambiguity from the root, never from the other side's private
// request. Every surviving world gets some work, including settled ones.
fn slice(root: &Node) -> usize {
    let (mut first, mut second) = (f32::NEG_INFINITY, f32::NEG_INFINITY);
    for i in indices(root.mask[0]) {
        let s = root.stats[0][i];
        if s.n == 0 {
            return 32;
        }
        let q = s.total / s.n as f32;
        if q > first {
            second = first;
            first = q;
        } else if q > second {
            second = q;
        }
    }
    let gap = first - second;
    if gap < 0.08 {
        48
    } else if gap < 0.24 {
        32
    } else {
        16
    }
}

pub(super) fn search(
    indices: impl ExactSizeIterator<Item = usize>,
    draw: impl Fn(usize) -> Option<(Battle, BattleRng, bool)>,
    plan: Plan<'_, '_>,
    scorer: &dyn Scorer,
    opt: &Options,
) -> Vec<(usize, Summary)> {
    let n = indices.len();
    let deadline = (opt.nodes == 0).then_some(plan.end);
    let expired = || deadline.is_some_and(|end| Instant::now() >= end);
    let mut remaining = if opt.nodes == 0 { usize::MAX } else { 0 };
    let mut samples = Vec::with_capacity(n);
    let floor = plan.mask.count_ones().max(4) as usize;
    for id in indices {
        if !samples.is_empty() && expired() {
            break;
        }
        let quota = if opt.nodes == 0 {
            floor
        } else {
            let fixed = opt.nodes / plan.worlds + usize::from(id < opt.nodes % plan.worlds);
            remaining += fixed;
            fixed.min(floor)
        };
        let Some((state, mut rng, predictable)) = draw(id) else {
            continue;
        };
        let Some(mut tree) = Tree::new(
            &state,
            plan.mask,
            scorer,
            opt,
            Some(plan.ctx),
            predictable,
            64,
        ) else {
            continue;
        };
        // The same per-worker memory ceiling applies to all open trees.
        tree.capacity = 80_000 / n.max(1);
        tree.max_depth = horizon(opt.depth, plan.survivors, 0);
        if tree.advance(&state, &mut rng, scorer, opt, quota, deadline) {
            remaining -= tree.nodes[0].visits as usize;
            samples.push(World {
                id,
                state,
                rng,
                tree,
            });
        }
    }
    while !samples.is_empty() && remaining > 0 && !expired() {
        samples.retain_mut(|s| {
            if remaining == 0 || expired() {
                return true;
            }
            let root = &s.tree.nodes[0];
            let visits = root.visits as usize;
            let budget = slice(root).min(remaining);
            s.tree.max_depth = horizon(opt.depth, plan.survivors, visits);
            let valid = s
                .tree
                .advance(&s.state, &mut s.rng, scorer, opt, budget, deadline);
            remaining -= (s.tree.nodes[0].visits as usize) - visits;
            valid
        });
    }
    samples
        .into_iter()
        .map(|w| (w.id, w.tree.finish(&w.state, opt)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::Evaluation;
    #[test]
    fn close_choices_receive_more_search_than_decided_positions() {
        let mut node = Node::new(
            [5, 1],
            Evaluation {
                value: 0.,
                logits: [[0.; super::super::N]; 2],
            },
        );
        assert_eq!(slice(&node), 32);
        for i in [0, 2] {
            node.stats[0][i].n = 2;
        }
        assert_eq!(slice(&node), 48);
        node.stats[0][2].total = 0.3;
        assert_eq!(slice(&node), 32);
        node.stats[0][2].total = 1.5;
        assert_eq!(slice(&node), 16);
        assert_eq!(horizon(18, 12, 16), 6);
        assert!(horizon(18, 2, 16) > horizon(18, 8, 16));
        assert!(horizon(18, 8, 512) > horizon(18, 8, 16));
        assert_eq!(horizon(3, 2, 512), 3);
        assert!(!Options::default().adaptive);
        assert!(
            Options::parse(&["--adaptive-budget".into()])
                .unwrap()
                .adaptive
        );
    }
}
