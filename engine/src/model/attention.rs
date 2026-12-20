//! Inference for the OU transformer's 15 tokens. The board token is
//! always present. Absent actions never contribute a key or a value.
use super::{Linear, Result, SafeTensors, silu};

type Token = [f32; 32];
type Tokens = [Token; 15];

fn normalize(x: &Token) -> Token {
    let inv = (x.iter().map(|v| v * v).sum::<f32>() / 32. + 1e-5)
        .sqrt()
        .recip();
    x.map(|v| v * inv)
}

struct Block {
    qkv: Linear,
    mix: Linear,
    expand: Linear,
    reduce: Linear,
}

impl Block {
    fn load(file: &SafeTensors<'_>, i: usize) -> Result<Self> {
        let layer =
            |name: &str, a, b| Linear::load(file, &format!("attention.blocks.{i}.{name}"), a, b);
        Ok(Self {
            qkv: layer("qkv", 32, 96)?,
            mix: layer("mix", 32, 32)?,
            expand: layer("expand", 32, 64)?,
            reduce: layer("reduce", 64, 32)?,
        })
    }

    fn forward(&self, tokens: &mut Tokens, rows: &[usize]) {
        let mut qkv = [[0.; 96]; 15];
        for &i in rows {
            self.qkv.apply(&normalize(&tokens[i]), &mut qkv[i]);
        }
        for &i in rows {
            let mut attended = [0.; 32];
            for head in (0..32).step_by(8) {
                let mut scores = [0.; 15];
                let mut high = f32::NEG_INFINITY;
                for &j in rows {
                    let mut dot = 0.;
                    for k in head..head + 8 {
                        dot += qkv[i][k] * qkv[j][32 + k];
                    }
                    scores[j] = dot * 0.353_553_38;
                    high = high.max(scores[j]);
                }
                let mut mass = 0.;
                for &j in rows {
                    let p = (scores[j] - high).exp();
                    mass += p;
                    for k in head..head + 8 {
                        attended[k] += p * qkv[j][64 + k];
                    }
                }
                for v in &mut attended[head..head + 8] {
                    *v /= mass;
                }
            }
            let mut change = [0.; 32];
            self.mix.apply(&attended, &mut change);
            for (x, v) in tokens[i].iter_mut().zip(change) {
                *x += v;
            }
            let mut inner = [0.; 64];
            self.expand.apply(&normalize(&tokens[i]), &mut inner);
            self.reduce.apply(&inner.map(silu), &mut change);
            for (x, v) in tokens[i].iter_mut().zip(change) {
                *x += v;
            }
        }
    }
}

pub(super) struct Attention {
    action: Linear,
    board: Linear,
    blocks: [Block; 2],
    output: Linear,
    attributes: Linear,
}

impl Attention {
    pub(super) fn load(file: &SafeTensors<'_>, n: usize) -> Result<Self> {
        Ok(Self {
            action: Linear::load(file, "attention.action", n, 32)?,
            board: Linear::load(file, "attention.board", n, 32)?,
            blocks: [Block::load(file, 0)?, Block::load(file, 1)?],
            output: Linear::load(file, "attention.output", 32, n)?,
            attributes: Linear::load(file, "attributes", n, 27)?,
        })
    }

    pub(super) fn apply(
        &self,
        context: &mut [f32],
        rows: &mut [f32],
        mask: &[bool; 14],
        tmp: &mut [f32],
    ) -> [f32; 27] {
        let mut tokens = [[0.; 32]; 15];
        let mut legal = [0; 15];
        let mut count = 1;
        let width = context.len();
        self.board.apply(context, &mut tokens[0]);
        for (i, row) in rows.chunks_exact(width).enumerate() {
            if mask[i] {
                self.action.apply(row, &mut tokens[i + 1]);
                legal[count] = i + 1;
                count += 1;
            }
        }
        for block in &self.blocks {
            block.forward(&mut tokens, &legal[..count]);
        }
        for &i in &legal[..count] {
            self.output.apply(&normalize(&tokens[i]), tmp);
            let dest = if i == 0 {
                &mut *context
            } else {
                &mut rows[(i - 1) * width..i * width]
            };
            for (x, delta) in dest.iter_mut().zip(tmp.iter()) {
                *x += *delta;
            }
        }
        let mut hidden = [0.; 27];
        self.attributes.apply(context, &mut hidden);
        hidden
    }
}
