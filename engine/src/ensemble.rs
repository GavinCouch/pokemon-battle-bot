//! Mixture of three masked action distributions from distinct OU runs.
//! Only our observed root receives a new prior. Opponent projections,
//! value estimates, legal masks and search budgets are left intact.
use crate::model::{Network, Prediction};

fn mix(primary: [f32; 14], more: [[f32; 14]; 2], mask: &[bool; 14]) -> [f32; 14] {
    let mut blended = [0.; 14];
    for (mut logits, weight) in [(primary, 0.50), (more[0], 0.25), (more[1], 0.25)] {
        let high = logits
            .iter()
            .zip(mask)
            .filter_map(|(&v, &available)| available.then_some(v))
            .fold(f32::NEG_INFINITY, f32::max);
        if !high.is_finite() {
            return primary;
        }
        for (v, &valid) in logits.iter_mut().zip(mask) {
            *v = if valid { (*v - high).exp() } else { 0. };
        }
        let mass = logits.iter().sum::<f32>();
        if !mass.is_finite() || mass <= 0. {
            return primary;
        }
        for (a, p) in blended.iter_mut().zip(logits) {
            *a += weight * p / mass;
        }
    }
    std::array::from_fn(|i| {
        if mask[i] {
            blended[i].max(1e-12).ln()
        } else {
            -1e4
        }
    })
}

pub fn predict(
    primary: &Network,
    extra: Option<&[Network; 2]>,
    x: &[f32],
    mask: &[bool; 14],
) -> Prediction {
    let mut p = primary.predict(x, mask);
    if let Some(members) = extra {
        let others = members.each_ref().map(|n| n.predict(x, mask).logits);
        p.logits = mix(p.logits, others, mask);
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pair() -> [bool; 14] {
        std::array::from_fn(|i| i == 4 || i == 12)
    }
    #[test]
    fn use_probabilities_and_mask_each_member_separately() {
        let mut a = [0.; 14];
        a[4] = 3f32.ln(); // 75 to 25
        let mut b = [100.; 14];
        b[4] = -1.;
        b[12] = -1.; // 50 to 50
        let mut c = [0.; 14];
        c[12] = 3f32.ln(); // 25 to 75
        let r = mix(a, [b, c], &pair());
        assert!((r[4].exp() - 0.5625).abs() < 1e-6);
        assert!((r[12].exp() - 0.4375).abs() < 1e-6);
        assert!(r.iter().zip(pair()).all(|(&x, ok)| ok || x == -1e4));
    }
    #[test]
    fn keep_the_primary_if_an_auxiliary_value_is_invalid() {
        let mut a = [-1e4; 14];
        a[4] = 0.1;
        a[12] = 0.4;
        let mut b = a;
        b[4] = f32::NAN;
        assert_eq!(mix(a, [a, b], &pair()), a);
        assert_eq!(mix(a, [a, a], &[false; 14]), a);
    }
    #[test]
    fn identical_members_match_the_original_after_centering() {
        let mut a = [-1e4; 14];
        a[4] = 13.;
        a[12] = 10.;
        let other = a.map(|x| x - 790.);
        let v = mix(a, [a, other], &pair());
        assert!((v[4] - v[12] - 3.).abs() < 1e-5);
    }
}
