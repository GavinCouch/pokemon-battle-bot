//! Gradients for the final action scorer of the deployed shared-v2 policy.
//! Only the actor and two projections feeding its last SiLU are trainable.
//! The opponent and value heads, feature encoder and embeddings stay fixed.
use super::{Network, Prediction, Result};
pub const WIDTH: usize = 128;
pub const BLOCK: usize = 8;
pub const GROUPS: usize = WIDTH / BLOCK;
pub const ROW: usize = WIDTH * 2 + 1;
pub const FULL: usize = WIDTH + WIDTH * ROW;
pub const PART: usize = WIDTH + BLOCK * ROW;
type Vector = [f32; WIDTH];

pub fn index(group: usize, i: usize) -> usize {
    if i < WIDTH {
        i
    } else {
        group * BLOCK * ROW + i
    }
}

pub(super) fn slope(z: f32) -> f32 {
    let s = 1. / (1. + (-z).exp());
    s * (1. + z * (1. - s))
}

impl Network {
    // Canonical order for training and export. Rust evaluates transposed
    // dense layers, while torch/safetensors store output rows first.
    pub fn head(&self) -> Result<Vec<f32>> {
        if self.width != WIDTH {
            return Err("OU league needs a 128-wide policy".into());
        }
        let mut data = self.actor.matrix.clone();
        for j in 0..WIDTH {
            data.push(self.rank.bias[j]);
            for layer in [&self.rank, &self.context] {
                data.extend(layer.matrix.chunks_exact(WIDTH).map(|row| row[j]));
            }
        }
        Ok(data)
    }

    pub fn set_head(&mut self, data: &[f32]) -> Result<()> {
        if self.width != WIDTH || data.len() != FULL || !data.iter().all(|v| v.is_finite()) {
            return Err("Invalid OU ranking weights".into());
        }
        self.actor.matrix.copy_from_slice(&data[..WIDTH]);
        for (j, block) in data[WIDTH..].chunks_exact(ROW).enumerate() {
            self.rank.bias[j] = block[0];
            for (layer, values) in [&mut self.rank, &mut self.context]
                .into_iter()
                .zip(block[1..].chunks_exact(WIDTH))
            {
                for (row, &value) in layer.matrix.chunks_exact_mut(WIDTH).zip(values) {
                    row[j] = value;
                }
            }
        }
        Ok(())
    }
}

// Split the policy gradient into a terminal score term and a known part.
// Thus a whole game requires two gradient vectors per learning player.
// The encodings for the previous request can be discarded immediately.
pub struct Trace {
    pub(super) offset: usize,
    pub(super) context: Vector,
    pub(super) inputs: [Vector; 14],
    pub(super) activation: [Vector; 14],
    pub(super) partial: [[f32; BLOCK]; 14],
    score: [f32; PART],
    known: [f32; PART],
    entropy_weight: f32,
    pub entropy: f64,
    pub decisions: u64,
}

impl Trace {
    pub fn new(group: usize, entropy_weight: f32) -> Self {
        assert!(group < GROUPS);
        Self {
            offset: group * BLOCK,
            context: [0.; WIDTH],
            inputs: [[0.; WIDTH]; 14],
            activation: [[0.; WIDTH]; 14],
            partial: [[0.; BLOCK]; 14],
            score: [0.; PART],
            known: [0.; PART],
            entropy_weight,
            entropy: 0.,
            decisions: 0,
        }
    }

    pub fn predict(&mut self, policy: &Network, obs: &[f32], legal: &[bool; 14]) -> Prediction {
        assert_eq!(policy.width, WIDTH);
        policy.forward(obs, legal, Some(self))
    }

    // d log pi(a) / d z_i = 1[i=a] - pi(i). This estimator assumes the
    // exact unit-temperature categorical distribution, even when the frozen
    // opponent uses a different temperature. No gradients for forced moves.
    pub fn record(&mut self, pred: &Prediction, legal: &[bool; 14], chosen: usize) {
        assert!(legal[chosen]);
        let hi = (0..14)
            .filter(|&i| legal[i])
            .map(|i| pred.logits[i])
            .fold(f32::NEG_INFINITY, f32::max);
        let probs: [f32; 14] = std::array::from_fn(|i| {
            if legal[i] {
                (pred.logits[i] - hi).exp()
            } else {
                0.
            }
        });
        let norm = probs.iter().sum::<f32>().recip();
        let mean = probs
            .iter()
            .zip(pred.logits)
            .map(|(p, z)| p * norm * (z - hi))
            .sum::<f32>();
        self.entropy += f64::from(-mean - norm.ln());
        self.decisions += 1;
        let mut context_derivatives = [[0.; 2]; BLOCK];
        for (i, &raw) in probs.iter().enumerate() {
            if !legal[i] {
                continue;
            }
            let p = raw * norm;
            let a = f32::from(i == chosen) - p;
            let b = -pred.value * a + self.entropy_weight * p * (mean - (pred.logits[i] - hi));
            add(&mut self.score[..WIDTH], &self.activation[i], a);
            add(&mut self.known[..WIDTH], &self.activation[i], b);
            for (k, coefficients) in context_derivatives.iter_mut().enumerate() {
                let s = a * self.partial[i][k];
                let t = b * self.partial[i][k];
                let base = WIDTH + k * ROW + 1;
                add(&mut self.score[base..base + WIDTH], &self.inputs[i], s);
                add(&mut self.known[base..base + WIDTH], &self.inputs[i], t);
                coefficients[0] += s;
                coefficients[1] += t;
            }
        }
        for (k, [s, t]) in context_derivatives.into_iter().enumerate() {
            let base = WIDTH + k * ROW;
            self.score[base] += s;
            self.known[base] += t;
            let start = base + 1 + WIDTH;
            add(&mut self.score[start..start + WIDTH], &self.context, s);
            add(&mut self.known[start..start + WIDTH], &self.context, t);
        }
    }

    pub fn finish(&self, result: f32, grad: &mut [f32; PART]) {
        for (i, g) in grad.iter_mut().enumerate() {
            *g += self.known[i] + result * self.score[i];
        }
    }
}

#[inline]
fn add(dst: &mut [f32], x: &Vector, scale: f32) {
    for (v, &u) in dst.iter_mut().zip(x) {
        *v += u * scale;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::{GLOBAL, ROW as MOVE, WIDTH as OBS};
    use std::path::Path;

    fn network() -> Network {
        Network::load_for(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../models/ou/policy.safetensors"),
            "gen9ou",
        )
        .unwrap()
    }

    #[test]
    fn group_coordinates_cover_each_projection_row_once() {
        let mut counts = vec![0usize; FULL];
        for group in 0..GROUPS {
            for i in 0..PART {
                counts[index(group, i)] += 1;
            }
        }
        assert!(counts[..WIDTH].iter().all(|&n| n == GROUPS));
        assert!(counts[WIDTH..].iter().all(|&n| n == 1));
    }

    #[test]
    fn masked_gradient_includes_the_entropy_term_and_frozen_value_baseline() {
        let mut net = network();
        let base = net.head().unwrap();
        let mask = std::array::from_fn(|i| matches!(i, 0 | 1 | 5 | 10));
        let mut x = [0.; OBS];
        for (i, v) in x[..128].iter_mut().enumerate() {
            *v = i as f32 / 140.;
        }
        for i in 0..14 {
            let m = GLOBAL + MOVE * i;
            x[m] = 0.015 * i as f32;
            x[m + 4 + i] = 1.;
            x[m + 94] = i as f32;
        }
        let mut tape = Trace::new(7, 0.3);
        let p = tape.predict(&net, &x, &mask);
        assert_eq!(p.logits, net.predict(&x, &mask).logits);
        tape.record(&p, &mask, 5);
        let mut grad = [0.; PART];
        tape.finish(-1., &mut grad);
        let objective = |net: &Network| {
            let pred = net.predict(&x, &mask);
            assert_eq!(pred.value, p.value);
            assert_eq!(pred.opponent, p.opponent);
            let probs = pred.logits.map(|v| (v as f64).exp());
            let sum = probs.iter().sum::<f64>();
            let h = probs
                .iter()
                .filter(|&&a| a > 0.)
                .map(|v| -(v / sum) * (v / sum).ln())
                .sum::<f64>();
            (-1. - f64::from(p.value)) * (probs[5] / sum).ln() + 0.3 * h
        };
        for range in [0..WIDTH, WIDTH..PART, WIDTH + WIDTH + 1..WIDTH + ROW] {
            let i = range
                .max_by(|&i, &j| grad[i].abs().total_cmp(&grad[j].abs()))
                .unwrap();
            let mut shifted = base.clone();
            let j = index(7, i);
            let step = 0.003;
            shifted[j] += step;
            net.set_head(&shifted).unwrap();
            let a = objective(&net);
            shifted[j] = base[j] - step;
            net.set_head(&shifted).unwrap();
            let b = objective(&net);
            let finite = ((a - b) / (2. * f64::from(step))) as f32;
            assert!(
                (finite - grad[i]).abs() < 0.0009,
                "{i} {finite} {}",
                grad[i]
            );
        }
        net.set_head(&base).unwrap();
        assert_eq!(net.head().unwrap(), base);
        assert_eq!(net.predict(&x, &mask).logits, p.logits);
    }
}
