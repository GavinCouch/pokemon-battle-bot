//! A separate Gen 9 OU experiment. Complete an entire rectangular table
//! per world before admitting any part of a round. Future decisions use
//! policies learned from earlier rounds at *player* information sets.
use super::*;
use pikapro_protocol::{Perspective, Renderer};
use std::hash::{DefaultHasher, Hash, Hasher};

type Prior = [f64; N];
type Policy = HashMap<u64, Prior>;

struct Case {
    battle: Battle,
    profile: reasoning::Profile,
    root: Node,
    finishers: [Option<u8>; 2],
    seed: u64,
}

struct Trial {
    pair: [usize; 2],
    value: f32,
    faint: [u32; 2],
    depth: usize,
    terminal: bool,
    alive: [Option<bool>; 2],
}

#[derive(Default)]
struct Round {
    trials: Vec<Trial>,
    hints: Vec<(u64, Prior)>,
}

// The parent key includes our own previous inputs. Neither the simulated
// opponent's choice slot nor its private request is part of the key.
// A move that never came out cannot identify a hidden set.
fn key(parent: u64, action: usize, observation: &str, menu: Legal) -> u64 {
    let mut h = DefaultHasher::new();
    (parent, action, observation, menu).hash(&mut h);
    h.finish()
}

fn add(policy: &mut Policy, k: u64, weights: Prior) {
    // Once the cache fills, unseen states stop at the regular leaf.
    if policy.len() >= 32768 && !policy.contains_key(&k) {
        return;
    }
    let totals = policy.entry(k).or_insert([0.; N]);
    for (t, w) in totals.iter_mut().zip(weights) {
        *t += w;
    }
}

fn pick_order(mask: Legal, p: &Prior) -> usize {
    indices(mask)
        .max_by(|&i, &j| p[i].total_cmp(&p[j]))
        .unwrap()
}

// A deliberately simple opponent continuation. Retain the frozen
// projected prior only while the original active is still in. After a
// replacement use the new seat's own menu. No look at our choice or set.
fn reply(mask: Legal, prior: Option<&Prior>, rng: &mut BattleRng) -> usize {
    let weight = |i: usize| prior.map_or(1., |p| p[i] * 0.94 + 0.06 / f64::from(mask.count_ones()));
    let mut u = f64::from(rng.next_u32()) / 4294967296. * indices(mask).map(weight).sum::<f64>();
    for i in indices(mask) {
        u -= weight(i);
        if u < 0. {
            return i;
        }
    }
    mask.trailing_zeros() as usize
}

fn sweep(
    c: &Case,
    round: usize,
    limit: usize,
    policy: &Policy,
    scorer: &dyn Scorer,
    end: Option<Instant>,
) -> Option<Round> {
    let b = &c.battle;
    let [rows, cols] = c.root.mask;
    let mut panel = Round::default();
    let view = Renderer::new(b.format(), Perspective::Player(SideId::P1));
    let chance = c
        .seed
        .wrapping_add((round as u64).wrapping_mul(0xd1342543de82ef95))
        ^ 0x94033dd522800a75;
    for j in indices(cols) {
        let mass = c.profile.mass
            * (0.94 * c.profile.probability[j] + 0.06 / f64::from(cols.count_ones()));
        for i in indices(rows) {
            if end.is_some_and(|e| Instant::now() >= e) {
                return None;
            }
            // A new random stream per sweep, common to all interventions.
            // Draws later in a fork can diverge if mechanics consume more RNG.
            let mut state = b.fork(Seed::fast(chance));
            state.set_logging(true);
            let mut rng = BattleRng::new(Seed::fast(chance ^ 0x2499b7e98ce14b63));
            let mut pair = [i, j];
            let mut depth = 0;
            let mut parent = 0;
            let mut faint = [0; 2];
            let mut terminal = false;
            let value = loop {
                let before = state.events().len();
                if !play(&mut state, pair) {
                    return None;
                }
                depth += 1;
                if depth == 1 {
                    faint = std::array::from_fn(|k| {
                        u32::from(
                            state.state().sides[k].total_fainted > b.state().sides[k].total_fainted,
                        )
                    });
                }
                if let Some(r) = state.result() {
                    terminal = true;
                    break match r.winner {
                        Some(SideId::P1) => 1.,
                        Some(SideId::P2) => -1.,
                        None => 0.,
                    };
                }
                let menu = choices(&state);
                if menu.contains(&0) || menu == [1 << PASS; 2] {
                    return None;
                }
                let log = view.lines(&state.events()[before..]);
                parent = key(parent, pair[0], &log, menu[0]);
                let step = policy.get(&parent);
                let eval = scorer.evaluate(&state, None);
                let node = Node::new(menu, eval);
                if depth < limit {
                    // A proposal is averaged over compatible histories and
                    // weighted by world and reply probability. The current
                    // sweep's private evaluation cannot select its own move.
                    panel
                        .hints
                        .push((parent, node.stats[0].map(|x| mass * f64::from(x.prior))));
                }
                if depth >= limit || (step.is_none() && !menu[0].is_power_of_two()) {
                    break node.value.clamp(-1., 1.);
                }
                let same = state.state().sides[1].team[0].id == b.state().sides[1].team[0].id;
                let theirs = reply(menu[1], same.then_some(&c.profile.probability), &mut rng);
                let ours = step.map_or(menu[0].trailing_zeros() as usize, |p| {
                    pick_order(menu[0], p)
                });
                pair = [ours, theirs];
            };
            let alive = std::array::from_fn(|k| {
                let id = c.finishers[k]?;
                state.state().sides[k]
                    .team
                    .iter()
                    .find(|p| p.id == id)
                    .map(|p| p.hp > 0)
            });
            panel.trials.push(Trial {
                alive,
                pair: [i, j],
                value,
                faint,
                depth,
                terminal,
            });
        }
    }
    Some(panel)
}

#[derive(Default)]
struct Bounds {
    // Empirical unresolved-leaf envelope, not a confidence interval.
    lower: Prior,
    open: Prior,
    seen: [Prior; 2],
    survived: [Prior; 2],
}
impl Bounds {
    fn record(&mut self, trial: &Trial, mass: f64) {
        let a = trial.pair[0];
        for k in 0..2 {
            if let Some(alive) = trial.alive[k] {
                self.seen[k][a] += mass;
                if alive {
                    self.survived[k][a] += mass;
                }
            }
        }
        if trial.terminal {
            self.lower[a] += mass * (0.5 + 0.5 * f64::from(trial.value));
        } else {
            self.open[a] += mass;
        }
    }
    fn describe(&self, mask: Legal, scale: f64, gimmick: pikapro::Gimmick) -> Vec<Value> {
        indices(mask)
            .map(|i| {
                let survival=[0,1].map(|k| (self.seen[k][i]>0.).then(|| (self.survived[k][i]/self.seen[k][i]).clamp(0.,1.)));
                json!({"action":protocol::command_for(i, gimmick),"finisherAlive":survival,"finisherSupport":[self.seen[0][i]/scale,self.seen[1][i]/scale],
            "low":(self.lower[i]/scale).clamp(0.,1.),
            "high":((self.lower[i]+self.open[i])/scale).clamp(0.,1.)})
            })
            .collect()
    }
}

#[allow(clippy::too_many_arguments)]
fn reduce(
    mask: Legal,
    samples: &[Summary],
    bounds: &Bounds,
    mass: f64,
    sweeps: usize,
    reads: &read_model::Reads,
    seed: u64,
    inspect: bool,
    gimmick: pikapro::Gimmick,
) -> Option<Value> {
    let mut result = pick(samples, mask, true, gimmick)?;
    if !inspect {
        result.as_object_mut()?.remove("samples");
    }
    reasoning::decide(samples, mask, Some(reads), seed, &mut result, inspect, gimmick);
    if result["reasoning"]["status"] != "estimated" {
        return None;
    }
    let mut tera = vec![];
    let values = result["reasoning"]["estimates"].as_array()?;
    let order = indices(mask).collect::<Vec<_>>();
    for (k, &i) in order.iter().enumerate() {
        if i < 8 && i % 2 == 0 && order.get(k + 1) == Some(&(i + 1)) {
            tera.push(json!({"action":protocol::command_for(i, gimmick),"spendMinusSave":values[k+1].as_f64()?-values[k].as_f64()?}));
        }
    }
    result["pairedLines"] = json!({"sweeps":sweeps, "tera":tera,
        "sampledLeafEnvelope":bounds.describe(mask,mass*sweeps as f64, gimmick)});
    Some(result)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn run(
    pos: &Information<'_, '_>,
    ctx: &ViewCtx<'_>,
    opt: &Options,
    scorer: &dyn Scorer,
    routes: &plan::Plan,
    reads: &read_model::Reads,
    worlds: usize,
    end: Instant,
    draw: impl Fn(usize, &mut BattleRng) -> Option<Battle> + Sync,
) -> Option<Value> {
    let deadline = (opt.nodes == 0).then_some(end);
    let mask = pos.mask;
    let build = |w: usize| {
        if deadline.is_some_and(|e| Instant::now() >= e) {
            return None;
        }
        let seed = pos
            .seed
            .wrapping_add((w as u64).wrapping_mul(0xa0761d6478bd642f));
        let b = draw(w, &mut BattleRng::new(Seed::fast(seed)))?;
        let mut menu = choices(&b);
        if menu[0] & mask != mask || menu[1] == 0 {
            return None;
        }
        menu[0] = mask;
        let profile =
            reasoning::forecast(&b, ctx, reads, seed, pos.history, pos.mid_turn, deadline);
        let root = Node::new(menu, scorer.evaluate(&b, Some(ctx)));
        let names = routes.finishers();
        let finishers = std::array::from_fn(|k| {
            let name = names[k]?;
            let mut found = b.state().sides[k]
                .team
                .iter()
                .filter(|p| p.hp > 0 && pikapro::data::gen9::DEX.species(p.species).name == name);
            let id = found.next()?.id;
            found.next().is_none().then_some(id)
        });
        Some(Case {
            finishers,
            battle: b,
            profile,
            root,
            seed,
        })
    };
    // Collect indexed results before folding to keep fixed-budget runs
    // bit reproducible independently of thread scheduling.
    let cases: Vec<_> = (0..worlds)
        .into_par_iter()
        .map(build)
        .collect::<Vec<_>>()
        .into_iter()
        .flatten()
        .collect();
    if cases.is_empty() {
        return None;
    }
    let cost = cases
        .iter()
        .map(|c| c.root.mask[1].count_ones() as usize * mask.count_ones() as usize)
        .sum::<usize>();
    let mass = cases.iter().map(|c| c.profile.mass).sum::<f64>();
    let mut samples = Vec::new();
    for c in &cases {
        let mut e = reasoning::Evidence::new(&c.root);
        e.profile = Some(c.profile.clone());
        e.paired = true;
        e.average = opt.average;
        samples.push(Summary {
            root: c.root.clone(),
            faints: [[0; 2]; N],
            reply_names: reply_names(&c.battle, c.root.mask[1]),
            edges: 0,
            terminals: 0,
            depth: 0,
            analysis: None,
            evidence: Some(Box::new(e)),
        });
    }
    let late = cases[0]
        .battle
        .state()
        .sides
        .iter()
        .map(|s| s.pokemon_left() as usize)
        .sum::<usize>()
        <= 3;
    let limit = opt.depth.min(if late { 12 } else { 5 });
    let mut policy = Policy::new();
    let mut bounds = Bounds::default();
    let mut rounds = 0;
    let mut early = false;
    let mut last = None;
    let mut allocation = pos.budget_ms.min(3000);
    loop {
        if opt.nodes > 0 && (rounds + 1) * cost > opt.nodes {
            break;
        }
        if deadline.is_some_and(|e| Instant::now() >= e) {
            break;
        }
        let batch: Option<Vec<_>> = cases
            .par_iter()
            .map(|c| sweep(c, rounds, limit, &policy, scorer, deadline))
            .collect();
        let Some(batch) = batch else { break };
        for ((c, s), panel) in cases.iter().zip(&mut samples).zip(batch) {
            let table = s.evidence.as_mut()?;
            for trial in panel.trials {
                let [i, j] = trial.pair;
                let p =
                    0.94 * c.profile.probability[j] + 0.06 / f64::from(c.root.mask[1].count_ones());
                bounds.record(&trial, c.profile.mass * p);
                s.depth = s.depth.max(trial.depth);
                s.edges += trial.depth;
                s.terminals += usize::from(trial.terminal);
                s.root.record(trial.pair, trial.value);
                table.record(trial.pair, trial.value);
                for k in 0..2 {
                    s.faints[i][k] += trial.faint[k];
                }
            }
            for (k, w) in panel.hints {
                add(&mut policy, k, w);
            }
        }
        rounds += 1;
        if opt.adaptive && deadline.is_some() {
            let mut ranked = indices(mask)
                .map(|i| {
                    let average = samples
                        .iter()
                        .map(|s| {
                            let a = s.root.stats[0][i];
                            a.total / a.n as f32
                        })
                        .sum::<f32>()
                        / samples.len() as f32;
                    (i, average)
                })
                .collect::<Vec<_>>();
            ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
            let (lead, v) = ranked[0];
            let gap = ranked.get(1).map_or(2., |x| v - x.1);
            let stable = last == Some(lead);
            let costly = routes.pivotal
                || (lead < 8 && lead % 2 == 1)
                || samples.iter().any(|s| s.faints[lead][0] > 0);
            allocation =
                pos.budget_ms
                    .min(allowance(late, costly, stable, agreed(&samples, mask), gap));
            last = Some(lead);
            if rounds >= 3 && pos.start.elapsed() >= Duration::from_millis(allocation) {
                early = true;
                break;
            }
        }
    }
    let gimmick = protocol::format_gimmick(ctx.tables.format);
    if rounds == 0 {
        // Incomplete rectangles do not vote. Returning None would cause an
        // arbitrary order. Instead retain the projected root policy and
        // explicitly mark a fallback so the release gate rejects this game.
        let mut p = [0.; N];
        for c in &cases {
            for i in indices(mask) {
                p[i] += c.profile.mass * f64::from(c.root.stats[0][i].prior);
            }
        }
        return Some(
            json!({"action":protocol::command_for(pick_order(mask,&p), gimmick),"fallback":true,
            "reason":"Insufficient budget for a complete reply table","nodes":0,"pairedLines":{"sweeps":0,"required":cost}}),
        );
    }
    if opt.inspect {
        for (s, c) in samples.iter_mut().zip(&cases) {
            s.analysis = Some(inspect(&c.battle, &s.root));
        }
    }
    let mut out = reduce(
        mask,
        &samples,
        &bounds,
        mass,
        rounds,
        reads,
        pos.seed,
        opt.inspect,
        gimmick,
    )?;
    if opt.adaptive && deadline.is_some() {
        out["pairedLines"]["targetMs"] = json!(allocation);
    }
    out["pairedLines"]["entries"] = json!(policy.len());
    out["pairedLines"]["early"] = json!(early);
    out["pairedLines"]["requestedWorlds"] = json!(worlds);
    Some(out)
}

// Scheduling thresholds only. They cannot change scores or legal masks.
fn allowance(late: bool, costly: bool, stable: bool, agreed: bool, gap: f32) -> u64 {
    if late {
        3000
    } else if costly || !stable {
        2100
    } else if agreed {
        120
    } else if gap < 0.1 {
        1100
    } else {
        425
    }
}

fn agreed(samples: &[Summary], mask: Legal) -> bool {
    let mut best = None;
    if samples.len() < 2 || mask.count_ones() < 2 {
        return false;
    }
    for s in samples {
        let mut x = indices(mask)
            .map(|i| {
                let a = s.root.stats[0][i];
                (i, a.total / a.n as f32)
            })
            .collect::<Vec<_>>();
        x.sort_by(|a, b| b.1.total_cmp(&a.1));
        let (i, v) = x[0];
        if v - x[1].1 < 0.15
            || best.is_some_and(|b| b != i)
            || (i < 8 && i % 2 == 1)
            || s.faints[i][0] != 0
        {
            return false;
        }
        best = Some(i);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pivotal_decisions_get_the_long_clock() {
        assert_eq!(allowance(true, false, true, true, 1.), 3000);
        assert_eq!(allowance(false, true, true, true, 1.), 2100);
        assert_eq!(allowance(false, false, false, true, 1.), 2100);
        assert_eq!(allowance(false, false, true, false, 0.01), 1100);
        assert_eq!(allowance(false, false, true, true, 1.), 120);
    }
    #[test]
    fn no_private_slot_in_future_policy() {
        let k = key(0, 2, "|move|p2a: Mew|Psychic", 5);
        let mut policy = Policy::new();
        let mut left = [0.; N];
        left[0] = 0.4;
        let mut right = [0.; N];
        right[2] = 0.6;
        add(&mut policy, k, left);
        add(&mut policy, k, right);
        assert_eq!(policy.len(), 1);
        assert_eq!(pick_order(5, &policy[&k]), 2);
        assert_ne!(k, key(0, 2, "|move|p2a: Mew|Toxic", 5));
        assert_ne!(k, key(0, 2, "|move|p2a: Mew|Psychic", 1));
        assert_ne!(k, key(0, 0, "|move|p2a: Mew|Psychic", 5));
    }
    #[test]
    fn unresolved_leaves_are_not_wins_or_losses() {
        let mut b = Bounds::default();
        let mut t = Trial {
            pair: [2, 0],
            value: 1.,
            faint: [0; 2],
            depth: 1,
            terminal: true,
            alive: [Some(true), Some(false)],
        };
        b.record(&t, 0.2);
        t.value = -1.;
        b.record(&t, 0.1);
        t.terminal = false;
        b.record(&t, 0.7);
        let v = b.describe(4, 1., pikapro::Gimmick::Terastallize);
        assert_eq!(v[0]["finisherAlive"], json!([1., 0.]));
        assert!((v[0]["low"].as_f64().unwrap() - 0.2).abs() < 1e-8);
        assert!((v[0]["high"].as_f64().unwrap() - 0.9).abs() < 1e-8);
    }
}
