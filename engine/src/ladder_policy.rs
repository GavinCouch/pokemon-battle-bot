//! Combine a public behavioral prior with the ordinary OU actor only at
//! a simultaneous root. Let search evaluate the resulting legal choices.
use crate::{
    evaluate::Evaluation,
    features::move_class,
    ladder::{Features, OUTPUT, WIDTH},
    protocol::index,
    search::Scorer,
};
use pikapro::{Battle, SideId, SlotAction};
use pikapro_rl::encode::ViewCtx;
use serde::Deserialize;
use std::{fs, path::Path};

const HIDDEN: usize = 64;
pub type Scores = [f32; OUTPUT];
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    schema: String,
    width: usize,
    hidden: usize,
    outputs: usize,
    a: Vec<f32>,
    b: Vec<f32>,
    c: Vec<f32>,
    d: Vec<f32>,
}
impl Model {
    pub fn load(path: &Path) -> Result<Self, String> {
        let n = fs::metadata(path).map_err(|e| e.to_string())?.len();
        if n > 1_000_000 {
            return Err("Unexpected public model size".into());
        }
        let data = fs::read(path).map_err(|e| e.to_string())?;
        let model: Self = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
        model.validate()?;
        Ok(model)
    }
    fn validate(&self) -> Result<(), String> {
        if self.schema != "ou-public-prior-v1"
            || self.width != WIDTH
            || self.hidden != HIDDEN
            || self.outputs != OUTPUT
        {
            return Err("Wrong public prior header".into());
        }
        for (v, n) in [
            (&self.a, WIDTH * HIDDEN),
            (&self.b, HIDDEN),
            (&self.c, HIDDEN * OUTPUT),
            (&self.d, OUTPUT),
        ] {
            if v.len() != n || v.iter().any(|x| !x.is_finite() || x.abs() > 50.) {
                return Err("Invalid public prior parameters".into());
            }
        }
        Ok(())
    }
    pub fn predict(&self, x: &Features) -> Scores {
        let hidden: [f32; HIDDEN] = std::array::from_fn(|i| {
            let row = &self.a[i * WIDTH..(i + 1) * WIDTH];
            (self.b[i] + row.iter().zip(x).map(|(w, v)| w * v).sum::<f32>()).max(0.)
        });
        std::array::from_fn(|i| {
            let row = &self.c[i * HIDDEN..(i + 1) * HIDDEN];
            self.d[i] + row.iter().zip(hidden).map(|(w, v)| w * v).sum::<f32>()
        })
    }
}

#[derive(Clone, Copy)]
struct Choice {
    id: usize,
    // Ordinary action, Tera action or switch.
    kind: usize,
    family: Option<usize>,
}

fn log_sum(xs: impl Iterator<Item = f32> + Clone) -> f32 {
    let high = xs.clone().fold(f32::NEG_INFINITY, f32::max);
    if !high.is_finite() {
        return high;
    }
    high + xs.map(|x| (x - high).exp()).sum::<f32>().ln()
}
fn combine(logits: &mut [f32; 15], scores: &Scores, legal: &[Choice]) {
    if legal.len() < 2 || !legal.iter().any(|a| a.family.is_some()) {
        return;
    }
    // First mix in the conditional scores of the moves we actually have.
    // The conditional head never ranks switches or learns slot numbers.
    let high = legal
        .iter()
        .filter_map(|a| a.family.map(|i| scores[3 + i]))
        .fold(f32::NEG_INFINITY, f32::max);
    for a in legal {
        if let Some(i) = a.family {
            logits[a.id] += 0.20 * (scores[3 + i] - high).max(-4.);
        }
    }
    // Match the group masses, independent of how many reserves remain.
    // Both distributions are normalized only over groups present here.
    let mass: [f32; 3] = std::array::from_fn(|kind| {
        log_sum(
            legal
                .iter()
                .filter(|a| a.kind == kind)
                .map(|a| logits[a.id]),
        )
    });
    let existing = log_sum(mass.iter().copied());
    let predicted = log_sum((0..3).filter(|&k| mass[k].is_finite()).map(|k| scores[k]));
    for a in legal {
        let k = a.kind;
        let shift = scores[k] - predicted - (mass[k] - existing);
        logits[a.id] += 0.40 * shift.clamp(-2., 2.);
    }
}

pub struct Guided<'a> {
    pub inner: &'a dyn Scorer,
    pub prior: Scores,
}
impl Scorer for Guided<'_> {
    fn evaluate(&self, b: &Battle, root: Option<&ViewCtx<'_>>) -> Evaluation {
        let mut result = self.inner.evaluate(b, root);
        if root.is_none() || b.legal_actions(SideId::P2).is_waiting() {
            return result;
        }
        let own = &b.state().sides[0].team[0];
        let actions = b.legal_actions(SideId::P1);
        let legal = actions
            .slot(0)
            .iter()
            .filter_map(|&action| {
                let id = index(action);
                match action {
                    SlotAction::Switch(_) => Some(Choice {
                        id,
                        kind: 2,
                        family: None,
                    }),
                    SlotAction::Move {
                        index: m, gimmick, ..
                    } => {
                        let family = own
                            .moves
                            .get(m as usize)
                            .map(|x| move_class(x.id))
                            .filter(|k| (2..28).contains(k))
                            .map(|k| k - 2);
                        Some(Choice {
                            id,
                            kind: usize::from(gimmick.is_some()),
                            family,
                        })
                    }
                    SlotAction::Pass => None,
                }
            })
            .collect::<Vec<_>>();
        combine(&mut result.logits[0], &self.prior, &legal);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_changes_preserve_legal_order_within_groups() {
        let orders = [
            Choice {
                id: 0,
                kind: 0,
                family: Some(4),
            },
            Choice {
                id: 3,
                kind: 1,
                family: Some(8),
            },
            Choice {
                id: 9,
                kind: 2,
                family: None,
            },
            Choice {
                id: 11,
                kind: 2,
                family: None,
            },
        ];
        let mut x = [0.; 15];
        x[11] = 0.4;
        let mut p = [0.; OUTPUT];
        p[2] = 50.;
        combine(&mut x, &p, &orders);
        assert!(x[9] > x[0]);
        assert!((x[11] - x[9] - 0.4).abs() < 0.00001);
        assert!(x[9] <= 0.8);
        assert_eq!(x[10], 0.);
        let mut y = [0.; 15];
        combine(&mut y, &p, &orders[2..]);
        assert_eq!(y, [0.; 15]);
    }
    #[test]
    fn unplayable_actions_never_affect_the_prior() {
        let orders = [
            Choice {
                id: 0,
                kind: 0,
                family: Some(3),
            },
            Choice {
                id: 2,
                kind: 0,
                family: Some(4),
            },
        ];
        let mut x = [0.; 15];
        let mut p = [0.; OUTPUT];
        p[1] = 150.;
        p[2] = 300.;
        p[3] = 400.;
        combine(&mut x, &p, &orders);
        assert_eq!(x, [0.; 15]);
        p[7] = 5.;
        combine(&mut x, &p, &orders);
        assert!(x[2] > x[0]);
    }
    #[test]
    fn reject_invalid_weights() {
        let mut m = Model {
            schema: "ou-public-prior-v1".into(),
            width: WIDTH,
            hidden: HIDDEN,
            outputs: OUTPUT,
            a: vec![0.; WIDTH * HIDDEN],
            b: vec![0.; HIDDEN],
            c: vec![0.; OUTPUT * HIDDEN],
            d: vec![0.; OUTPUT],
        };
        m.validate().unwrap();
        m.d[0] = f32::NAN;
        assert!(m.validate().is_err());
        m.d.clear();
        assert!(m.validate().is_err());
    }
}
