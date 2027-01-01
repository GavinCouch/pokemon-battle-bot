//! Simultaneous-move Monte Carlo search. Each information sample gets an
//! independent tree. Actions are compared over the same set of samples.
mod habits;
/// Planned number of samples in which the opponent repeats attacks.
pub fn attack_samples(history: &[String], foe: SideId, worlds: usize) -> usize {
    habits::count(history, foe, worlds)
}
mod decision;
mod lines;
mod matrix;
mod plan;
mod read_model;
mod reasoning;
use crate::{
    evaluate::{self, Evaluation},
    protocol::{self, Position},
    sample,
};
use pikapro::{Battle, BattleRng, Choice, Gimmick, Request, Seed, SideId};
use pikapro_rl::encode::ViewCtx;
use rayon::prelude::*;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct Options {
    pub nodes: usize,
    pub worlds: usize,
    pub threads: usize,
    pub depth: usize,
    pub exploration: f32,
    pub focus_replies: bool,
    pub inspect: bool,
    pub hints: bool,
    pub speed: bool,
    pub matrix: bool,
    pub reasoning: bool,
    pub lines: bool,
    pub guided: bool,
    pub average: bool,
    pub adaptive: bool,
    pub refine: bool,
    pub contextual: bool,
    pub stratified: bool,
    pub composition: bool,
    pub illusion: bool,
    pub habits: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            nodes: 0,
            worlds: 6,
            threads: 1,
            depth: 18,
            exploration: 0.48,
            focus_replies: false,
            inspect: false,
            hints: false,
            speed: false,
            matrix: false,
            reasoning: false,
            lines: false,
            guided: false,
            average: false,
            adaptive: false,
            refine: false,
            contextual: false,
            stratified: false,
            composition: false,
            illusion: false,
            habits: false,
        }
    }
}

impl Options {
    pub fn parse(args: &[String]) -> Result<Self, String> {
        let mut o = Self::default();
        let mut args = args.iter();
        while let Some(flag) = args.next() {
            if flag == "--ou-guided" {
                o.guided = true;
                o.focus_replies = true;
                o.stratified = true;
                o.hints = true;
                continue;
            }
            if flag == "--ou-beliefs" {
                o.refine = true;
                o.hints = true;
                o.speed = true;
                continue;
            }
            if flag == "--ou-adaptive" {
                o.adaptive = true;
                continue;
            }
            if flag == "--habits" {
                o.habits = true;
                continue;
            }
            if flag == "--illusion" {
                o.illusion = true;
                continue;
            }
            if flag == "--composition" {
                o.hints = true;
                o.composition = true;
                continue;
            }
            if flag == "--stratified" {
                o.hints = true;
                o.stratified = true;
                continue;
            }
            if matches!(
                flag.as_str(),
                "--reasoning" | "--reasoning-static" | "--ou-lines" | "--ou-average"
            ) {
                if o.reasoning {
                    return Err("Choose one reasoning configuration".into());
                }
                o.reasoning = true;
                o.average = flag == "--ou-average";
                o.lines = o.average || flag == "--ou-lines";
                o.contextual = flag != "--reasoning-static";
                o.stratified = true;
                o.hints = true;
                continue;
            }
            if flag == "--matrix" {
                o.matrix = true;
                continue;
            }
            if flag == "--speed" {
                o.speed = true;
                o.hints = true;
                continue;
            }
            if flag == "--hints" {
                o.hints = true;
                continue;
            }
            if flag == "--focus-replies" {
                o.focus_replies = true;
                continue;
            }
            if flag == "--inspect" {
                o.inspect = true;
                continue;
            }
            let value = args
                .next()
                .ok_or_else(|| format!("Expected value for {flag}"))?;
            if flag == "--exploration" {
                o.exploration = value.parse().map_err(|_| "Expected exploration constant")?;
                continue;
            }
            let n = value
                .parse()
                .map_err(|_| format!("Invalid value for {flag}"))?;
            match flag.as_str() {
                "--nodes" => o.nodes = n,
                "--worlds" => o.worlds = n,
                "--threads" => o.threads = n,
                "--depth" => o.depth = n,
                _ => return Err(format!("Unknown argument {flag}")),
            }
        }
        if !(1..=64).contains(&o.threads)
            || !(1..=512).contains(&o.worlds)
            || !(1..=64).contains(&o.depth)
            || !(0.01..=10.).contains(&o.exploration)
            || o.nodes > 10_000_000
        {
            return Err("Invalid search configuration".into());
        }
        if o.guided && (o.reasoning || o.matrix || o.habits || o.adaptive) {
            return Err("Use guided OU independently of other search modes".into());
        }
        if o.reasoning && (o.matrix || o.habits) {
            return Err("Reasoning needs unmodified root trials and full reply masks".into());
        }
        Ok(o)
    }
}

pub trait Scorer: Sync {
    fn evaluate(&self, b: &Battle, root: Option<&ViewCtx<'_>>) -> Evaluation;
}
pub struct Heuristic;
impl Scorer for Heuristic {
    fn evaluate(&self, b: &Battle, _: Option<&ViewCtx<'_>>) -> Evaluation {
        evaluate::evaluate(b)
    }
}

const N: usize = 15;
const PASS: usize = 14;
type Legal = u16;

fn choices(b: &Battle) -> [Legal; 2] {
    SideId::BOTH.map(|s| {
        let l = b.legal_actions(s);
        if l.is_waiting() {
            1 << PASS
        } else {
            protocol::playable(
                l.slot(0)
                    .iter()
                    .fold(0, |mask, a| mask | (1 << protocol::index(*a))),
            )
        }
    })
}

fn indices(mask: Legal) -> impl Iterator<Item = usize> {
    let mut m = mask;
    std::iter::from_fn(move || {
        if m == 0 {
            return None;
        }
        let n = m.trailing_zeros() as usize;
        m &= m - 1;
        Some(n)
    })
}

#[derive(Clone, Copy, Default)]
struct Action {
    total: f32,
    prior: f32,
    n: u32,
}
#[derive(Clone)]
struct Node {
    stats: [[Action; N]; 2],
    mask: [Legal; 2],
    visits: u32,
    sum: f32,
    value: f32,
}

impl Node {
    fn new(mask: [Legal; 2], eval: Evaluation) -> Self {
        let mut stats = [[Action::default(); N]; 2];
        for k in 0..2 {
            let mut total = 0.;
            let logits = &eval.logits[k];
            let high = indices(mask[k])
                .map(|a| logits[a])
                .fold(f32::NEG_INFINITY, f32::max);
            for a in indices(mask[k]) {
                let weight = (logits[a] - high).max(-16.).exp();
                stats[k][a].prior = weight;
                total += weight;
            }
            let uniform = 0.19 / (mask[k].count_ones() as f32).max(1.);
            for a in indices(mask[k]) {
                stats[k][a].prior = uniform + 0.81 * stats[k][a].prior / total;
            }
        }
        Self {
            stats,
            mask,
            visits: 0,
            sum: 0.,
            value: eval.value,
        }
    }
    fn mean(&self) -> f32 {
        if self.visits == 0 {
            self.value
        } else {
            self.sum / self.visits as f32
        }
    }
    // Each player picks against their own marginal statistics. Neither
    // player can condition a decision on the simultaneous choice opposite.
    fn select(&self, k: usize, explore: f32, root: bool) -> usize {
        let mask = self.mask[k];
        if mask.is_power_of_two() {
            return mask.trailing_zeros() as usize;
        }
        let mut chosen = PASS;
        let mut best = f32::NEG_INFINITY;
        let base = if k == 0 { self.mean() } else { -self.mean() };
        for a in indices(mask) {
            let x = self.stats[k][a];
            let n = x.n as f32;
            let score = if x.n == 0 && root {
                2. + x.prior
            } else {
                let q = if x.n == 0 { base - 0.045 } else { x.total / n };
                q + explore * x.prior / (1. + n)
                    + (if root { 0.18 } else { 0.055 })
                        * ((1. + self.visits as f32).ln() / (1. + n)).sqrt()
            };
            if score > best {
                best = score;
                chosen = a;
            }
        }
        chosen
    }
    fn sample_prior(&self, k: usize, rng: &mut BattleRng) -> usize {
        let mask = self.mask[k];
        if mask.is_power_of_two() {
            return mask.trailing_zeros() as usize;
        }
        let mut u = (rng.next_u32() >> 8) as f32 / 16_777_216.;
        let mut last = PASS;
        for a in indices(mask) {
            last = a;
            u -= self.stats[k][a].prior;
            if u <= 0. {
                return a;
            }
        }
        last
    }
    fn record(&mut self, pair: [usize; 2], value: f32) {
        self.sum += value;
        self.visits += 1;
        for (k, idx) in pair.into_iter().enumerate() {
            let x = &mut self.stats[k][idx];
            x.total += if k == 0 { value } else { -value };
            x.n += 1;
        }
    }
}

// A roll is sampled afresh on every visit. Share statistics across nearby
// damage rolls but separate KOs, switches, status, boosts, and legal masks.
// Keeping the parent in this key also keeps different histories separate.
#[derive(Hash, PartialEq, Eq)]
struct Edge {
    parent: u32,
    pair: [u8; 2],
    mask: [Legal; 2],
    outcome: [u64; 2],
}

fn edge(parent: usize, pair: [usize; 2], mask: [Legal; 2], b: &Battle) -> Edge {
    let outcome = std::array::from_fn(|k| {
        let s = &b.state().sides[k];
        let p = &s.team[0];
        let hp = (p.hp as u64 * 4).div_ceil(p.max_hp().max(1) as u64);
        let status: u64 = match p.status {
            pikapro::Status::None => 0,
            pikapro::Status::Burn => 1,
            pikapro::Status::Poison => 2,
            pikapro::Status::Paralysis => 3,
            pikapro::Status::Sleep { .. } => 4,
            pikapro::Status::Toxic { .. } => 5,
            pikapro::Status::Freeze { .. } => 6,
        };
        let mut x = hp
            + (p.id as u64) * 8
            + status * 64
            + u64::from(p.terastallized) * 512
            + (p.species.index() as u64) * 1024;
        let q = p.boosts;
        for v in [q.atk, q.def, q.spa, q.spd, q.spe, q.accuracy, q.evasion] {
            x = x * 13 + (v + 6) as u64;
        }
        let flags = p.volatiles.bits();
        x ^ (flags as u64).rotate_left(40) ^ ((flags >> 64) as u64).rotate_left(32)
    });
    Edge {
        parent: parent as u32,
        pair: pair.map(|k| k as u8),
        mask,
        outcome,
    }
}

fn play(b: &mut Battle, pair: [usize; 2]) -> bool {
    // A queued switch may be resolved by the first submission. Snapshot
    // waiting seats before either submission starts a new decision.
    let gimmick = protocol::format_gimmick(b.format().id);
    let waiting = SideId::BOTH.map(|s| b.request(s) == Request::Wait);
    for (s, act) in SideId::BOTH.into_iter().zip(pair) {
        if !waiting[s.index()]
            && b.submit(s, Choice::single(protocol::slot_for(act, gimmick)))
                .is_err()
        {
            return false;
        }
    }
    true
}

#[derive(Clone)]
struct Summary {
    root: Node,
    // One entry per legal root action. Each column counts trials with
    // at least one faint on our side or theirs before the next input.
    faints: [[u32; 2]; N],
    reply_names: [Option<&'static str>; 4],
    edges: usize,
    terminals: usize,
    depth: usize,
    analysis: Option<Value>,
    evidence: Option<Box<reasoning::Evidence>>,
}

// Detailed inspection stays opt-in. Every field here is from the sampled
// world or statistics gathered during the search, never the referee.
fn inspect(b: &Battle, root: &Node) -> Value {
    let dex = b.format().dex;
    let gimmick = protocol::format_gimmick(b.format().id);
    let sides = [0_usize, 1].map(|k| {
        let team = &b.state().sides[k].team;
        let p = &team[0];
        let actions = indices(root.mask[k])
            .map(|i| {
                let s = root.stats[k][i];
                let name = match i {
                    0..=7 => p
                        .moves
                        .get(i / 2)
                        .map(|m| dex.move_(m.id).name)
                        .unwrap_or("locked move"),
                    8..=13 => dex.species(team[i - 8].species).name,
                    _ => "wait",
                };
                json!({"choice":protocol::command_for(i, gimmick), "name":name, "visits":s.n,
                "prior":s.prior, "mean":(s.n>0).then(|| 0.5 + 0.5*s.total/s.n as f32)})
            })
            .collect::<Vec<_>>();
        json!({"active":dex.species(p.species).name,"hp":[p.hp,p.max_hp()],
               "item":p.item.map(|id|dex.item(id).name),"ability":dex.ability(p.ability).name,
               "tera":format!("{:?}",p.tera_type),"used":p.terastallized,
               "boosts":[p.boosts.atk,p.boosts.def,p.boosts.spa,p.boosts.spd,p.boosts.spe],
               "actions":actions})
    });
    json!({"sides":sides, "visits":root.visits, "estimate":root.mean()})
}

// Use the trained projected reply logits as the starting point. The previous
// rectangular search overpredicted switches and spending Tera. Correct the
// prior odds softly, then adapt using completed opposing decisions only.
// This influences exploration. It cannot eliminate a move or modify its payoff.
fn guide_replies(
    node: &mut Node,
    names: &[Option<&str>; 4],
    reads: &read_model::Reads,
    champions: bool,
) {
    let legal = node.mask[1];
    if legal & 0x55 == 0 || legal.is_power_of_two() {
        return;
    }
    let mut sum = 0.;
    for i in indices(legal) {
        let name = names.get(i / 2).copied().flatten();
        let class = if i >= 8 {
            0.70
        } else if !champions && i % 2 == 1 {
            0.40
        } else {
            1.
        };
        // Public pressure only. A leaf evaluation sees our private team.
        let adjustment = reads.multiplier(i, name, f32::NAN);
        let prior = &mut node.stats[1][i].prior;
        *prior *= class * adjustment;
        sum += *prior;
    }
    for i in indices(legal) {
        node.stats[1][i].prior /= sum;
    }
}

#[allow(clippy::too_many_arguments)]
fn simulate(
    b: &Battle,
    mask: Legal,
    rng: &mut BattleRng,
    scorer: &dyn Scorer,
    opt: &Options,
    (limit, deadline): (usize, Option<Instant>),
    (predictable, observation): (bool, Option<&ViewCtx<'_>>),
    reads: Option<&read_model::Reads>,
) -> Option<Summary> {
    let choices_for = |b: &Battle| {
        let mut pair = choices(b);
        if predictable {
            pair[1] = habits::predictable(b, pair[1]);
        }
        pair
    };
    let mut legal = choices_for(b);
    legal[0] &= mask;
    if legal.contains(&0) {
        return None;
    }
    let mut nodes = Vec::with_capacity(limit.clamp(16, 2048));
    nodes.push(Node::new(legal, scorer.evaluate(b, observation)));
    if let Some(reads) = reads {
        let champions = b.format().mechanics == pikapro::Mechanics::Champions;
        guide_replies(&mut nodes[0], &reply_names(b, legal[1]), reads, champions);
    }
    let mut evidence = opt
        .reasoning
        .then(|| Box::new(reasoning::Evidence::new(&nodes[0])));
    let mut solver = (opt.matrix && legal.iter().all(|actions| !actions.is_power_of_two()))
        .then(|| matrix::Matrix::new(&nodes[0]));
    let mut children: HashMap<Edge, usize> = HashMap::with_capacity(limit.min(2048));
    let mut faints = [[0; 2]; N];
    let mut edges = 0;
    let mut terminals = 0;
    let depth_limit = if opt.contextual
        && b.state()
            .sides
            .iter()
            .map(|s| usize::from(s.pokemon_left()))
            .sum::<usize>()
            <= 3
    {
        (opt.depth * 2).min(64)
    } else {
        opt.depth
    };
    let mut path = Vec::with_capacity(depth_limit);
    let mut depth = 0;
    let mut i = 0;
    while i < limit {
        if i > 0 && i % 4 == 0 && deadline.is_some_and(|end| Instant::now() >= end) {
            break;
        }
        path.clear();
        let mut state = b.fork(Seed::fast(rng.next_u32() as u64));
        let mut n = 0;
        let result = loop {
            let node = &nodes[n];
            let exploration = opt.exploration * ((node.visits + 1) as f32).sqrt();
            let mut pair = if let Some(game) = solver.as_ref().filter(|_| n == 0) {
                game.select(node, rng)
            } else {
                // In guided mode, anchor 1/3 of root opponent replies to the
                // public-information prior so the simulated opponent cannot
                // omnisciently converge to dodging our unrevealed KOs.
                let foe_action = if n == 0 && reads.is_some() && i % 3 == 0 {
                    node.sample_prior(1, rng)
                } else {
                    node.select(1, exploration, n == 0 && !opt.focus_replies)
                };
                [node.select(0, exploration, n == 0), foe_action]
            };
            if n == 0
                && let Some(table) = &evidence
            {
                table.widen(&mut pair, i);
            }
            path.push((n, pair));
            if !play(&mut state, pair) {
                return None;
            }
            if n == 0 {
                // Stop before exploring any continuation. A pivot can end
                // this interval early and a double knockout increments both.
                for (k, total) in faints[pair[0]].iter_mut().enumerate() {
                    *total += u32::from(
                        state.state().sides[k].total_fainted > b.state().sides[k].total_fainted,
                    );
                }
            }
            edges += 1;
            if let Some(r) = state.result() {
                terminals += 1;
                break match r.winner {
                    Some(SideId::P1) => 1.,
                    Some(SideId::P2) => -1.,
                    None => 0.,
                };
            }
            let mask = choices_for(&state);
            if mask.contains(&0) || mask == [1 << PASS; 2] {
                return None;
            }
            let key = edge(n, pair, mask, &state);
            if let Some(&id) = children.get(&key) {
                if path.len() >= depth_limit {
                    break nodes[id].value;
                }
                n = id;
                continue;
            }
            let eval = scorer.evaluate(&state, None);
            let v = eval.value;
            // Bound memory independently of a long clock or a fixed run.
            if nodes.len() < 80_000 {
                children.insert(key, nodes.len());
                nodes.push(Node::new(mask, eval));
            }
            break v;
        };
        depth = depth.max(path.len());
        for &(idx, pair) in path.iter().rev() {
            nodes[idx].record(pair, result);
        }
        if let Some(table) = &mut evidence {
            table.record(path[0].1, result);
        }
        if let Some(game) = &mut solver {
            game.update(&nodes[0], path[0].1, result);
        }
        i += 1;
    }
    if let Some(game) = solver {
        game.finish(&mut nodes[0]);
    }
    Some(Summary {
        evidence,
        analysis: opt.inspect.then(|| inspect(b, &nodes[0])),
        reply_names: reply_names(b, legal[1]),
        root: nodes.swap_remove(0),
        faints,
        edges,
        terminals,
        depth,
    })
}

// Count actual root trials, excluding a waiting side during a replacement.
// These reflect search allocation, not calibrated opponent probabilities.
fn reply_visits<'a>(roots: impl Iterator<Item = &'a Node>) -> [u64; 3] {
    let mut totals = [0; 3];
    for root in roots {
        for a in indices(root.mask[1]) {
            let group = match a {
                0..=7 => a % 2,
                8..=13 => 2,
                _ => continue,
            };
            totals[group] += u64::from(root.stats[1][a].n);
        }
    }
    totals
}

// Only the simulator's move request can identify a forced action. Looking
// up slot zero directly can call a Recharge or Struggle the wrong move.
fn reply_names(b: &Battle, mask: Legal) -> [Option<&'static str>; 4] {
    use pikapro::request::MoveChoices;
    let dex = b.format().dex;
    if mask & 0xff == 0 {
        return [None; 4];
    }
    let Some(request) = b.active_request(SideId::P2, 0) else {
        return [None; 4];
    };
    match request.moves {
        MoveChoices::Recharge => [Some("Recharge"); 4],
        MoveChoices::Locked(id) => [Some(dex.move_(id).name); 4],
        MoveChoices::Moves(moves) if b.state().sides[1].team[0].has_usable_move() => {
            std::array::from_fn(|i| moves.get(i).map(|m| dex.move_(m.id).name))
        }
        _ => [Some("Struggle"); 4],
    }
}

// Pool by move name across independently sampled teams. Slot numbers may
// differ in every simulation. A move with and without Tera counts once per
// root visit. Expose no individual sample or additional team information.
fn explored_moves(samples: &[Summary]) -> Vec<Value> {
    let mut visits = std::collections::BTreeMap::new();
    for world in samples {
        for a in indices(world.root.mask[1] & 0xff) {
            let n = world.root.stats[1][a].n;
            if n > 0
                && let Some(name) = world.reply_names[a / 2]
            {
                *visits.entry(name).or_insert(0u64) += u64::from(n);
            }
        }
    }
    let mut ranked = visits.into_iter().collect::<Vec<_>>();
    ranked.sort_by_key(|&(_, n)| std::cmp::Reverse(n));
    ranked
        .into_iter()
        .take(3)
        .map(|(name, visits)| json!({ "name": name, "visits": visits }))
        .collect()
}

fn pick(samples: &[Summary], legal: Legal, inspect: bool, gimmick: Gimmick) -> Option<Value> {
    let mut results = vec![];
    let mut high = f32::NEG_INFINITY;
    let mut choice = 0;
    let mut prob = 0.;
    for a in indices(legal) {
        let (mut visits, mut advantage, mut score, mut mass, mut prior) = (0u32, 0., 0., 0., 0.);
        let mut count = 0;
        let mut faints = [0; 2];
        for w in samples {
            let root = &w.root;
            let x = root.stats[0][a];
            if x.n == 0 {
                continue;
            }
            count += 1;
            // Across unequal matchups compare how much the choice helps or
            // hurts *in the same world*. A rare losing action should not
            // be judged only in the worlds in which search preferred it.
            let q = x.total / x.n as f32;
            let diff = q - root.mean();
            advantage += diff;
            visits += x.n;
            faints[0] += w.faints[a][0];
            faints[1] += w.faints[a][1];
            score += q;
            mass += x.n as f32 / root.visits.max(1) as f32;
            prior += x.prior;
        }
        if count == 0 {
            continue;
        }
        let scale = 1. / count as f32;
        let probability = (0.5 + 0.5 * score * scale).clamp(0., 1.);
        let rank = advantage * scale + 0.075 * (mass * scale).sqrt() + 0.02 * prior * scale
            - 0.10 * (1. - count as f32 / samples.len() as f32);
        if rank > high {
            high = rank;
            choice = a;
            prob = probability;
        }
        results.push((
            rank,
            json!({"action":protocol::command_for(a, gimmick),"mean":probability,"fraction":mass*scale,
            "visits":visits,"prior":prior*scale,"samples":count,
            "ownFaints":faints[0],"foeFaints":faints[1]}),
        ));
    }
    if results.is_empty() {
        return None;
    }
    results.sort_by(|a, b| b.0.total_cmp(&a.0));
    let worlds = samples.len();
    let edges = samples.iter().map(|w| w.edges).sum::<usize>();
    let depth = samples.iter().map(|w| w.depth).max().unwrap_or(0);
    let sims = samples
        .iter()
        .map(|w| w.root.visits as usize)
        .sum::<usize>();
    let terminals = samples.iter().map(|w| w.terminals).sum::<usize>();
    let mut out = json!({"action":protocol::command_for(choice, gimmick),"probability":prob,"nodes":edges,
        "worlds":worlds,"simulations":sims,"depth":depth,"terminal":terminals,
        "reason":format!("Compared simultaneous replies across {worlds} sampled teams, reaching {depth} decisions ahead")});
    let [ordinary, tera, switches] = reply_visits(samples.iter().map(|s| &s.root));
    if ordinary + tera > 0 {
        out["replyMoves"] = json!(explored_moves(samples));
        out["replyVisits"] = json!({"move":ordinary,"tera":tera,"switch":switches});
    }
    if inspect {
        out["samples"] = Value::Array(samples.iter().filter_map(|w| w.analysis.clone()).collect());
    }
    let n = if inspect { N } else { 3 };
    out["alternatives"] = json!(
        results
            .into_iter()
            .take(n)
            .map(|(_, v)| v)
            .collect::<Vec<_>>()
    );
    Some(out)
}

pub fn search(pos: Position<'_>, opt: &Options, scorer: &dyn Scorer) -> Result<Value, String> {
    let format = pos.channel.tables().format;
    if (opt.reasoning || opt.adaptive || opt.refine || opt.guided)
        && !protocol::is_constructed(format)
    {
        return Err("Experimental reasoning requires a constructed OU format".into());
    }
    if pos.legal.len() == 1 {
        return Ok(json!({"action":pos.legal[0],"reason":"Only legal choice","nodes":0}));
    }
    let gimmick = protocol::format_gimmick(format);
    let mask = protocol::mask_for(pos.legal, gimmick)
        .into_iter()
        .enumerate()
        .fold(0u16, |m, (i, x)| m | ((x as u16) << i));
    let ctx = pos.channel.view_ctx();
    let mid_turn = matches!(
        ctx.view.own.request,
        pikapro_view::OwnRequest::ForceSwitch { .. }
    ) && sample::before_upkeep(pos.history);
    let observation = Information {
        ctx: &ctx,
        history: pos.history,
        mask,
        mid_turn,
        seed: pos.seed,
        start: pos.start,
        budget_ms: pos.budget_ms,
    };
    Ok(consider(&observation, opt, scorer).unwrap_or_else(|| {
        json!({"action":pos.legal[0],"fallback":true,
         "reason":"No consistent simulated position","nodes":0})
    }))
}

/// The search input deliberately excludes the referee's battle, teams,
/// and random seed. This also lets self-play use the same search path.
pub struct Information<'a, 'v> {
    pub ctx: &'a pikapro_rl::encode::ViewCtx<'v>,
    pub history: &'a [String],
    pub mask: u16,
    pub mid_turn: bool,
    pub seed: u64,
    pub start: Instant,
    pub budget_ms: u64,
}

pub fn consider(pos: &Information<'_, '_>, opt: &Options, scorer: &dyn Scorer) -> Option<Value> {
    let public = opt
        .illusion
        .then(|| crate::illusion::project(pos.ctx, pos.history))
        .flatten();
    let inferred = public
        .as_deref()
        .map(|p| crate::illusion::projected(pos.ctx, p));
    let ctx = inferred.as_ref().unwrap_or(pos.ctx);
    let mask = pos.mask;
    let routes = (opt.contextual || opt.adaptive || opt.guided).then(|| plan::identify(ctx, mask));
    let reads = opt
        .contextual
        .then(|| read_model::Reads::from_history(pos.history, ctx.view.me.foe()));
    let adjustment = opt
        .guided
        .then(|| read_model::Reads::from_history(pos.history, ctx.view.me.foe()));
    let activations = sample::activations(pos.history, ctx.view.me);
    let mut clues = opt.hints.then(|| {
        crate::evidence::Posterior::with_reserve(ctx, pos.history, true, opt.refine, opt.guided)
    });
    if opt.speed
        && let Some(prior) = clues.as_mut()
    {
        prior.apply_speed(ctx, pos.history);
    }
    let mut worlds = opt.worlds;
    if opt.nodes > 0 {
        worlds = worlds.min(opt.nodes);
    }
    let roster = (opt.composition
        && ctx.tables.format == "gen9randombattle"
        && ctx.mons[1].iter().filter(|p| p.present()).count() < 6)
        .then(|| {
            let mut roster = crate::composition::Roster::empty();
            for m in ctx.mons[1].iter().filter(|p| p.present()) {
                if let Some(id) = m.species() {
                    roster.add(id);
                }
            }
            roster
        });
    let plan = opt.stratified.then(|| {
        if let Some(prior) = clues.as_mut() {
            prior.group();
        }
        crate::evidence::strata(pos.seed, worlds)
    });
    let clock = if opt.adaptive {
        pos.budget_ms.min(3000)
    } else {
        pos.budget_ms
    };
    let available = Duration::from_micros((clock * 1000).saturating_sub(1800).max(250));
    let end = pos.start + available;
    // Leave room inside the same clock for the root solver.
    let end = if opt.reasoning {
        pos.start + available.mul_f64(0.94)
    } else {
        end
    };
    if opt.lines {
        let panel = lines::run(
            pos,
            ctx,
            opt,
            scorer,
            routes.as_ref()?,
            reads.as_ref()?,
            worlds,
            end,
            |w, rng| {
                let draw = clues.as_ref().map(|posterior| crate::evidence::Draw {
                    posterior,
                    roster: None,
                    strata: plan.as_ref().map(|samples| &samples[w]),
                });
                let mut b = sample::draw(ctx, rng, pos.mid_turn, activations, draw).ok()?;
                if pos.mid_turn {
                    sample::pivot(&mut b, ctx, rng);
                }
                Some(b)
            },
        );
        let mut out = match panel {
            Some(value) => value,
            // If no sampled world supported the full legal menu, a partial
            // rectangle would be misleading. Use the existing search on the
            // remaining clock and flag this case in the audit.
            None if opt.nodes == 0 && Instant::now() < end => {
                let mut base = opt.clone();
                base.reasoning = false;
                base.contextual = false;
                base.lines = false;
                base.average = false;
                let mut result = consider(pos, &base, scorer)?;
                result["pairedLines"] = json!({"sweeps":0,"inconsistent":true});
                result["fallback"] = json!(true);
                result["reason"] = json!("No complete reply table. Standard search fallback.");
                result
            }
            None => return None,
        };
        out["plan"] = routes?.describe();
        return Some(out);
    }
    let habitual = if opt.habits {
        attack_samples(pos.history, ctx.view.me.foe(), worlds)
    } else {
        0
    };
    let threads = opt.threads.min(worlds);
    let run = |lane: usize| {
        let mut output: Vec<(usize, Summary)> = vec![];
        for w in (lane..worlds).step_by(threads) {
            let left = (worlds - w).div_ceil(threads);
            let now = Instant::now();
            let (limit, deadline) = if opt.nodes == 0 {
                if now >= end && !output.is_empty() {
                    break;
                }
                (
                    usize::MAX,
                    Some({
                        let slice = end.saturating_duration_since(now) / left as u32;
                        if routes.as_ref().is_some_and(|r| !r.pivotal)
                            && reasoning::settled(&output, mask)
                        {
                            now + slice.mul_f32(0.65)
                        } else {
                            now + slice
                        }
                    }),
                )
            } else {
                (
                    opt.nodes / worlds + usize::from(w < opt.nodes % worlds),
                    None,
                )
            };
            let seed = pos
                .seed
                .wrapping_add((w as u64).wrapping_mul(0xa0761d6478bd642f));
            let mut rng = BattleRng::new(Seed::fast(seed));
            let draw = clues.as_ref().map(|posterior| crate::evidence::Draw {
                posterior,
                roster: roster.as_ref(),
                strata: plan.as_ref().map(|samples| &samples[w]),
            });
            let Ok(mut b) = sample::draw(ctx, &mut rng, pos.mid_turn, activations, draw) else {
                continue;
            };
            if pos.mid_turn {
                sample::pivot(&mut b, ctx, &mut rng);
            }
            if b.request(SideId::P1) == Request::Wait {
                continue;
            }
            let predictable = ((w + 1) * habitual / worlds) != (w * habitual / worlds);
            let profile = reads.as_ref().map(|r| {
                reasoning::forecast(&b, ctx, r, seed, pos.history, pos.mid_turn, deadline)
            });
            if let Some(mut summary) = simulate(
                &b,
                mask,
                &mut rng,
                scorer,
                opt,
                (limit, deadline),
                (predictable, Some(ctx)),
                adjustment.as_ref(),
            ) {
                if let (Some(e), Some(profile)) = (&mut summary.evidence, profile) {
                    e.profile = Some(profile);
                }
                output.push((w, summary));
            }
        }
        output
    };
    let mut items = if threads == 1 {
        run(0)
    } else {
        (0..threads).into_par_iter().flat_map_iter(run).collect()
    };
    items.sort_by_key(|(i, _)| *i);
    let samples: Vec<_> = items.into_iter().map(|(_, s)| s).collect();
    let gimmick = protocol::format_gimmick(ctx.tables.format);
    let mut result = pick(&samples, mask, opt.inspect || opt.reasoning, gimmick)?;
    if opt.reasoning {
        if !opt.inspect {
            result.as_object_mut()?.remove("samples");
        }
        reasoning::decide(
            &samples,
            mask,
            reads.as_ref(),
            pos.seed,
            &mut result,
            opt.inspect,
            gimmick,
        );
        if let Some(plan) = &routes {
            result["plan"] = plan.describe();
        }
    }
    if let Some(reads) = adjustment {
        result["plan"] = routes.as_ref()?.describe();
        // Allocation evidence before search. Visits are separately recorded
        // and neither quantity is a calibrated opponent forecast.
        let mut prior = [0.; 4];
        for w in &samples {
            for i in indices(w.root.mask[1]) {
                let group = match i {
                    0..=7 => i % 2,
                    8..=13 => 2,
                    _ => 3,
                };
                prior[group] += w.root.stats[1][i].prior / samples.len() as f32;
            }
        }
        result["guided"] = json!({"observations":reads.turns(),"calibrated":false,
        "prior":{"move":prior[0],"tera":prior[1],"switch":prior[2],"other":prior[3]}});
    }
    if opt.habits {
        result["habitWorlds"] = json!(habitual);
    }
    if let Some(ctx) = &inferred
        && let Some(id) = ctx.active_in(1, 0).and_then(|f| f.species())
    {
        result["inferredSpecies"] = json!(pikapro::data::gen9::DEX.species(id).name);
    }
    Some(result)
}

pub fn configure(o: &Options) -> Result<(), String> {
    rayon::ThreadPoolBuilder::new()
        .num_threads(o.threads)
        .stack_size(4 * 1024 * 1024)
        .build_global()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::{
        Format, Gimmick, PokemonSet, Team,
        data::{
            MoveId, Stats,
            gen9::{moves as m, species::MEW},
        },
    };

    #[test]
    fn guided_search_is_opt_in_and_keeps_both_models() {
        let args = vec!["--ou-guided".to_string(), "--ou-beliefs".to_string()];
        let o = Options::parse(&args).unwrap();
        assert!(o.guided && o.focus_replies && o.hints && o.refine && o.stratified && o.speed);
        assert!(!o.reasoning && !o.lines && !o.adaptive && !Options::default().guided);
        for conflict in [
            "--matrix",
            "--ou-lines",
            "--ou-average",
            "--ou-adaptive",
            "--habits",
            "--reasoning",
        ] {
            let mut flags = args.clone();
            flags.push(conflict.to_string());
            assert!(Options::parse(&flags).is_err());
            flags.reverse();
            assert!(Options::parse(&flags).is_err());
        }
    }

    #[test]
    fn guided_priors_retain_every_available_response() {
        let names = [Some("Tackle"), None, None, None];
        let reads = read_model::Reads::default();
        for mask in [1, 1 << PASS, (1 << 10) | (1 << 11), 3 | (1 << 9)] {
            let mut node = Node::new(
                [5, mask],
                Evaluation {
                    logits: [[0.; N]; 2],
                    value: 0.8,
                },
            );
            let old = node.clone();
            guide_replies(&mut node, &names, &reads, false);
            let priors = |x: &Node, k: usize| x.stats[k].map(|a| a.prior);
            let p = priors(&node, 1);
            assert_eq!(node.mask, old.mask);
            assert_eq!(priors(&node, 0), priors(&old, 0));
            assert_eq!((node.value, node.visits), (old.value, old.visits));
            assert!((p.iter().sum::<f32>() - 1.).abs() < 1e-6);
            for (i, x) in p.iter().enumerate() {
                assert_eq!(*x > 0., mask & (1 << i) != 0);
            }
            if mask == 3 | (1 << 9) {
                assert!(p[0] > p[9] && p[9] > p[1]);
            } else {
                assert_eq!(p, priors(&old, 1));
            }
        }
    }

    fn duel(foe_move: MoveId, spa: u16) -> Battle {
        let our = PokemonSet::new(MEW).with_moves(&[m::HIGH_JUMP_KICK, m::BRICK_BREAK]);
        let foe = PokemonSet::new(MEW).with_moves(&[foe_move]);
        let mut format = Format::gen9_random_battle();
        format.team_size = (1, 6);
        Battle::from_sample(
            format,
            [Team::new(vec![our]), Team::new(vec![foe])],
            Seed::fast(0),
            |state| {
                state.turn = 1;
                for (s, stats) in state.sides.iter_mut().zip([
                    [420, 222, 100, 150, 100, 230],
                    [100, 100, 100, spa, 100, 150],
                ]) {
                    s.active[0] = Some(0);
                    s.gimmicks_used.insert(Gimmick::Terastallize);
                    let p = &mut s.team[0];
                    p.stats = Stats(stats);
                    p.set_stats = p.stats;
                    p.hp = stats[0].min(210);
                    p.active_turns = 1;
                }
                [Request::Move; 2]
            },
        )
        .unwrap()
    }

    #[test]
    fn choose_the_survivable_two_hit_line_or_race_a_lethal_reply() {
        // Brick Break (100% accurate) needs two hits. High Jump Kick
        // wins on a hit (90%), and loses on a miss at half HP.
        // Dark Pulse at 120 SpA only KOs with a crit,
        // while Hurricane at 280 SpA always KOs on a hit (70%).
        for (id, spa, desired) in [
            (m::DARK_PULSE, 120, "move 2"),
            (m::HURRICANE, 280, "move 1"),
        ] {
            let b = duel(id, spa);
            let mut rng = BattleRng::new(Seed::fast(310));
            let mut runs = vec![];
            for _ in 0..8 {
                runs.push(
                    simulate(
                        &b,
                        5,
                        &mut rng,
                        &Heuristic,
                        &Options::default(),
                        (800, None),
                        (false, None),
                        None,
                    )
                    .unwrap(),
                );
            }
            let decision = pick(&runs, 5, true, Gimmick::Terastallize).unwrap();
            assert_eq!(decision["action"], desired, "{decision}");
            assert!(decision["terminal"].as_u64().unwrap() > 6_000);
        }
    }

    #[test]
    fn reasoning_conserves_rollout_counts_and_races_only_when_needed() {
        let opt = Options::parse(&["--reasoning".into()]).unwrap();
        for (id, spa, desired) in [
            (m::DARK_PULSE, 120, "move 2"),
            (m::HURRICANE, 280, "move 1"),
        ] {
            let b = duel(id, spa);
            let mut rng = BattleRng::new(Seed::fast(310));
            let runs: Vec<_> = (0..4)
                .map(|_| {
                    simulate(
                        &b,
                        5,
                        &mut rng,
                        &Heuristic,
                        &opt,
                        (800, None),
                        (false, None),
                        None,
                    )
                    .unwrap()
                })
                .collect();
            let mut out = pick(&runs, 5, true, Gimmick::Terastallize).unwrap();
            reasoning::decide(&runs, 5, None, 42, &mut out, true, Gimmick::Terastallize);
            assert_eq!(out["action"], desired);
            let r = &out["reasoning"];
            assert_eq!(r["status"], "estimated");
            assert_eq!(r["calibrated"], false);
            assert_eq!(r["trust"], 0.);
            let mut total = 0;
            for world in r["tables"].as_array().unwrap() {
                for col in world["counts"].as_array().unwrap() {
                    total += col
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|n| n.as_u64().unwrap())
                        .sum::<u64>();
                }
            }
            assert_eq!(total, 3200);
            assert_eq!(total, out["simulations"].as_u64().unwrap());
            assert!(out["terminal"].as_u64().unwrap() > 3000);
        }
    }

    #[test]
    fn count_only_faints_before_the_next_input_for_each_alternative() {
        let b = duel(m::DARK_PULSE, 120);
        let mut rng = BattleRng::new(Seed::fast(982));
        let samples: Vec<_> = (0..4)
            .map(|_| {
                simulate(
                    &b,
                    5,
                    &mut rng,
                    &Heuristic,
                    &Options::default(),
                    (1024, None),
                    (false, None),
                    None,
                )
                .unwrap()
            })
            .collect();
        let result = pick(&samples, 5, true, Gimmick::Terastallize).unwrap();
        let rows = result["alternatives"].as_array().unwrap();
        let top = rows.iter().find(|x| x["action"] == "move 2").unwrap();
        let risk = rows.iter().find(|x| x["action"] == "move 1").unwrap();
        // The reliable two-hit attack only gets an immediate KO on a crit.
        // The riskier move wins on a hit and faints from crash damage otherwise.
        let n = |row: &Value, field: &str| row[field].as_u64().unwrap();
        assert!(n(top, "foeFaints") * 4 < n(top, "visits"), "{result}");
        assert!(n(risk, "foeFaints") > n(risk, "ownFaints"));
        assert!(n(risk, "ownFaints") > 0);
        assert_eq!(
            n(risk, "foeFaints") + n(risk, "ownFaints"),
            n(risk, "visits")
        );
        assert_eq!(n(top, "visits") + n(risk, "visits"), 4096);
    }

    #[test]
    fn reply_names_combine_move_slots_tera_and_independent_worlds() {
        let b = duel(m::DARK_PULSE, 120);
        let mut rng = BattleRng::new(Seed::fast(8));
        let mut first = simulate(
            &b,
            5,
            &mut rng,
            &Heuristic,
            &Options::default(),
            (2, None),
            (false, None),
            None,
        )
        .unwrap();
        assert_eq!(first.reply_names[0], Some("Dark Pulse"));
        assert_eq!(reply_names(&b, 1 << PASS), [None; 4]);
        let mut second = first.clone();
        first.root.mask[1] = 0xff;
        first.reply_names = [
            Some("Surf"),
            Some("Protect"),
            Some("Dark Pulse"),
            Some("U-turn"),
        ];
        second.root.mask[1] = 1 << 6;
        second.reply_names[3] = Some("Dark Pulse");
        for (idx, visits) in [1, 1, 2, 0, 1, 2, 1, 0].into_iter().enumerate() {
            first.root.stats[1][idx].n = visits;
        }
        second.root.stats[1][6].n = 3;
        assert_eq!(
            explored_moves(&[first, second]),
            vec![
                json!({"name":"Dark Pulse","visits":6}),
                json!({"name":"Protect","visits":2}),
                json!({"name":"Surf","visits":2}),
            ]
        );
    }

    #[test]
    fn simulated_replies_count_tera_and_switches_once_and_skip_waits() {
        let b = duel(m::DARK_PULSE, 120);
        let mut first = Node::new(choices(&b), evaluate::evaluate(&b));
        first.mask[1] = (1 << 0) | (1 << 5) | (1 << 13);
        for i in [0, 0, 0, 5, 13, 13] {
            first.record([0, i], 0.);
        }
        let mut second = Node::new(choices(&b), evaluate::evaluate(&b));
        second.mask[1] = 1 << 7;
        second.record([0, 7], 1.);
        let mut waiting = Node::new(choices(&b), evaluate::evaluate(&b));
        waiting.mask[1] = 1 << PASS;
        waiting.record([0, PASS], 0.);
        assert_eq!(
            reply_visits([&first, &second, &waiting].into_iter()),
            [3, 2, 2]
        );
        assert_eq!(reply_visits([&waiting].into_iter()), [0, 0, 0]);
    }

    #[test]
    fn focused_replies_do_not_require_each_opponent_action_to_be_tried_first() {
        let opt = Options::parse(&["--focus-replies".to_owned()]).unwrap();
        assert!(!Options::default().focus_replies);
        assert!(opt.focus_replies);
        let b = duel(m::DARK_PULSE, 120);
        let mut node = Node::new([3, 3], evaluate::evaluate(&b));
        for side in 0..2 {
            node.stats[side][0].prior = 0.99;
            node.stats[side][1].prior = 0.01;
        }
        node.record([0, 0], 0.0);
        assert_eq!(node.select(0, 0.7, true), 1);
        assert_eq!(node.select(1, 0.7, true), 1);
        assert_eq!(node.select(1, 0.7, !opt.focus_replies), 0);
    }

    #[test]
    fn simultaneous_selection_has_no_peek_at_the_other_action() {
        let b = duel(m::DARK_PULSE, 120);
        let mut node = Node::new(choices(&b), evaluate::evaluate(&b));
        let x = node.select(0, 0.7, false);
        node.stats[1][0].total = 1e8;
        node.stats[1][0].n = 123;
        assert_eq!(node.select(0, 0.7, false), x);
        assert_eq!(node.select(1, 0.7, false), 0);
        node.record([x, 0], 0.5);
        assert_eq!(node.stats[0][x].total, 0.5);
    }

    #[test]
    fn forced_pivot_replacement_takes_the_already_chosen_attack() {
        use pikapro::{data::gen9::species::SNORLAX, state::SwitchFlag};
        let team = Team::new(vec![
            PokemonSet::new(MEW).with_moves(&[m::U_TURN]),
            PokemonSet::new(SNORLAX).with_moves(&[m::REST]),
        ]);
        let foe = Team::new(vec![PokemonSet::new(MEW).with_moves(&[m::WATER_GUN])]);
        let mut b = Battle::from_sample(
            Format::gen9_random_battle(),
            [team, foe],
            Seed::fast(1),
            |s| {
                s.turn = 3;
                s.field.trick_room_turns = 4;
                s.field
                    .pseudo_order
                    .push(pikapro::state::PseudoWeather::TrickRoom);
                for side in s.sides.iter_mut() {
                    side.active[0] = Some(0);
                }
                s.sides[0].team[0].switch_flag = SwitchFlag::True;
                [
                    Request::ForceSwitch {
                        slots: [true, false],
                    },
                    Request::Wait,
                ]
            },
        )
        .unwrap();
        b.pivot_candidates();
        b.resume_pivot(Some(protocol::slot(0)));
        assert!(play(&mut b, [9, PASS]));
        let s = &b.state().sides[0];
        assert_eq!(s.team[0].species, SNORLAX);
        assert!(s.team[0].hp < s.team[0].max_hp());
        assert_eq!(s.team[1].hp, s.team[1].max_hp());
        assert_eq!(b.state().turn, 4);
        assert_eq!(b.state().field.trick_room_turns, 3);
    }

    #[test]
    fn a_prior_tera_changes_damage_even_when_restored_from_a_player_view() {
        use pikapro::data::{
            Type,
            gen9::species::{SANDACONDA, VILEPLUME},
        };
        // Regression from an endgame where a Grass move into Tera Steel
        // was being simulated as a super-effective hit into Ground.
        let sample = |tera: Option<Type>| {
            let own = PokemonSet::new(VILEPLUME).with_moves(&[m::GIGA_DRAIN]);
            let foe = PokemonSet::new(SANDACONDA)
                .with_moves(&[m::COIL])
                .with_tera_type(tera.unwrap_or(Type::Ground));
            Battle::from_sample(
                Format::gen9_random_battle(),
                [Team::new(vec![own]), Team::new(vec![foe])],
                Seed::fast(1),
                |s| {
                    s.turn = 37;
                    for side in &mut s.sides {
                        side.active[0] = Some(0);
                    }
                    s.sides[1].team[0].terastallized = tera.is_some();
                    [Request::Move; 2]
                },
            )
            .unwrap()
        };
        let damage = |mut b: Battle| {
            let start = b.state().sides[1].team[0].hp;
            assert!(play(&mut b, [0, 0]));
            start - b.state().sides[1].team[0].hp
        };
        let steel = sample(Some(Type::Steel));
        let s = &steel.state().sides[1].team[0];
        assert_eq!(s.types.primary, Type::Steel);
        assert_eq!(s.base_types.primary, Type::Ground);
        assert!(damage(steel) * 3 < damage(sample(None)));
        assert_eq!(damage(sample(Some(Type::Stellar))), damage(sample(None)));
    }

    #[test]
    fn choose_a_revival_target_even_with_no_healthy_bench() {
        use pikapro::{data::gen9::species::SNORLAX, state::SlotCondition};
        let team = Team::new(vec![
            PokemonSet::new(MEW).with_moves(&[m::REVIVAL_BLESSING]),
            PokemonSet::new(SNORLAX).with_moves(&[m::REST]),
        ]);
        let foe = Team::new(vec![PokemonSet::new(MEW).with_moves(&[m::WATER_GUN])]);
        let mut b = Battle::from_sample(
            Format::gen9_random_battle(),
            [team, foe],
            Seed::fast(1),
            |s| {
                s.turn = 3;
                for side in &mut s.sides {
                    side.active[0] = Some(0);
                }
                let own = &mut s.sides[0];
                own.team[1].hp = 0;
                own.conditions.slots[0]
                    .order
                    .push(SlotCondition::RevivalBlessing);
                [
                    Request::ForceSwitch {
                        slots: [true, false],
                    },
                    Request::Wait,
                ]
            },
        )
        .unwrap();
        assert!(
            b.legal_actions(SideId::P1)
                .slot(0)
                .contains(&protocol::slot(PASS))
        );
        assert_eq!(choices(&b), [1 << 9, 1 << PASS]);
        assert!(play(&mut b, [9, PASS]));
        assert!(b.state().sides[0].team[1].hp > 0);
        assert_eq!(b.state().turn, 4);
    }

    #[test]
    fn limits_are_validated() {
        for args in [
            ["--threads", "0"],
            ["--nodes", "-2"],
            ["--depth", "1000"],
            ["--exploration", "NaN"],
        ] {
            assert!(Options::parse(&args.map(String::from)).is_err());
        }
    }

    #[test]
    fn guided_search_takes_guaranteed_priority_ko_instead_of_overthinking_omniscient_dodge() {
        use pikapro::{
            data::gen9::{
                abilities as a,
                species::{CORVIKNIGHT, DARKRAI, RILLABOOM},
            },
            state::Terrain,
        };
        // Reproduces the Rillaboom (Grassy Glide / Drain Punch) vs Darkrai (Ice Beam)
        // + Corviknight bench case: if Darkrai stays in, Grassy Glide KOs first while
        // Drain Punch gets KO'd; if Darkrai omnisciently switches to Corviknight,
        // Drain Punch hits harder than Grassy Glide. With a public-info opponent
        // prior anchored at the root, guided search must take the guaranteed KO.
        struct PublicPrior;
        impl Scorer for PublicPrior {
            fn evaluate(&self, b: &Battle, root: Option<&ViewCtx<'_>>) -> Evaluation {
                let mut e = evaluate::evaluate(b);
                // Simulate a public-info opponent prior where Darkrai stays in
                // and attacks ~70% of the time (unaware of unrevealed Grassy Glide).
                if root.is_none() && b.state().turn == 1 {
                    e.logits[1] = [0.; N];
                    e.logits[1][0] = 2.0; // Darkrai Ice Beam
                    e.logits[1][9] = 1.0; // Switch to Corviknight
                }
                e
            }
        }
        let our = PokemonSet::new(RILLABOOM)
            .with_ability(a::GRASSY_SURGE)
            .with_moves(&[m::GRASSY_GLIDE, m::DRAIN_PUNCH]);
        let foe_lead = PokemonSet::new(DARKRAI).with_moves(&[m::ICE_BEAM]);
        let foe_wall = PokemonSet::new(CORVIKNIGHT).with_moves(&[m::BRAVE_BIRD, m::ROOST]);
        let mut format = Format::gen9_ou();
        format.team_size = (1, 6);
        let b = Battle::from_sample(
            format,
            [Team::new(vec![our]), Team::new(vec![foe_lead, foe_wall])],
            Seed::fast(7),
            |state| {
                state.turn = 1;
                state.field.terrain = Some(Terrain::Grassy);
                state.field.terrain_turns = 5;
                state.sides[0].active[0] = Some(0);
                state.sides[1].active[0] = Some(0);
                state.sides[0].gimmicks_used.insert(Gimmick::Terastallize);
                state.sides[1].gimmicks_used.insert(Gimmick::Terastallize);
                // Rillaboom can OHKO Darkrai with Grassy Glide, while Darkrai
                // outspeeds and OHKOs Rillaboom with Ice Beam if it uses Drain Punch.
                let r = &mut state.sides[0].team[0];
                r.stats = Stats([341, 383, 216, 140, 176, 206]);
                r.set_stats = r.stats;
                r.hp = 120;
                let d = &mut state.sides[1].team[0];
                d.stats = Stats([281, 194, 216, 405, 216, 383]);
                d.set_stats = d.stats;
                d.hp = 110;
                [Request::Move; 2]
            },
        )
        .unwrap();
        let opt = Options::parse(&["--ou-guided".into()]).unwrap();
        let reads = read_model::Reads::default();
        let mut rng = BattleRng::new(Seed::fast(901));
        let mut runs = vec![];
        for _ in 0..4 {
            runs.push(
                simulate(
                    &b,
                    5, // move 1 (Grassy Glide) vs move 2 (Drain Punch)
                    &mut rng,
                    &PublicPrior,
                    &opt,
                    (600, None),
                    (false, None),
                    Some(&reads),
                )
                .unwrap(),
            );
        }
        let decision = pick(&runs, 5, true, Gimmick::Terastallize).unwrap();
        assert_eq!(decision["action"], "move 1", "{decision}");
    }
}
