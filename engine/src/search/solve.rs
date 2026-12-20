//! Solve the finite matrix game induced by short, sampled 1v1 endings.
//! The player has one strategy across the possible enemy sets. The rival
//! may choose a different distribution for each of its private sets.
use super::{BattleRng, Legal, N, Seed, Summary, Value, indices, json, protocol};

#[derive(Clone, Default)]
pub(super) struct Trial {
    values: [[(f64, u32); N]; N],
}

impl Trial {
    pub(super) fn pair(mask: [Legal; 2], i: usize) -> [usize; 2] {
        let n = mask[0].count_ones() as usize;
        let m = mask[1].count_ones() as usize;
        let a = i % n;
        let b = (i / n + a) % m;
        [
            indices(mask[0]).nth(a).unwrap(),
            indices(mask[1]).nth(b).unwrap(),
        ]
    }
    pub(super) fn record(&mut self, [a, b]: [usize; 2], v: f32) {
        let (sum, count) = &mut self.values[a][b];
        *sum += f64::from(v);
        *count += 1;
    }
}

// Columns are possible simultaneous replies and contain our payoffs.
// max sum(v_s) subject to sum(p) <= 1 and v_s <= (M_s + 1)^T p.
// Shifting by one makes all variables nonnegative. A slack basis is
// feasible at the origin. Bland's rule handles ties and zero-cost pivots.
fn solve(n: usize, worlds: &[Vec<Vec<f64>>]) -> Option<(Vec<f64>, f64, f64)> {
    let w = worlds.len();
    let r = 1 + worlds.iter().map(Vec::len).sum::<usize>();
    if !(1..=8).contains(&n) || !(1..=12).contains(&w) || r > 97 {
        return None;
    }
    let vars = n + w;
    let rhs = vars + r;
    let mut a = vec![vec![0.; rhs + 1]; r + 1];
    let mut basis = vec![0; r];
    a[0][..n].fill(1.);
    a[0][rhs] = 1.;
    a[r][n..vars].fill(-1.);
    let mut row = 1;
    for (s, mat) in worlds.iter().enumerate() {
        if mat.is_empty() {
            return None;
        }
        for column in mat {
            if column.len() != n || column.iter().any(|x| !(-1.0..=1.0).contains(x)) {
                return None;
            }
            for (i, &v) in column.iter().enumerate() {
                a[row][i] = -1. - v;
            }
            a[row][n + s] = 1.;
            row += 1;
        }
    }
    for i in 0..r {
        basis[i] = vars + i;
        a[i][vars + i] = 1.;
    }
    for _ in 0..256 {
        let Some(j) = a[r][..rhs].iter().position(|&v| v < -1e-10) else {
            break;
        };
        let mut best = None;
        let mut limit = f64::INFINITY;
        for i in 0..r {
            if a[i][j] <= 1e-10 {
                continue;
            }
            let ratio = a[i][rhs] / a[i][j];
            if ratio < limit - 1e-10
                || ((ratio - limit).abs() <= 1e-10
                    && best.is_none_or(|b: usize| basis[i] < basis[b]))
            {
                best = Some(i);
                limit = ratio;
            }
        }
        let leave = best?;
        let scale = a[leave][j];
        for v in &mut a[leave] {
            *v /= scale;
        }
        let pivot = a[leave].clone();
        for (idx, line) in a.iter_mut().enumerate() {
            if idx == leave || line[j] == 0. {
                continue;
            }
            let factor = line[j];
            for (v, &x) in line.iter_mut().zip(&pivot) {
                *v -= factor * x;
            }
        }
        basis[leave] = j;
    }
    let mut p = vec![0.; n];
    for (i, &var) in basis.iter().enumerate() {
        if var < n {
            p[var] = a[i][rhs].max(0.);
        }
    }
    let mass = p.iter().sum::<f64>();
    if !mass.is_finite() || mass < 1e-9 {
        return None;
    }
    for q in &mut p {
        *q /= mass;
    }
    // Validate with actual exploitability. The dual prices on reply
    // constraints give a response distribution per world.
    let mut lower = 0.;
    let mut upper = vec![0.; n];
    let mut offset = 1;
    for mat in worlds {
        lower += mat
            .iter()
            .map(|column| column.iter().zip(&p).map(|(v, x)| v * x).sum::<f64>())
            .fold(f64::INFINITY, f64::min);
        let prices = &a[r][vars + offset..vars + offset + mat.len()];
        let total: f64 = prices.iter().map(|v| v.max(0.)).sum();
        if !total.is_finite() || total < 1e-9 {
            return None;
        }
        for (column, &price) in mat.iter().zip(prices) {
            for (v, &q) in upper.iter_mut().zip(column) {
                *v += q * price.max(0.) / total;
            }
        }
        offset += mat.len();
    }
    let bound = upper.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let gap = (bound - lower).abs() / w as f64;
    if !gap.is_finite() || gap > 1e-6 {
        return None;
    }
    Some((p, lower / w as f64, gap))
}

pub(super) fn refine(out: &mut Value, samples: &[Summary], seed: u64) -> Option<()> {
    let mask = samples.first()?.root.mask[0];
    let choices = indices(mask).collect::<Vec<_>>();
    let mut worlds = Vec::new();
    for s in samples {
        let game = s.trial.as_ref()?;
        if mask != s.root.mask[0] || 10 * s.terminals < 9 * s.root.visits as usize {
            return None;
        }
        let mut payoff = vec![];
        for b in indices(s.root.mask[1]) {
            let mut column = vec![];
            for &a in &choices {
                let (sum, n) = game.values[a][b];
                if n < 3 {
                    return None;
                }
                column.push((sum / f64::from(n)).clamp(-1., 1.));
            }
            payoff.push(column);
        }
        worlds.push(payoff);
    }
    let (p, value, gap) = solve(choices.len(), &worlds)?;
    let mut rng = BattleRng::new(Seed::fast(seed ^ 0xf68d_11d3));
    let mut draw = f64::from(rng.next_u32()) / 4294967296.;
    let index = p.iter().position(|x| {
        draw -= x;
        draw < 0.
    })?;
    let action = protocol::command(choices[index]);
    out["action"] = json!(action);
    out["probability"] = json!((1. + value) * 0.5);
    out["reason"] = json!("Solved a sampled last-pair game across plausible opposing sets");
    out["endgame"] = json!({"gap":gap,"strategy":choices.iter().zip(p)
        .map(|(&a,weight)|json!({"action":protocol::command(a),"weight":weight})).collect::<Vec<_>>()});
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn covers_each_legal_pair_and_excludes_disabled_moves() {
        let mask = [0b10011, 0b1001];
        let mut cells = std::collections::HashSet::new();
        for k in 0..6 {
            let pair = Trial::pair(mask, k);
            assert!(cells.insert(pair));
            assert!(pair.into_iter().zip(mask).all(|(a, m)| (m & (1 << a)) != 0));
        }
    }
    #[test]
    fn equilibrium_and_separate_hidden_opponent_responses() {
        let (p, value, gap) = solve(2, &[vec![vec![1., -1.], vec![-1., 1.]]]).unwrap();
        assert!((p[0] - 0.5).abs() < 1e-8 && value.abs() < 1e-8 && gap < 1e-8);
        let (_, v, _) = solve(2, &[vec![vec![1., -1.]], vec![vec![-1., 1.]]]).unwrap();
        assert!(v.abs() < 1e-8); // selecting separately in each world would yield +1
        let (p, v, _) = solve(2, &[vec![vec![0.8, -0.2], vec![0.3, 0.1]]]).unwrap();
        assert_eq!(p, vec![1., 0.]);
        assert!((v - 0.3).abs() < 1e-8);
        assert!(solve(2, &[vec![vec![1., f64::NAN]]]).is_none());
    }
}
