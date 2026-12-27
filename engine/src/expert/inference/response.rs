//! Score before observing a completed choice. The three adjustments concern
//! switch odds, Tera conditional on a move, and reusing a displayed move.
use super::{Forecast, Input, MOVES, ROW, read};
use crate::expert::Label;
use safetensors::SafeTensors;
use std::{error::Error, sync::Mutex};

const FEATURES: usize = 35;
const TILTS: [f64; 5] = [-0.8, -0.4, 0., 0.4, 0.8];
const EPS: f64 = 1e-12;

pub(super) struct Response {
    pub dynamic: bool,
    pub(super) memo: Memo,
    mean: Vec<f32>,
    scale: Vec<f32>,
    coef: Vec<f32>,
    prior: [[f64; 5]; 3],
}

#[derive(Default)]
pub struct Styles {
    posterior: [Option<[f64; 5]>; 3],
}

// Contains only the information already available at the scoring point.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pending {
    reference: [Option<f64>; 3],
    moves: [usize; 4],
}

fn context(input: &Input) -> [f64; FEATURES] {
    let indices = [6, 53, 54, 55, 56, 57, 61, 62, 83, 84, 85];
    let foe = [6, 61, 62, 83, 84, 85];
    let board = [
        0, 1, 8, 9, 10, 11, 12, 13, 16, 17, 24, 25, 26, 27, 28, 29, 41, 42,
    ];
    let mut result = [0.; FEATURES];
    for (i, j) in indices
        .into_iter()
        .chain(foe.map(|j| j + 6 * ROW))
        .chain(board.map(|j| j + 12 * ROW))
        .enumerate()
    {
        result[i] = input[j] as f64;
    }
    result
}

fn prob(x: f64) -> f64 {
    (1. / (1. + (-x).exp())).clamp(EPS, 1. - EPS)
}

fn logit(x: f64) -> f64 {
    x.ln() - (-x).ln_1p()
}

fn ln_sum(v: &[f32]) -> f64 {
    let hi = v.iter().copied().fold(f32::NEG_INFINITY, f32::max) as f64;
    hi + v.iter().map(|&x| (x as f64 - hi).exp()).sum::<f64>().ln()
}

impl Response {
    pub(super) fn load(t: &SafeTensors<'_>, dynamic: bool) -> Result<Self, Box<dyn Error>> {
        let prior = read(t, "response.prior", &[3, 5])?;
        let prior = std::array::from_fn(|j| std::array::from_fn(|i| prior[5 * j + i] as f64));
        let scale = read(t, "response.scale", &[3, FEATURES])?;
        let mean = read(t, "response.mean", &[3, FEATURES])?;
        let coef = read(t, "response.coef", &[3, FEATURES + 2])?;
        if prior.iter().any(|row: &[f64; 5]| {
            row.iter().any(|&p| p <= 0.)
                || (row.iter().sum::<f64>() - 1.).abs() > 1e-6
                || row[0] != row[4]
                || row[1] != row[3]
        }) || scale.iter().any(|&v| !(0.049..=10.).contains(&v))
            || mean.iter().chain(&coef).any(|x| x.abs() > 100.)
        {
            return Err("Invalid response calibration".into());
        }
        Ok(Self {
            prior,
            scale,
            mean,
            coef,
            dynamic,
            memo: Memo::default(),
        })
    }

    fn calibrate(&self, i: usize, log_odds: f64, x: &[f64; FEATURES]) -> f64 {
        let co = &self.coef[i * (FEATURES + 2)..];
        let mut offset = co[0] as f64 + (co[1] as f64 + 1.) * log_odds;
        for (k, &z) in x.iter().enumerate() {
            let j = i * FEATURES + k;
            offset += (z - self.mean[j] as f64) / (self.scale[j] as f64) * co[2 + k] as f64;
        }
        prob(offset)
    }

    pub(super) fn apply(&self, x: &Input, out: &mut Forecast, state: &Styles) -> Option<Pending> {
        let mut moves = [0; 4];
        let mut shown = [false; MOVES];
        let mut n = 0;
        for (i, &token) in x[1..5].iter().enumerate() {
            if token == 0. {
                continue;
            }
            if token.fract() != 0. || !(1. ..MOVES as f32).contains(&token) || shown[token as usize]
            {
                return None;
            }
            moves[i] = token as usize;
            shown[moves[i]] = true;
            n += 1;
        }
        let mut reference = [None; 3];
        let z = context(x);
        let mut adjust = |i: usize, l: f64| {
            let l = l.clamp(logit(EPS), logit(1. - EPS));
            let q = self.calibrate(i, l, &z);
            reference[i] = Some(q);
            if !self.dynamic {
                return q;
            }
            let tilt =
                state.posterior[i].map_or(0., |p| p.iter().zip(TILTS).map(|(v, t)| v * t).sum());
            q + q * (1. - q) * tilt
        };
        let globals = &x[ROW * 12..];
        // Use the same factorization as the offline evaluator. Missing
        // options remain masked. Do not create nonexistent menu entries.
        let mut kind = out.kind;
        let swap = if globals[14] < 0.5 {
            adjust(0, kind[2] as f64 - ln_sum(&kind[..2]))
        } else {
            0.
        };
        let power = if globals[10] < 0.5 {
            adjust(1, kind[1] as f64 - kind[0] as f64)
        } else {
            0.
        };
        kind[0] = ((-swap).ln_1p() + (-power).ln_1p()) as f32;
        kind[1] = if power > 0. {
            ((-swap).ln_1p() + power.ln()) as f32
        } else {
            -100.
        };
        kind[2] = if swap > 0. { swap.ln() as f32 } else { -100. };
        out.kind = kind;
        if (1..4).contains(&n) {
            // Reweight known moves together, preserving all within-class
            // odds. Accumulate both masses to avoid subtraction near one.
            let max = out.moves.iter().copied().fold(f32::NEG_INFINITY, f32::max) as f64;
            let mut masses = [0.; 2];
            for (&raw, &seen) in out.moves.iter().zip(&shown) {
                masses[usize::from(seen)] += (raw as f64 - max).exp();
            }
            if masses.contains(&0.) {
                return None;
            }
            let before = masses[1].ln() - masses[0].ln();
            let change = logit(adjust(2, before)) - before;
            for token in moves.into_iter().filter(|&t| t > 0) {
                out.moves[token] += change as f32;
            }
        }
        if !out.kind.iter().chain(&out.moves).all(|p| p.is_finite()) {
            return None;
        }
        Some(Pending { reference, moves })
    }

    pub(super) fn observe(&self, state: &mut Styles, pending: Pending, label: Label) {
        if !self.dynamic {
            return;
        }
        let yes = [
            label.kind == 2,
            label.kind == 1,
            pending.moves.contains(&label.mv),
        ];
        for (i, prior) in self.prior.iter().enumerate() {
            if label.kind == 2 && i > 0 {
                break;
            }
            let Some(q) = pending.reference[i] else {
                continue;
            };
            let posterior = state.posterior[i].get_or_insert(*prior);
            for (w, t) in posterior.iter_mut().zip(TILTS) {
                *w *= 1. + t * (f64::from(yes[i]) - q);
            }
            let sum = posterior.iter().sum::<f64>();
            for w in posterior {
                *w /= sum;
            }
        }
    }
}

// The calibrated reference depends on the fixed network and the exact public
// features. It precedes the posterior tilt and never depends on the action.
// Retain neither labels nor the posterior. Rewinds and interleaved games may
// evict an entry, but cannot make evidence from one history affect another.
const TURNS: usize = 128;
struct Entry {
    input: Input,
    pending: Pending,
}

#[derive(Default)]
pub(super) struct Memo(Mutex<Vec<Option<Box<Entry>>>>);

impl Memo {
    pub(super) fn get(
        &self,
        turn: usize,
        side: usize,
        input: &Input,
        compute: impl FnOnce() -> Option<Pending>,
    ) -> Option<Pending> {
        if turn >= TURNS || side > 1 {
            return compute();
        }
        let slot = 2 * turn + side;
        if let Ok(slots) = self.0.lock()
            && let Some(Some(entry)) = slots.get(slot)
            && entry
                .input
                .iter()
                .zip(input)
                .all(|(a, b)| a.to_bits() == b.to_bits())
        {
            return Some(entry.pending);
        }
        // Never hold a lock during network evaluation. In case of contention
        // late writes are harmless because hits verify every input bit.
        let pending = compute()?;
        if let Ok(mut slots) = self.0.lock() {
            if slots.len() <= slot {
                slots.resize_with(slot + 1, || None);
            }
            slots[slot] = Some(Box::new(Entry {
                input: *input,
                pending,
            }));
        }
        Some(pending)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::expert::WIDTH;

    fn model() -> Response {
        Response {
            dynamic: true,
            prior: [[0.2; 5]; 3],
            mean: vec![0.; FEATURES * 3],
            scale: vec![1.; FEATURES * 3],
            coef: vec![0.; (FEATURES + 2) * 3],
            memo: Memo::default(),
        }
    }

    fn run(r: &Response, x: &Input, state: &Styles) -> Option<(Pending, Forecast)> {
        let mut f = Forecast {
            kind: [0.; 3],
            moves: [0.; MOVES],
            switch: [0.; 5],
            family: [0.; 28],
        };
        Some((r.apply(x, &mut f, state)?, f))
    }

    #[test]
    fn reference_is_pre_observation_and_posterior_depends_on_actual_choices() {
        let r = model();
        let mut x = [0.; WIDTH];
        x[1] = 55.;
        let (reference, before) = run(&r, &x, &Styles::default()).unwrap();
        assert!(reference.reference.iter().all(Option::is_some));
        let mut switched = Styles::default();
        let mut reused = Styles::default();
        r.observe(
            &mut switched,
            reference,
            Label {
                kind: 2,
                mv: 0,
                target: 1,
                family: 0,
            },
        );
        r.observe(
            &mut reused,
            reference,
            Label {
                kind: 1,
                mv: 55,
                target: 0,
                family: 0,
            },
        );
        let (again, after) = run(&r, &x, &switched).unwrap();
        let (other, moved) = run(&r, &x, &reused).unwrap();
        assert_eq!(reference, again);
        assert_eq!(reference, other);
        assert!(after.kind[2] > before.kind[2] && before.kind[2] > moved.kind[2]);
        assert_eq!(after.moves[55], before.moves[55]);
        assert!(moved.moves[55] > before.moves[55]);
        assert_eq!(switched.posterior[1..], [None, None]);
        assert_eq!(run(&r, &x, &Styles::default()).unwrap().1.kind, before.kind);
    }

    #[test]
    fn masks_and_invalid_displayed_moves_cannot_create_posterior_evidence() {
        let r = model();
        let mut x = [0.; WIDTH];
        x[ROW * 12 + 14] = 1.;
        x[ROW * 12 + 10] = 1.;
        let (p, f) = run(&r, &x, &Styles::default()).unwrap();
        assert_eq!(p.reference, [None; 3]);
        assert_eq!(f.kind, [0., -100., -100.]);
        x[1..5].copy_from_slice(&[1., 2., 3., 4.]);
        assert_eq!(
            run(&r, &x, &Styles::default()).unwrap().0.reference,
            [None; 3]
        );
        for invalid in [4., -1., 3.5, MOVES as f32, f32::NAN] {
            x[1] = invalid;
            assert!(run(&r, &x, &Styles::default()).is_none());
        }
    }

    #[test]
    fn memo_checks_every_bit_per_seat_and_model_and_ignores_failures_and_overflow() {
        let m = Memo::default();
        let x = [0.; WIDTH];
        let y = Pending {
            reference: [None; 3],
            moves: [0; 4],
        };
        assert_eq!(m.get(0, 0, &x, || None), None);
        assert_eq!(m.get(0, 0, &x, || Some(y)), Some(y));
        assert_eq!(m.get(0, 0, &x, || panic!()), Some(y));
        for i in 0..WIDTH {
            let mut changed = x;
            changed[i] = -0.;
            assert!(m.get(0, 0, &changed, || None).is_none());
        }
        assert!(m.get(0, 1, &x, || None).is_none());
        assert!(m.get(1, 0, &x, || None).is_none());
        assert!(Memo::default().get(0, 0, &x, || None).is_none());
        let mut changed = x;
        changed[WIDTH - 1] = 1.;
        assert_eq!(m.get(0, 0, &changed, || Some(y)), Some(y));
        assert!(m.get(0, 0, &x, || None).is_none());
        for t in [TURNS - 1, TURNS, usize::MAX] {
            assert_eq!(m.get(t, 1, &x, || Some(y)), Some(y));
            assert_eq!(m.get(t, 1, &x, || None).is_some(), t < TURNS);
        }
        assert_eq!(m.0.lock().unwrap().len(), 2 * TURNS);
    }
}
