//! Single-observer information set MCTS. Resample a hypothesis on each
//! simulation. The controlled side recalls its own choices and its rendered
//! observation stream, never the opponent's unobserved order or world ID.
use super::{
    Battle, BattleRng, HashMap, Instant, Legal, N, Node, Options, PASS, Scorer, Seed, SideId,
    Summary, ViewCtx, choices, indices, inspect, play, reply_names,
};
use pikapro_protocol::{Perspective, Renderer};
use std::hash::{DefaultHasher, Hash, Hasher};

fn history_key(parent: u64, own: usize, mask: Legal, events: &[String]) -> u64 {
    let mut h = DefaultHasher::new();
    (parent, own, mask).hash(&mut h);
    for line in events {
        line.hash(&mut h);
    }
    h.finish()
}

struct World {
    board: Battle,
    rng: BattleRng,
    // The rival knows its own set. An opponent decision can vary between
    // samples that have the same observable history for our player.
    rival: HashMap<(u64, Legal), Node>,
    summary: Summary,
}

// Average all root priors before any choices. Even the first selection is
// independent of the actual hidden set used to simulate that visit.
fn root(worlds: &[World]) -> Node {
    let mut shared = worlds[0].summary.root.clone();
    let n = worlds.len() as f32;
    shared.mask[1] = 1 << PASS;
    shared.value = worlds.iter().map(|w| w.summary.root.value).sum::<f32>() / n;
    for a in indices(shared.mask[0]) {
        shared.stats[0][a].prior = worlds
            .iter()
            .map(|w| w.summary.root.stats[0][a].prior)
            .sum::<f32>()
            / n;
    }
    shared
}

pub(super) fn run(
    draws: Vec<(Battle, BattleRng)>,
    legal: Legal,
    scorer: &dyn Scorer,
    options: &Options,
    ctx: &ViewCtx<'_>,
    (limit, end): (usize, Option<Instant>),
    seed: u64,
) -> Vec<Summary> {
    let mut worlds = Vec::with_capacity(draws.len());
    for (mut board, rng) in draws {
        let mut masks = choices(&board);
        masks[0] &= legal;
        // The live offer is authoritative. Never let the hypothetical
        // rival's trapping ability silently prune a choice in the shared tree.
        if masks[0] != legal || masks[1] == 0 {
            continue;
        }
        let prior = Node::new(masks, scorer.evaluate(&board, Some(ctx)));
        let names = reply_names(&board, masks[1]);
        board.set_logging(true);
        worlds.push(World {
            board,
            rng,
            rival: HashMap::new(),
            summary: Summary {
                root: prior,
                faints: [[0; 2]; N],
                reply_names: names,
                edges: 0,
                terminals: 0,
                depth: 0,
                analysis: None,
            },
        });
    }
    if worlds.is_empty() {
        return vec![];
    }
    let renderer = Renderer::new(worlds[0].board.format(), Perspective::Player(SideId::P1));
    let mut shared = HashMap::from([(0_u64, root(&worlds))]);
    let mut order: Vec<_> = (0..worlds.len()).collect();
    let mut random = BattleRng::new(Seed::fast(seed ^ 0x9d7ceeac0f03e9e9));
    let mut path = Vec::with_capacity(options.depth);
    let mut i = 0usize;
    'rollout: while i < limit {
        if i > 0 && i.is_multiple_of(4) && end.is_some_and(|t| Instant::now() >= t) {
            break;
        }
        let rank = i % order.len();
        if rank == 0 {
            for k in 1..order.len() {
                let j = random.random((k + 1) as u32) as usize;
                order.swap(j, k);
            }
        }
        i += 1;
        let world = &mut worlds[order[rank]];
        let mut state = world.board.fork(Seed::fast(world.rng.next_u32() as u64));
        let mut key = 0;
        let mut other = world.summary.root.mask[1];
        let mut faints = [0; 2];
        path.clear();
        let value = loop {
            let our = &shared[&key];
            let rival = if path.is_empty() {
                &world.summary.root
            } else {
                &world.rival[&(key, other)]
            };
            let coefficient = |n: &Node| options.exploration * ((n.visits + 1) as f32).sqrt();
            let a = our.select(0, coefficient(our), path.is_empty());
            let b = rival.select(
                1,
                coefficient(rival),
                path.is_empty() && !options.focus_replies,
            );
            let pair = [a, b];
            path.push((key, other, pair));
            if !play(&mut state, pair) {
                continue 'rollout;
            }
            if path.len() == 1 {
                faints = std::array::from_fn(|k| {
                    u32::from(
                        state.state().sides[k].total_fainted
                            > world.board.state().sides[k].total_fainted,
                    )
                });
            }
            if let Some(end) = state.result() {
                world.summary.terminals += 1;
                break match end.winner {
                    Some(SideId::P1) => 1.,
                    Some(SideId::P2) => -1.,
                    None => 0.,
                };
            }
            let mask = choices(&state);
            if mask.contains(&0) || mask == [1 << PASS; 2] {
                continue 'rollout;
            }
            if path.len() >= options.depth || shared.len() >= 40_000 {
                break scorer.evaluate(&state, None).value;
            }
            // Only the rendering for our player crosses the information
            // boundary. In particular neither b nor mask[1] forms our key.
            let log = renderer.log(state.events());
            state.drain_events().for_each(drop);
            key = history_key(key, a, mask[0], &log);
            other = mask[1];
            if let std::collections::hash_map::Entry::Vacant(entry) =
                world.rival.entry((key, other))
            {
                let eval = scorer.evaluate(&state, None);
                let v = eval.value;
                let mut next = Node::new(mask, eval);
                entry.insert(next.clone());
                next.mask[1] = 1 << PASS;
                // On an information set's first visit from a new world,
                // pool priors but never select using a private sample.
                shared
                    .entry(key)
                    .and_modify(|prior| {
                        let count = prior.visits as f32 + 2.;
                        for a in indices(mask[0]) {
                            let w = &mut prior.stats[0][a].prior;
                            *w += (next.stats[0][a].prior - *w) / count;
                        }
                        prior.value += (next.value - prior.value) / count;
                    })
                    .or_insert(next);
                break v;
            }
        };
        let summary = &mut world.summary;
        summary.edges += path.len();
        summary.depth = summary.depth.max(path.len());
        for (n, delta) in summary.faints[path[0].2[0]].iter_mut().zip(faints) {
            *n += delta;
        }
        summary.root.record(path[0].2, value);
        for (depth, &(key, other, pair)) in path.iter().enumerate() {
            shared.get_mut(&key).unwrap().record([pair[0], PASS], value);
            if depth != 0 {
                world
                    .rival
                    .get_mut(&(key, other))
                    .unwrap()
                    .record(pair, value);
            }
        }
    }
    worlds
        .into_iter()
        .filter(|w| w.summary.root.visits > 0)
        .map(|mut w| {
            if options.inspect {
                w.summary.analysis = Some(inspect(&w.board, &w.summary.root));
            }
            w.summary
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn own_recall_and_public_reveals_separate_otherwise_shared_decisions() {
        let log = vec!["|move|p2a: A|Roost|p2a: A".to_string()];
        let key = history_key(0, 1, 3, &log);
        assert_eq!(key, history_key(0, 1, 3, &log.clone()));
        assert_ne!(key, history_key(0, 0, 3, &log));
        assert_ne!(key, history_key(0, 1, 2, &log));
        assert_ne!(key, history_key(key, 1, 3, &log));
        assert_ne!(
            key,
            history_key(0, 1, 3, &["|-item|p2a: A|Leftovers".into()])
        );
    }
}
