//! Experimental root inference. Keep joint observations separate from
//! marginal visit counts. A world has its own legal replies and forecast.
use super::{
    decision::{self, Distribution, World},
    read_model::Reads,
    *,
};

#[derive(Clone)]
pub(super) struct Profile {
    pub(super) mass: f64,
    pub(super) probability: Distribution,
    projected: bool,
    completed: bool,
    probes: usize,
}

#[derive(Clone)]
pub(super) struct Evidence {
    cells: [[Action; N]; N],
    order: Vec<usize>,
    ours: Vec<usize>,
    pub profile: Option<Profile>,
    pub paired: bool,
    pub average: bool,
}

impl Evidence {
    pub fn new(root: &Node) -> Self {
        let mut order: Vec<_> = indices(root.mask[1]).collect();
        order.sort_by(|&a, &b| root.stats[1][b].prior.total_cmp(&root.stats[1][a].prior));
        Self {
            cells: [[Action::default(); N]; N],
            order,
            ours: indices(root.mask[0]).collect(),
            profile: None,
            paired: false,
            average: false,
        }
    }
    pub fn record(&mut self, [i, j]: [usize; 2], value: f32) {
        let x = &mut self.cells[i][j];
        x.n += 1;
        x.total += value;
    }
    // Every fourth visit widens the response support. This schedule does
    // not depend on the unsubmitted choice on either side. Chance rolls
    // still come directly from the simulator in every cell.
    pub fn widen(&self, pair: &mut [usize; 2], t: usize) {
        if t % 4 == 3 {
            let k = t / 4;
            // Finish a column across all rows before widening again. Both
            // indices depend on the schedule, never the other live order.
            let cycle = k / self.ours.len();
            let width = (2 + cycle.isqrt()).min(self.order.len());
            pair[0] = self.ours[k % self.ours.len()];
            pair[1] = self.order[cycle % width];
        }
    }
}

fn normalized(values: Distribution, legal: Legal) -> Distribution {
    let mut x = [0.; N];
    let sum = indices(legal).map(|i| values[i]).sum::<f64>();
    for i in indices(legal) {
        x[i] = if sum > 0. {
            values[i] / sum
        } else {
            1. / f64::from(legal.count_ones())
        };
    }
    x
}
fn shortlist(mask: Legal, stats: &[Action; N]) -> Vec<usize> {
    let mut order: Vec<_> = indices(mask).collect();
    order.sort_by(|&a, &b| stats[b].prior.total_cmp(&stats[a].prior));
    let switch = order.iter().find(|&&i| (8..14).contains(&i)).copied();
    order.truncate(3);
    if let Some(i) = switch
        && !order.contains(&i)
    {
        order[2] = i;
    }
    order
}

// Redraw *our* team from the hypothetical opponent's public information.
// No actual player request, future outcomes or simultaneous submissions
// enter this model. Its tactical probe is separate from the rollout tree.
pub(super) fn forecast(
    b: &Battle,
    ctx: &ViewCtx<'_>,
    reads: &Reads,
    seed: u64,
    history: &[String],
    mid: bool,
    deadline: Option<Instant>,
) -> Profile {
    let legal = choices(b)[1];
    let mut profile = Profile {
        mass: reads.weight(b) as f64,
        probability: normalized([0.; N], legal),
        projected: false,
        completed: false,
        probes: 0,
    };
    if legal.count_ones() < 2 || legal & 0xff == 0 || mid {
        return profile;
    }
    let mut rng = BattleRng::new(Seed::fast(seed ^ 0x96ecde01fc7db150));
    let names = reply_names(b, legal);
    let projected = crate::guidance::with_reply_view(b, ctx, |view| {
        // A hidden switch restriction can separate the shown order menu
        // from orders the sampled simulator accepts. Abstain on a mismatch.
        let (shown, _) =
            pikapro_rl::session::shown_legal(b.format(), view.own, view.public, view.me);
        let visible = shown
            .slot(0)
            .iter()
            .fold(0u16, |m, &a| m | (1 << protocol::index(a)));
        if protocol::playable(visible) != legal {
            return None;
        }
        let reverse = ViewCtx::new(view, ctx.tables);
        let alt = sample::draw(
            &reverse,
            &mut rng,
            false,
            sample::activations(history, view.me),
            None,
        )
        .ok()?;
        let mask = choices(&alt);
        if mask[0] != legal || mask[1] == 0 || mask[1] == 1 << PASS {
            return None;
        }
        let root = Node::new(mask, evaluate::evaluate(&alt));
        let mut base = [0.; N];
        for i in indices(legal) {
            let name = if i < 8 { names[i / 2] } else { None };
            base[i] = f64::from(
                root.stats[0][i].prior * reads.multiplier(i, name, 0.5 + 0.5 * root.value),
            );
        }
        let base = normalized(base, legal);
        let rows = shortlist(legal, &root.stats[0]);
        let cols = shortlist(mask[1], &root.stats[1]);
        let mut matrix = [[0.; N]; N];
        let chance = Seed::fast(rng.next_u32() as u64);
        for &i in &rows {
            for &j in &cols {
                if deadline.is_some_and(|d| Instant::now() >= d) {
                    return Some(base);
                }
                let mut probe = alt.fork(chance);
                if !play(&mut probe, [i, j]) {
                    return Some(base);
                }
                profile.probes += 1;
                matrix[i][j] = if let Some(r) = probe.result() {
                    match r.winner {
                        Some(SideId::P1) => 1.,
                        Some(SideId::P2) => -1.,
                        None => 0.,
                    }
                } else {
                    evaluate::evaluate(&probe).value as f64
                };
            }
        }
        // Level zero uses tactical play. Respond to that, predict a
        // counter-response, then respond once more. Retain all base moves.
        let mut answer = base;

        let rm = rows.iter().fold(0u16, |m, &i| m | (1 << i));
        let cm = cols.iter().fold(0u16, |m, &j| m | (1 << j));
        let mut their = normalized(root.stats[1].map(|s| s.prior as f64), cm);
        for fraction in [0.25, 0.15] {
            let mut level = [0.; N];
            for &i in &rows {
                let u = cols.iter().map(|&j| matrix[i][j] * their[j]).sum::<f64>();
                level[i] = base[i] * (4. * u).exp();
            }
            let level = normalized(level, rm);
            for i in indices(legal) {
                answer[i] += fraction * (level[i] - base[i]);
            }
            for &j in &cols {
                let v = rows.iter().map(|&i| matrix[i][j] * level[i]).sum::<f64>();
                their[j] = root.stats[1][j].prior as f64 * (-4. * v).exp();
            }
            their = normalized(their, cm);
        }
        profile.completed = true;
        Some(answer)
    });
    if let Some(p) = projected {
        profile.probability = p;
        profile.projected = true;
    }
    profile
}

// Reduce work only on timed searches when prior samples agree, every
// action has support and the leading line has little immediate downside.
pub(super) fn settled(samples: &[(usize, Summary)], mask: Legal) -> bool {
    if samples.len() < 3 {
        return false;
    }
    let mut previous = None;
    for (_, s) in samples {
        let mut ranks = vec![];
        for i in indices(mask) {
            let a = s.root.stats[0][i];
            if a.n < 2 {
                return false;
            }
            ranks.push((i, a.total / a.n as f32));
        }
        ranks.sort_by(|a, b| b.1.total_cmp(&a.1));
        let i = ranks[0].0;
        if ranks.len() < 2
            || ranks[0].1 - ranks[1].1 < 0.15
            || (i < 8 && i % 2 == 1)
            || previous.is_some_and(|j| j != i)
            || s.faints[i][0] > 0
        {
            return false;
        }
        previous = Some(i);
    }
    true
}

fn kind(j: usize) -> usize {
    if j < 8 {
        j % 2
    } else if j < PASS {
        2
    } else {
        3
    }
}
fn group(x: [f64; 4]) -> Value {
    json!({"move":x[0],"tera":x[1],"switch":x[2],"other":x[3]})
}

fn shrunk(prior: f32, cell: Action, common: u32) -> f32 {
    if common == 0 {
        return prior;
    }
    debug_assert!(common <= cell.n);
    let weight = common as f32 / (common as f32 + 1.5);
    prior + weight * (cell.total / cell.n as f32 - prior)
}

pub(super) fn decide(
    samples: &[Summary],
    mask: Legal,
    reads: Option<&Reads>,
    seed: u64,
    out: &mut Value,
    inspect: bool,
    gimmick: pikapro::Gimmick,
) {
    let actions = indices(mask).collect::<Vec<_>>();
    let n = actions.len();
    if samples.is_empty() || n < 2 {
        return;
    }
    let mut worlds = vec![];
    let mut forecast = [0.; 4];
    let mut response = [0.; 4];
    let mut observed = 0;
    let mut covered = 0.;
    let mut projected = 0;
    let mut completed = 0;
    let mut shared = 0;
    let mut probes = 0;
    let mut details = vec![];
    let total = samples
        .iter()
        .map(|s| {
            s.evidence
                .as_ref()
                .and_then(|e| e.profile.as_ref())
                .map_or(1., |p| p.mass)
        })
        .sum::<f64>();
    for s in samples {
        let root = &s.root;
        let Some(e) = s.evidence.as_ref() else { return };
        let p = e.profile.as_ref();
        if let Some(p) = p {
            projected += usize::from(p.projected);
            completed += usize::from(p.completed);
            probes += p.probes;
        }
        let mass = p.map_or(1., |p| p.mass) / total;
        let mut likelihood = vec![];
        let mut replies = vec![];
        let mut counts = vec![];
        // World actions are position-indexed and must never be pooled
        // by hidden move slot. Compare our same row over each local table.
        for j in indices(root.mask[1]) {
            let uniform = 1. / f64::from(root.mask[1].count_ones());
            let model = p.map_or(uniform, |v| v.probability[j]);
            let reserve = if root.mask[1].count_ones() == 1 {
                0.
            } else {
                0.06
            };
            let prob = (1. - reserve) * model + reserve * uniform;
            let bucket = kind(j);
            likelihood.push(prob);
            forecast[bucket] += mass * prob;
            let unknown = p.is_none_or(|v| !v.projected) && root.mask[1].count_ones() > 1;
            if unknown {
                response[3] += mass * prob;
            } else {
                response[bucket] += mass * (1. - reserve) * model;
                response[3] += mass * reserve * uniform;
            }
            // A single lucky outcome should not make a weakly sampled
            // response a full-strength counter to one specific move.
            // Give every row in the column the same shrinkage, set by
            // the least-supported row. Preserve raw counts for inspection.
            let common = actions.iter().map(|&a| e.cells[a][j].n).min().unwrap_or(0);
            shared += usize::from(common > 0);
            let mut column = [0.; N];
            let mut count = vec![];
            for (i, &a) in actions.iter().enumerate() {
                let row = root.stats[0][a];
                if row.n == 0 || root.mask[0] & (1 << a) == 0 {
                    if !inspect {
                        out["alternatives"].as_array_mut().unwrap().truncate(3)
                    }
                    out["reasoning"] =
                        json!({"status":"insufficient shared action coverage","probes":probes});
                    return;
                }
                let c = e.cells[a][j];
                let prior = row.total / row.n as f32;
                // Shrink noisy cells toward the action's own rollout mean.
                // No invented visits. Export observed support separately.
                let q = if e.paired && common > 0 {
                    c.total / c.n as f32
                } else {
                    shrunk(prior, c, common)
                };
                column[i] = (0.5 + 0.5 * f64::from(q)).clamp(0., 1.);
                observed += usize::from(c.n > 0);
                covered += mass * prob * f64::from(c.n > 0) / n as f64;
                if inspect {
                    count.push(c.n);
                }
            }
            if inspect {
                counts.push(count);
            }
            replies.push(column);
        }
        if inspect {
            details.push(json!({"weight":mass,"replySlots":indices(root.mask[1]).collect::<Vec<_>>(),
                "conditional":likelihood,"counts":counts,"columnEstimates":replies.iter().map(|q|&q[..n]).collect::<Vec<_>>()}));
        }
        worlds.push(World {
            mass,
            replies,
            likelihood,
        });
    }
    let Some(ans) = decision::solve(&worlds, n, 64) else {
        return;
    };
    let confidence =
        reads.map_or(0., |r| f64::from(r.confidence())) * projected as f64 / worlds.len() as f64;
    let trust = confidence * covered;
    let average = samples
        .iter()
        .all(|s| s.evidence.as_ref().is_some_and(|e| e.average));
    let pressure = reads.map_or(0., Reads::counter_pressure);
    let mix = if average {
        // Optimize expected score under the forecast. Give an adaptive
        // counterplayer control over a growing fraction of each response.
        let Some(p) = decision::contaminated(&worlds, n, pressure) else {
            return;
        };
        p
    } else {
        ans.exploit(&worlds, n, trust, 0.03 * trust)
    };
    let mut rng = BattleRng::new(Seed::fast(seed ^ 0x05dc4da3916d3793));
    let mut u = f64::from(rng.next_u32()) / 4294967296.;
    let chosen = (0..n)
        .find(|&i| {
            u -= mix[i];
            u < 0.
        })
        .unwrap_or(ans.best);
    let mut order = (0..n).collect::<Vec<_>>();
    order.sort_by(|&i, &j| {
        (j == chosen)
            .cmp(&(i == chosen))
            .then_with(|| ans.expected[j].total_cmp(&ans.expected[i]))
    });
    let mut rows = vec![];
    for &i in &order {
        let action = protocol::command_for(actions[i], gimmick);
        let Some(v) = out["alternatives"]
            .as_array()
            .and_then(|arr| arr.iter().find(|x| x["action"] == action))
        else {
            return;
        };
        let mut row = v.clone();
        row["mean"] = json!(ans.expected[i]);
        rows.push(row);
    }
    let mut r = json!({"status":"estimated","calibrated":false,"projectedWorlds":projected,
        "levelKWorlds":completed, "sharedColumns":shared, "probes":probes,"observedCells":observed,"cells":n*worlds.iter().map(|w|w.replies.len()).sum::<usize>(),
        "support":covered.clamp(0.,1.),"historyTurns":reads.map_or(0,|r|r.turns()),
        "trust":trust,"security":ans.floor,"upper":ans.upper,"policyFloor":decision::floor(&worlds,&mix,n),
        "bestResponse":protocol::command_for(actions[ans.best], gimmick),"actions":actions.iter().map(|&a|protocol::command_for(a, gimmick)).collect::<Vec<_>>(),
        "policy":&mix[..n],"robust":&ans.mix[..n],"estimates":&ans.expected[..n]});
    if average {
        r["counterPressure"] = json!(pressure);
        r["objective"] = json!("expected score with counterplay");
        r.as_object_mut().unwrap().remove("trust");
    }
    if forecast[3] < 1e-10 {
        r["response"] = group(response);
        r["forecast"] = json!({"move":forecast[0],"tera":forecast[1],"switch":forecast[2]});
    }
    if inspect {
        r["tables"] = json!(details)
    } else {
        rows.truncate(3)
    }
    out["action"] = rows[0]["action"].clone();
    out["probability"] = rows[0]["mean"].clone();
    out["reason"] = json!(format!(
        "Sampled a strategy across {} possible teams and {} observed action pairs. Estimates are uncalibrated.",
        worlds.len(),
        observed
    ));
    out["alternatives"] = Value::Array(rows);
    out["reasoning"] = r;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricted_prior_has_no_phantom_mass() {
        let mut raw = [1.; N];
        raw[3] = 3.;
        let z = normalized(raw, 0b1001);
        assert_eq!(z[0], 0.25);
        assert_eq!(z[3], 0.75);
        assert_eq!(z.iter().sum::<f64>(), 1.);
        assert_eq!(normalized([0.; N], 0b1001)[3], 0.5);
    }

    #[test]
    fn shared_support_prevents_a_one_sided_rare_cell_from_deciding_the_match() {
        let lost = Action {
            n: 1,
            total: -1.,
            prior: 0.,
        };
        assert_eq!(shrunk(0.5, lost, 0), 0.5);
        assert_eq!(shrunk(0.5, Action::default(), 0), 0.5);
        assert!((shrunk(0.5, lost, 1) + 0.1).abs() < 1e-6);
        assert!(
            shrunk(
                0.5,
                Action {
                    n: 100,
                    total: -100.,
                    prior: 0.
                },
                100
            ) < -0.97
        );
    }
}
