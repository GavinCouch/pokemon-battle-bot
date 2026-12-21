//! Inference for learning/network.py. Weights stay resident and the
//! executable needs neither a Python interpreter nor a GPU.
pub mod head;
use crate::features::{GLOBAL, ROW, WIDTH};
use crate::priors::REVISION;
use safetensors::{Dtype, SafeTensors};
use std::{error::Error, path::Path};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn read(file: &SafeTensors<'_>, name: &str, shape: &[usize]) -> Result<Vec<f32>> {
    let tensor = file.tensor(name)?;
    if tensor.dtype() != Dtype::F32 || tensor.shape() != shape {
        return Err(format!("Shape mismatch for {name}").into());
    }
    let data: Vec<_> = tensor
        .data()
        .chunks_exact(4)
        .map(|p| f32::from_le_bytes(p.try_into().unwrap()))
        .collect();
    if data.iter().any(|n| !n.is_finite()) {
        return Err(format!("Invalid weights in {name}").into());
    }
    Ok(data)
}

pub(crate) struct Linear {
    matrix: Vec<f32>,
    bias: Vec<f32>,
}

impl Linear {
    pub(crate) fn load(
        file: &SafeTensors<'_>,
        name: &str,
        input: usize,
        output: usize,
    ) -> Result<Self> {
        let w = read(file, &format!("{name}.weight"), &[output, input])?;
        let bias = if name == "actor" {
            vec![0.; output]
        } else {
            read(file, &format!("{name}.bias"), &[output])?
        };
        let mut matrix = vec![0.; w.len()];
        for i in 0..input {
            for j in 0..output {
                matrix[i * output + j] = w[j * input + i];
            }
        }
        Ok(Self { matrix, bias })
    }

    pub(crate) fn apply(&self, x: &[f32], y: &mut [f32]) {
        if y.len() == 128
            && self.bias.len() == 128
            && x.len() <= 392
            && self.matrix.len() == 128 * x.len()
        {
            let dst: &mut [f32; 128] = y.try_into().unwrap();
            let rows = self.matrix.as_chunks::<128>().0;
            // Form an ordered list of the rows that have an effect.
            // Each register tile visits its input columns in reference order.
            let mut active = [0u16; 392];
            let mut count = 0;
            for (i, &a) in x.iter().enumerate() {
                active[count] = i as u16;
                count += usize::from(a != 0.);
            }
            for start in [0, 32, 64, 96] {
                let mut tile = [0f32; 32];
                tile.copy_from_slice(&self.bias[start..start + 32]);
                for &i in &active[..count] {
                    let a = x[i as usize];
                    let row = &rows[i as usize][start..start + 32];
                    for j in 0..32 {
                        tile[j] += a * row[j];
                    }
                }
                dst[start..start + 32].copy_from_slice(&tile);
            }
            return;
        }
        let n = y.len();
        y.copy_from_slice(&self.bias);
        for (&a, row) in x.iter().zip(self.matrix.chunks_exact(n)) {
            if a == 0. {
                continue;
            }
            for (v, &w) in y.iter_mut().zip(row) {
                *v += a * w;
            }
        }
    }
}

#[inline]
fn silu(x: f32) -> f32 {
    x / (1. + (-x).exp())
}

pub struct Network {
    width: usize,
    prior: f32,
    embeddings: Vec<f32>,
    board: Linear,
    local: Linear,
    pool: Linear,
    context: Linear,
    refine: Linear,
    rank: Linear,
    actor: Linear,
    outcomes: Linear,
}

#[derive(Clone, Copy)]
pub struct Prediction {
    pub logits: [f32; 14],
    pub value: f32,
    pub opponent: [f32; 28],
}

impl Network {
    pub fn load(path: &Path) -> Result<Self> {
        Self::load_for(path, "gen9randombattle")
    }

    pub fn load_for(path: &Path, format: &str) -> Result<Self> {
        if !matches!(format, "gen9randombattle" | "gen9ou") {
            return Err("Unsupported model format".into());
        }
        let bytes = std::fs::read(path)?;
        let (_, header) = SafeTensors::read_metadata(&bytes)?;
        let metadata = header.metadata().as_ref().ok_or("Missing manifest")?;
        for (key, expected) in [
            ("revision", REVISION),
            ("format", format),
            ("architecture", "shared-v2"),
        ] {
            if metadata.get(key).map(String::as_str) != Some(expected) {
                return Err(format!("Model {key} mismatch").into());
            }
        }
        let n: usize = metadata.get("width").ok_or("Missing width")?.parse()?;
        let prior: f32 = metadata.get("prior").ok_or("Missing prior")?.parse()?;
        if !(16..=512).contains(&n) || !(0.0..=20.).contains(&prior) {
            return Err("Unsupported training parameters".into());
        }
        let file = SafeTensors::deserialize(&bytes)?;
        Ok(Self {
            width: n,
            prior,
            embeddings: read(&file, "ids.weight", &[6144, 18])?,
            board: Linear::load(&file, "board", 392, n)?,
            local: Linear::load(&file, "local", 144, n)?,
            pool: Linear::load(&file, "pool", n * 3, n)?,
            context: Linear::load(&file, "context", n, n)?,
            refine: Linear::load(&file, "refine", n, n)?,
            rank: Linear::load(&file, "rank", n, n)?,
            actor: Linear::load(&file, "actor", n, 1)?,
            outcomes: Linear::load(&file, "outcomes", n, 29)?,
        })
    }

    pub fn predict(&self, obs: &[f32], mask: &[bool; 14]) -> Prediction {
        self.forward(obs, mask, None)
    }

    fn forward(
        &self,
        obs: &[f32],
        mask: &[bool; 14],
        trace: Option<&mut head::Trace>,
    ) -> Prediction {
        assert_eq!(obs.len(), WIDTH);
        if self.width == 128 {
            let mut scratch = [0f32; 128 * 21];
            return self.compute(obs, mask, trace, 128, &mut scratch);
        }
        let n = self.width;
        self.compute(obs, mask, trace, n, &mut vec![0.; n * 21])
    }

    #[inline(always)]
    fn compute(
        &self,
        obs: &[f32],
        mask: &[bool; 14],
        mut trace: Option<&mut head::Trace>,
        n: usize,
        tmp: &mut [f32],
    ) -> Prediction {
        let (state, tmp) = tmp.split_at_mut(n);
        let (rows, tmp) = tmp.split_at_mut(n * 14);
        let (summary, tmp) = tmp.split_at_mut(n * 3);
        let (context, tmp) = tmp.split_at_mut(n);
        let (projected, hidden) = tmp.split_at_mut(n);
        let mut board = [0.; 392];
        board[..128].copy_from_slice(&obs[..128]);
        board[128..248].copy_from_slice(&obs[136..GLOBAL]);
        for (word, idx) in board[248..].chunks_exact_mut(18).zip(&obs[128..136]) {
            let begin = *idx as usize * 18;
            word.copy_from_slice(&self.embeddings[begin..begin + 18]);
        }
        self.board.apply(&board, state);
        for j in 0..n {
            summary[j] = silu(state[j]);
        }
        for (i, row) in obs[GLOBAL..].chunks_exact(ROW).enumerate() {
            if !mask[i] {
                continue;
            }
            let mut x = [0.; 144];
            x[..94].copy_from_slice(&row[..94]);
            let start = row[94] as usize * 18;
            x[94..126].copy_from_slice(&row[96..]);
            x[126..].copy_from_slice(&self.embeddings[start..start + 18]);
            let local = &mut rows[i * n..(i + 1) * n];
            self.local.apply(&x, local);
            for j in 0..n {
                let v = silu(local[j] + state[j]);
                local[j] = v;
                summary[n + j] = summary[n + j].max(v);
                summary[2 * n + j] += v * 0.15;
            }
        }
        self.pool.apply(summary, context);
        for v in context.iter_mut() {
            *v = silu(*v);
        }
        self.refine.apply(context, hidden);
        for j in 0..n {
            context[j] += silu(hidden[j]);
        }
        self.context.apply(context, projected);
        if let Some(t) = trace.as_deref_mut() {
            t.context.copy_from_slice(context);
        }
        let mut logits = [-1e4; 14];
        for i in 0..14 {
            if !mask[i] {
                continue;
            }
            self.rank.apply(&rows[i * n..(i + 1) * n], hidden);
            if let Some(t) = trace.as_deref_mut() {
                t.inputs[i].copy_from_slice(&rows[i * n..(i + 1) * n]);
                for (k, v) in t.partial[i].iter_mut().enumerate() {
                    let j = t.offset + k;
                    let z = hidden[j] + projected[j];
                    *v = self.actor.matrix[j] * head::slope(z);
                }
            }
            for j in 0..n {
                hidden[j] = silu(hidden[j] + projected[j]);
            }
            if let Some(t) = trace.as_deref_mut() {
                t.activation[i].copy_from_slice(hidden);
            }
            let mut out = self.actor.bias[0];
            for (&v, &w) in hidden.iter().zip(self.actor.matrix.iter()) {
                if v != 0. {
                    out += v * w;
                }
            }
            logits[i] = out + self.prior * obs[GLOBAL + i * ROW];
        }
        let mut predictions = [0.; 29];
        self.outcomes.apply(context, &mut predictions);
        let value = (predictions[0] + 1.6 * obs[10] + 0.9 * obs[11]).tanh();
        Prediction {
            logits,
            value,
            opponent: predictions[1..].try_into().unwrap(),
        }
    }
}

#[cfg(test)]
mod exact_projection {
    use super::*;

    #[test]
    fn tiled_projections_preserve_input_order() {
        for n in [128, 144, 384, 392] {
            let matrix = (0..128 * n)
                .map(|k| ((k * 17 % 97) as f32 - 42.) / 29.)
                .collect();
            let layer = Linear {
                matrix,
                bias: vec![0.024; 128],
            };
            for period in [1, 3, 1024] {
                let x: Vec<f32> = (0..n)
                    .map(|i| {
                        if i % period == 0 {
                            0.
                        } else {
                            ((i * 3 % 43) as f32 - 12.) / 33.
                        }
                    })
                    .collect();
                let mut out = [0.; 128];
                layer.apply(&x, &mut out);
                for (i, v) in out.into_iter().enumerate() {
                    let mut reference = layer.bias[i];
                    for (j, &a) in x.iter().enumerate() {
                        if a != 0. {
                            reference += a * layer.matrix[j * 128 + i];
                        }
                    }
                    assert_eq!(v.to_bits(), reference.to_bits());
                }
            }
        }
    }
}
