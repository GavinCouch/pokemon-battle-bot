//! Inference for learning/network.py. Weights stay resident and the
//! executable needs neither a Python interpreter nor a GPU.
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
    /// Share a weight row across two independent inputs. Preserve the
    /// original accumulation order and zero test for each output.
    #[inline(always)]
    pub(crate) fn paired<const N: usize>(&self, x: &[f32], y: &[f32]) -> [[f32; N]; 2] {
        debug_assert_eq!(x.len(), y.len());
        debug_assert_eq!(self.matrix.len(), x.len() * N);
        let mut a = [0.; N];
        a.copy_from_slice(&self.bias);
        let mut b = a;
        for ((&l, &r), row) in x.iter().zip(y).zip(self.matrix.as_chunks::<N>().0) {
            if l != 0. {
                for i in 0..N {
                    a[i] += l * row[i];
                }
            }
            if r != 0. {
                for i in 0..N {
                    b[i] += r * row[i];
                }
            }
        }
        [a, b]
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
        assert_eq!(obs.len(), WIDTH);
        let n = self.width;
        let mut tmp = vec![0.; n * 21];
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
        let mut logits = [-1e4; 14];
        for i in 0..14 {
            if !mask[i] {
                continue;
            }
            self.rank.apply(&rows[i * n..(i + 1) * n], hidden);
            for j in 0..n {
                hidden[j] = silu(hidden[j] + projected[j]);
            }
            let mut out = [0.];
            self.actor.apply(hidden, &mut out);
            logits[i] = out[0] + self.prior * obs[GLOBAL + i * ROW];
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
mod paired_tests {
    use super::*;

    fn compare<const N: usize>(width: usize) {
        let layer = Linear {
            bias: (0..N).map(|j| (j as f32 - 11.) / 73.).collect(),
            matrix: (0..width * N)
                .map(|i| ((i * 313 % 53) as f32 - 28.) / 91.)
                .collect(),
        };
        let x: Vec<_> = (0..width)
            .map(|i| {
                if i % 7 < 3 {
                    0.
                } else {
                    (i as f32 - 97.) / 51.
                }
            })
            .collect();
        let y: Vec<_> = (0..width)
            .map(|i| {
                if i % 5 == 0 {
                    -0.
                } else {
                    (i as f32 - 39.) / 88.
                }
            })
            .collect();
        for (a, b) in [(&x, &y), (&y, &x), (&x, &x)] {
            let pair = layer.paired::<N>(a, b);
            for (obs, actual) in [a, b].into_iter().zip(pair) {
                let mut expected = [0.; N];
                layer.apply(obs, &mut expected);
                assert_eq!(actual.map(f32::to_bits), expected.map(f32::to_bits));
            }
        }
    }

    #[test]
    fn both_sides_match_individual_layer_output_bits() {
        compare::<64>(128);
        compare::<64>(192);
        compare::<32>(128);
        compare::<1>(32);
    }
}
