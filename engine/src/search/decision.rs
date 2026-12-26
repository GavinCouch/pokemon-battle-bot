//! One strategy for the player across all hidden worlds. The opponent may
//! know which set it brought. Chance is averaged *inside* each cell.
use super::N;
pub(super) type Distribution = [f64; N];

pub(super) struct World {
    pub mass: f64,
    pub replies: Vec<Distribution>, // columns of P(win) or a bounded leaf estimate
    pub likelihood: Vec<f64>,
}

pub(super) struct Answer {
    pub mix: Distribution,
    pub expected: Distribution,
    pub floor: f64,
    pub upper: f64,
    pub best: usize,
}

fn dot(x: &Distribution, y: &Distribution, n: usize) -> f64 {
    (0..n).map(|a| x[a] * y[a]).sum()
}
fn best(x: &Distribution, n: usize) -> usize {
    (1..n).fold(0, |i, j| if x[j] > x[i] { j } else { i })
}
fn pure(a: usize) -> Distribution {
    let mut x = [0.; N];
    x[a] = 1.;
    x
}
fn worst<'a>(w: &'a World, x: &Distribution, n: usize) -> &'a Distribution {
    w.replies
        .iter()
        .min_by(|a, b| dot(a, x, n).total_cmp(&dot(b, x, n)))
        .unwrap()
}
pub(super) fn floor(ws: &[World], x: &Distribution, n: usize) -> f64 {
    ws.iter().map(|w| w.mass * dot(worst(w, x, n), x, n)).sum()
}

// With two columns an optimum is a vertex or an intersection with a
// two-row edge of the simplex. Include pure optima and parallel lines.
fn two(w: &World, n: usize, expected: &Distribution) -> Distribution {
    let (a, b) = (&w.replies[0], &w.replies[1]);
    let mut x = pure(0);
    let mut high = f64::NEG_INFINITY;
    let mut offer = |z: Distribution| {
        let f = dot(a, &z, n).min(dot(b, &z, n));
        if f > high || (f == high && dot(&z, expected, n) > dot(&x, expected, n)) {
            x = z;
            high = f;
        }
    };
    for i in 0..n {
        offer(pure(i));
        for j in 0..i {
            let delta = (a[i] - b[i]) - (a[j] - b[j]);
            if delta.abs() < 1e-14 {
                continue;
            }
            let p = (b[j] - a[j]) / delta;
            if (0.0..=1.).contains(&p) {
                let mut z = [0.; N];
                z[i] = p;
                z[j] = 1. - p;
                offer(z);
            }
        }
    }
    x
}

pub(super) fn solve(ws: &[World], n: usize, steps: usize) -> Option<Answer> {
    if ws.is_empty()
        || !(1..=N).contains(&n)
        || steps == 0
        || (ws.iter().map(|w| w.mass).sum::<f64>() - 1.).abs() > 1e-6
    {
        return None;
    }
    let mut expected = [0.; N];
    for w in ws {
        if w.replies.is_empty()
            || w.replies.len() != w.likelihood.len()
            || !(0.0..=1.).contains(&w.mass)
            || (w.likelihood.iter().sum::<f64>() - 1.).abs() > 1e-6
        {
            return None;
        }
        for (col, &p) in w.replies.iter().zip(&w.likelihood) {
            if !(0.0..=1.).contains(&p) || !col[..n].iter().all(|v| (0.0..=1.).contains(v)) {
                return None;
            }
            for a in 0..n {
                expected[a] += w.mass * p * col[a]
            }
        }
    }
    let br = best(&expected, n);
    let mut mix = pure(br);
    let mut upper = 1.;
    if ws.len() == 1 && ws[0].replies.len() == 2 {
        mix = two(&ws[0], n, &expected);
        upper = floor(ws, &mix, n);
    } else {
        // Regret matching+ against an exact best response for each type.
        // Average the player's strategy, never the private types' best rows.
        // The best row against average opposing play bounds the game above.
        let mut regrets = [0.; N];
        let mut dual = [0.; N];
        let mut x = [1. / n as f64; N];
        for step in 1..=steps {
            let mut gain = [0.; N];
            for w in ws {
                let y = worst(w, &x, n);
                for a in 0..n {
                    gain[a] += w.mass * y[a]
                }
            }
            let v = dot(&gain, &x, n);
            let mut total = 0.;
            for a in 0..n {
                mix[a] += (x[a] - mix[a]) / step as f64;
                dual[a] += (gain[a] - dual[a]) / step as f64;
                regrets[a] = (regrets[a] + gain[a] - v).max(0.);
                total += regrets[a];
            }
            upper = dual[best(&dual, n)];
            if total < 1e-13 {
                break;
            }
            for a in 0..n {
                x[a] = regrets[a] / total;
            }
        }
        let pure_floor = floor(ws, &pure(br), n);
        if pure_floor >= floor(ws, &mix, n) {
            mix = pure(br);
        }
    }
    let bound = floor(ws, &mix, n);
    Some(Answer {
        mix,
        expected,
        best: br,
        floor: bound,
        upper: upper.max(bound),
    })
}

impl Answer {
    // The caller supplies a reliability budget. Even a confident prediction
    // must not give up more than the specified amount of modeled security.
    pub fn exploit(&self, ws: &[World], n: usize, trust: f64, loss: f64) -> Distribution {
        let mut x = self.mix;
        let gap = (self.floor - floor(ws, &pure(self.best), n)).max(0.);
        let t = trust.clamp(0., 1.).min(loss.max(0.) / gap.max(1e-14));
        for p in &mut x {
            *p *= 1. - t
        }
        x[self.best] += t;
        x
    }
}

// A bounded fraction of strategic replies can shift from the forecast
// to the worst column. Only decision columns change, never chance outcomes.
pub(super) fn contaminated(ws: &[World], n: usize, pressure: f64) -> Option<Distribution> {
    if !(0.0..=1.).contains(&pressure) {
        return None;
    }
    let mut adjusted = vec![];
    for w in ws {
        let mut expected = [0.; N];
        for (p, col) in w.likelihood.iter().zip(&w.replies) {
            for i in 0..n {
                expected[i] += p * col[i];
            }
        }
        let replies = w
            .replies
            .iter()
            .map(|col| {
                std::array::from_fn(|i| {
                    (expected[i] + pressure * (col[i] - expected[i])).clamp(0., 1.)
                })
            })
            .collect();
        adjusted.push(World {
            mass: w.mass,
            replies,
            likelihood: w.likelihood.clone(),
        });
    }
    Some(solve(&adjusted, n, 64)?.mix)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn game(rows: &[[f64; 2]], p: f64) -> World {
        World {
            mass: 1.,
            likelihood: vec![1. - p, p],
            replies: (0..2)
                .map(|j| {
                    let mut x = [0.; N];
                    for (i, r) in rows.iter().enumerate() {
                        x[i] = r[j]
                    }
                    x
                })
                .collect(),
        }
    }
    #[test]
    fn counterplay_changes_strategy_without_changing_chance() {
        let g = game(&[[0.90, 0.20], [0.81, 0.71], [0.45, 0.95]], 0.01);
        let ws = [g];
        assert_eq!(contaminated(&ws, 3, 0.).unwrap()[0], 1.);
        assert!((contaminated(&ws, 3, 1.).unwrap()[1] - 5. / 6.).abs() < 1e-9);
        assert!(contaminated(&ws, 3, -0.1).is_none());
    }
    #[test]
    fn coverage_crossings_and_minimax_are_derived() {
        let rows = [[0.90, 0.20], [0.81, 0.71], [0.45, 0.95]];
        for (p, winners) in [
            (0., vec![0]),
            (0.149, vec![0]),
            (0.15, vec![0, 1]),
            (0.151, vec![1]),
            (0.599, vec![1]),
            (0.60, vec![1, 2]),
            (0.601, vec![2]),
            (1., vec![2]),
        ] {
            let w = game(&rows, p);
            let r = solve(std::slice::from_ref(&w), 3, 64).unwrap();
            let ties = (0..3)
                .filter(|&a| r.expected[r.best] - r.expected[a] < 1e-10)
                .collect::<Vec<_>>();
            assert_eq!(ties, winners);
            assert!((r.mix[1] - 5. / 6.).abs() < 1e-12 && (r.mix[2] - 1. / 6.).abs() < 1e-12);
            for col in w.replies {
                assert!((dot(&col, &r.mix, 3) - 0.75).abs() < 1e-12)
            }
        }
        assert_eq!(
            solve(&[game(&[[0.9, 0.3], [0.8, 0.7]], 0.18)], 2, 10)
                .unwrap()
                .best,
            0
        );
    }
    #[test]
    fn equal_security_prefers_the_dominating_row() {
        for p in [0.1, 0.9] {
            let r = solve(&[game(&[[0.5, 0.5], [0.5, 0.9]], p)], 2, 64).unwrap();
            assert_eq!(r.floor, 0.5);
            assert_eq!(r.mix, pure(1));
        }
    }

    #[test]
    fn last_out_and_ordinary_risk() {
        // A line requiring a critical hit can be better than a slow loss.
        for (steady, desired) in [(0.002, 1), (0.85, 0)] {
            let w = game(&[[steady, steady], [1. / 24., 1. / 24.]], 0.8);
            let r = solve(&[w], 2, 32).unwrap();
            assert_eq!(r.best, desired);
            assert_eq!(r.mix[desired], 1.);
        }
    }
    #[test]
    fn one_strategy_across_hidden_worlds_and_adaptive_rivals() {
        let mut a = game(&[[1., 0.], [0., 1.]], 0.03);
        let mut b = game(&[[0.2, 0.2], [0.8, 0.8]], 0.5);
        a.mass = 0.8;
        b.mass = 0.2;
        let ws = [a, b];
        let r = solve(&ws, 2, 1024).unwrap();
        assert!((r.floor - 0.5).abs() < 0.003 && r.upper - r.floor < 0.012);
        assert_eq!(r.exploit(&ws, 2, 0., 0.1), r.mix);
        let x = r.exploit(&ws, 2, 1., 0.02);
        assert!(x[0] > r.mix[0] && floor(&ws, &x, 2) >= r.floor - 0.02000001);
    }
    #[test]
    fn rejects_malformed_evidence() {
        assert!(solve(&[game(&[[f64::NAN, 0.]], 0.2)], 1, 32).is_none());
        assert!(solve(&[game(&[[0., 1.]], 1.1)], 1, 32).is_none());
        assert!(solve(&[], 3, 32).is_none());
    }
}
