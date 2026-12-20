//! Check a close Tera decision without changing move selection or search RNG.
use battle_engine::{
    features::WIDTH,
    priors::REVISION,
    protocol,
    tera_value::{self, DIM},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{error::Error, fs, path::Path};

const HIDDEN: usize = 32;
#[derive(Deserialize)]
struct Checks {
    input: Vec<Vec<f32>>,
    output: Vec<f32>,
}

#[derive(Deserialize)]
pub struct Model {
    architecture: String,
    revision: String,
    format: String,
    hidden: Vec<f32>,
    bias: Vec<f32>,
    out: Vec<f32>,
    intercept: f32,
    checks: Checks,
}

impl Model {
    pub fn read(path: &Path) -> Result<Self, Box<dyn Error>> {
        if fs::metadata(path)?.len() > 2_000_000 {
            return Err("Excessive Tera checkpoint size".into());
        }
        let net: Self = serde_json::from_slice(&fs::read(path)?)?;
        if net.architecture != "ou-tera-v1"
            || net.revision != REVISION
            || net.format != "gen9ou"
            || net.hidden.len() != DIM * HIDDEN
            || net.bias.len() != HIDDEN
            || net.out.len() != HIDDEN
            || !net
                .hidden
                .iter()
                .chain(&net.bias)
                .chain(&net.out)
                .chain([&net.intercept])
                .all(|x| x.is_finite() && x.abs() < 100.)
            || net.checks.input.len() != 8
            || net.checks.output.len() != 8
        {
            return Err("Invalid OU Tera checkpoint".into());
        }
        for (x, y) in net.checks.input.iter().zip(&net.checks.output) {
            if x.len() != DIM
                || !x.iter().all(|v| v.is_finite())
                || !y.is_finite()
                || (net.gain(x) - y).abs() > 1e-5
                || !net.gain(x).is_finite()
            {
                return Err("OU Tera reference predictions differ".into());
            }
        }
        Ok(net)
    }

    fn gain(&self, x: &[f32]) -> f32 {
        let mut result = self.intercept;
        for ((row, &bias), &weight) in self.hidden.chunks_exact(DIM).zip(&self.bias).zip(&self.out)
        {
            let z = row.iter().zip(x).fold(bias, |s, (w, v)| s + w * v);
            result += weight * (z / (1. + (-z).exp()));
        }
        result.tanh()
    }

    pub fn refine(&self, result: &mut Value, board: &[f32; WIDTH], legal: &[bool; 14]) {
        let Some(chosen) = (0..8).find(|&k| result["action"] == protocol::command(k)) else {
            return;
        };
        if !legal[chosen] || !legal[chosen ^ 1] || result.get("alternatives").is_none() {
            return;
        }
        let x = tera_value::encode(board, chosen & !1);
        if x[258] != 0. || x[386] != 1. {
            return;
        }
        let gain = self.gain(&x);
        if !gain.is_finite() {
            return;
        }
        let changed = adjust(result, chosen, gain);
        result["teraValue"] = json!({"gain":gain,"changed":changed});
    }
}

// Compare the two versions only if both made the original shortlist.
// A four-point predicted gain can break a close call. A clear search
// advantage, a move change, or a switch is left entirely to search.
fn adjust(result: &mut Value, chosen: usize, gain: f32) -> bool {
    let favor = if chosen.is_multiple_of(2) {
        gain
    } else {
        -gain
    };
    if favor < 0.04 {
        return false;
    }
    let Some(rows) = result["alternatives"].as_array_mut() else {
        return false;
    };
    let alternate = protocol::command(chosen ^ 1);
    let Some(k) = rows.iter().position(|r| r["action"] == alternate) else {
        return false;
    };
    if k == 0
        || rows[0]["action"] != protocol::command(chosen)
        || rows[k]["visits"].as_u64().unwrap_or_default() < 4
    {
        return false;
    }
    let (Some(top), Some(other)) = (rows[0]["mean"].as_f64(), rows[k]["mean"].as_f64()) else {
        return false;
    };
    if top - other > 0.035 || top - other > 0.40 * f64::from(favor) {
        return false;
    }
    rows[..=k].rotate_right(1);
    result["action"] = json!(alternate);
    result["probability"] = json!(other);
    result["reason"] = json!("Compared the same move with and without Tera");
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    fn decision(first: usize, probability: f32) -> Value {
        json!({"action":protocol::command(first),"probability":0.51,"alternatives":[
            {"action":protocol::command(first),"visits":110,"mean":0.51},
            {"action":"switch 2","visits":62,"mean":0.507},
            {"action":protocol::command(first^1),"visits":48,"mean":probability}]})
    }

    #[test]
    fn only_breaks_close_calls_for_the_same_move_in_either_direction() {
        for k in 0..8 {
            let sign = if k % 2 == 0 { 1. } else { -1. };
            let mut out = decision(k, 0.50);
            assert!(!adjust(&mut out, k, -sign * 0.3));
            assert!(!adjust(&mut out, k, sign * 0.03));
            assert!(!adjust(&mut decision(k, 0.43), k, sign * 0.8));
            assert!(adjust(&mut out, k, sign * 0.07));
            assert_eq!(out["action"], protocol::command(k ^ 1));
            assert_eq!(out["alternatives"][0]["action"], out["action"]);
            assert_eq!(out["probability"], out["alternatives"][0]["mean"]);
            assert_eq!(out["alternatives"][2]["action"], "switch 2");
        }
    }

    #[test]
    fn missing_or_unexplored_alternative_never_replaces_search() {
        let mut out = decision(0, 0.5);
        out["alternatives"][2]["visits"] = json!(1);
        assert!(!adjust(&mut out, 0, 0.7));
        out["alternatives"][2] = json!({"action":"move 2 terastallize","visits":80,"mean":0.51});
        assert!(!adjust(&mut out, 0, 0.7));
        assert_eq!(out["action"], "move 1");
    }
}
