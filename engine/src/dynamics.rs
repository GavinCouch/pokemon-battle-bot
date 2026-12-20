//! Short-horizon learned planning for the frozen OU player. Hidden steps
//! supply values only. They can never add actions to the request.
use crate::{
    features::{GLOBAL, ROW},
    model::Linear,
    priors::REVISION,
};
use safetensors::SafeTensors;
use std::{error::Error, path::Path};

const H: usize = 48;
const N: usize = 15;
const GAMMA: f32 = 0.997;
type Latent = [f32; H];
const ACTOR: &str = "d62443b03038fb9d069f5a63f46f5b76aed2795594ffe1b9ac7f18f73f2c6d3a";

pub struct Dynamics {
    encode: Linear,
    change: Linear,
    order: Linear,
    residual: Linear,
    head: Linear,
    immediate: Linear,
}

impl Dynamics {
    pub fn load(path: &Path, policy: Option<&Path>) -> Result<Self, Box<dyn Error>> {
        // The 128 context features only have meaning for this exact actor.
        if std::fs::read(policy.ok_or("Dynamics require --ou-policy")?)?.as_slice()
            != include_bytes!("../../models/ou/policy.safetensors")
        {
            return Err("Dynamics require the original Gen 9 OU actor".into());
        }
        let bytes = std::fs::read(path)?;
        let (_, meta) = SafeTensors::read_metadata(&bytes)?;
        let manifest = meta
            .metadata()
            .as_ref()
            .ok_or("Missing dynamics manifest")?;
        for (key, value) in [
            ("actor", ACTOR),
            ("format", "gen9ou"),
            ("revision", REVISION),
            ("architecture", "marginal-v1"),
        ] {
            if manifest.get(key).map(String::as_str) != Some(value) {
                return Err(format!("Dynamics {key} mismatch").into());
            }
        }
        let file = SafeTensors::deserialize(&bytes)?;
        Ok(Self {
            encode: Linear::load(&file, "encode", 129, H)?,
            change: Linear::load(&file, "change", H + N, H)?,
            order: Linear::load(&file, "order", 126, H)?,
            residual: Linear::load(&file, "residual", H, H)?,
            head: Linear::load(&file, "head", H, N + 1)?,
            immediate: Linear::load(&file, "immediate", H, 2)?,
        })
    }

    fn step(&self, h: &Latent, action: usize, first: Option<&[f32]>) -> (Latent, f32, f32) {
        let mut input = [0.; H + N];
        input[..H].copy_from_slice(h);
        input[H + action] = 1.;
        let mut x = [0.; H];
        self.change.apply(&input, &mut x);
        if let Some(row) = first {
            let mut a = [0.; 126];
            a[..94].copy_from_slice(&row[..94]);
            a[94..].copy_from_slice(&row[96..]);
            let mut adjustment = [0.; H];
            self.order.apply(&a, &mut adjustment);
            for (u, delta) in x.iter_mut().zip(adjustment) {
                *u += delta;
            }
        }
        let mut z = [0.; H];
        self.residual
            .apply(&x.map(|u| u / (1. + (-u).exp())), &mut z);
        for (a, b) in z.iter_mut().zip(h) {
            *a = (*a + b).tanh();
        }
        let mut immediate = [0.; 2];
        self.immediate.apply(&z, &mut immediate);
        (z, immediate[0].tanh(), GAMMA / (1. + immediate[1].exp()))
    }

    fn rollout(&self, root: &Latent, action: usize, row: &[f32]) -> f32 {
        let (z, reward, continuation) = self.step(root, action, Some(row));
        let mut output = [0.; N + 1];
        self.head.apply(&z, &mut output);
        let direct = output[0].tanh();
        let highest = output[1..]
            .iter()
            .copied()
            .fold(f32::NEG_INFINITY, f32::max);
        let mut norm = 0.;
        let mut total = 0.;
        // Includes the waiting class. These are abstract future orders.
        // Weight all alternatives to avoid maximizing over illegal orders.
        for (next, logit) in output[1..].iter().enumerate() {
            let probability = (logit - highest).exp();
            let (future, r, gamma) = self.step(&z, next, None);
            let mut out = [0.; N + 1];
            self.head.apply(&future, &mut out);
            total += probability * (r + gamma * out[0].tanh());
            norm += probability;
        }
        reward + continuation * (0.55 * direct + 0.45 * total / norm)
    }

    pub(crate) fn plan(
        &self,
        context: &[f32],
        value: f32,
        obs: &[f32],
        mask: &[bool; 14],
    ) -> [f32; 14] {
        if context.len() != 128 || mask.iter().filter(|&&ok| ok).count() < 2 {
            return [0.; 14];
        }
        let mut x = [0.; 129];
        x[..128].copy_from_slice(context);
        x[128] = value;
        let mut root = [0.; H];
        self.encode.apply(&x, &mut root);
        let root = root.map(f32::tanh);
        let mut scores = [0.; 14];
        for (i, row) in obs[GLOBAL..].chunks_exact(ROW).enumerate() {
            if mask[i] {
                scores[i] = self.rollout(&root, i, row);
            }
        }
        center(scores, mask)
    }
}

fn center(scores: [f32; 14], mask: &[bool; 14]) -> [f32; 14] {
    let count = mask.iter().filter(|&&ok| ok).count();
    if count < 2 || scores.iter().any(|v| !v.is_finite()) {
        return [0.; 14];
    }
    let mean = scores
        .iter()
        .zip(mask)
        .filter(|(_, ok)| **ok)
        .map(|(s, _)| *s)
        .sum::<f32>()
        / count as f32;
    std::array::from_fn(|i| {
        if mask[i] {
            (2.6 * (scores[i] - mean)).clamp(-0.65, 0.65)
        } else {
            0.
        }
    })
}

#[cfg(test)]
mod tests {
    use super::center;

    #[test]
    fn only_offered_orders_can_receive_bounded_corrections() {
        let mut mask = [false; 14];
        let mut q = [1.; 14];
        mask[7] = true;
        assert_eq!(center(q, &mask), [0.; 14]);
        mask[10] = true;
        q[7] = -1.;
        let result = center(q, &mask);
        assert_eq!((result[7], result[10]), (-0.65, 0.65));
        assert_eq!(result.iter().filter(|&&x| x != 0.).count(), 2);
        q[7] = f32::NAN;
        assert_eq!(center(q, &mask), [0.; 14]);
    }
}
