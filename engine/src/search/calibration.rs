//! A small correction learned on paired OU games. Adjust only reply
//! priors in simultaneous root positions. Each hypothesis stays legal.
use super::{Action, Legal, N, PASS, indices};
use crate::priors::REVISION;
use pikapro::{Battle, Request, SideId};
use serde::Deserialize;
use std::path::Path;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    format: String,
    revision: String,
    schema: String,
    weights: [f32; 13],
}

pub struct ReplyCalibration([f32; 13]);

impl ReplyCalibration {
    pub fn load(path: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        Self::parse(&std::fs::read(path)?)
    }
    fn parse(bytes: &[u8]) -> Result<Self, Box<dyn std::error::Error>> {
        let file: File = serde_json::from_slice(bytes)?;
        if file.revision != REVISION
            || file.format != "gen9ou"
            || file.schema != "ou-reply-1"
            || file.weights.iter().any(|x| !x.is_finite() || x.abs() > 8.)
        {
            return Err("Incompatible OU reply calibration".into());
        }
        Ok(Self(file.weights))
    }
    pub(super) fn apply(&self, b: &Battle, root: &mut super::Node) {
        if !SideId::BOTH
            .into_iter()
            .all(|s| b.request(s) == Request::Move)
        {
            return;
        }
        let context = [0_usize, 1].map(|i| {
            let p = &b.state().sides[i].team[0];
            let boost = i16::from(p.boosts.atk.max(p.boosts.spa)) + i16::from(p.boosts.spe);
            [
                1. - p.hp as f32 / p.max_hp().max(1) as f32,
                boost.clamp(-6, 6) as f32 / 6.,
            ]
        });
        self.adjust(root.mask[1], &mut root.stats[1], context);
    }
    fn adjust(
        &self,
        mask: Legal,
        stats: &mut [Action; N],
        [[our_loss, our_boost], [foe_loss, foe_boost]]: [[f32; 2]; 2],
    ) {
        if mask.count_ones() < 2 || mask & (1 << PASS) != 0 {
            return;
        }
        let best = indices(mask).map(|a| stats[a].prior).fold(0., f32::max);
        let mut sum = 0.;
        let mut raw = [0.; N];
        for a in indices(mask) {
            let prior = stats[a].prior;
            let d = (prior / best).ln();
            let mut score = self.0[0] * d;
            // Each feature has a coefficient for Tera and one for switches.
            let category = if a >= 8 { 2 } else { a % 2 };
            if category != 0 {
                for (i, x) in [1., d, our_loss, foe_loss, our_boost, foe_boost]
                    .into_iter()
                    .enumerate()
                {
                    score += x * self.0[2 * i + category];
                }
            }
            raw[a] = prior * score.clamp(-4., 4.).exp();
            sum += raw[a];
        }
        for a in indices(mask) {
            stats[a].prior = 0.08 * stats[a].prior + 0.92 * raw[a] / sum;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn file_must_match_model_schema_and_data() {
        let mut header = json!({"weights":[0.,1.,2.,3.,4.,5.,6.,7.,8.,0.,1.,2.,3.],
                               "schema":"ou-reply-1", "revision":REVISION, "format":"gen9ou"});
        let parse = |v: &serde_json::Value| ReplyCalibration::parse(v.to_string().as_bytes());
        assert!(parse(&header).is_ok());
        for field in ["format", "schema", "revision"] {
            let mut other = header.clone();
            other[field] = json!("other");
            assert!(parse(&other).is_err());
        }
        header["weights"][0] = json!(9.);
        assert!(parse(&header).is_err());
        header["weights"] = json!([1., 2.]);
        assert!(parse(&header).is_err());
    }

    #[test]
    fn probabilities_match_the_learner_and_preserve_support() {
        let calibration = ReplyCalibration([
            0.7, -0.3, 0.2, 0.1, -0.1, 0.4, 0.5, 0.6, 0.7, 0.2, -0.5, -0.3, 0.1,
        ]);
        let mut stats = [Action::default(); N];
        let mask = (1 << 0) | (1 << 3) | (1 << 10) | (1 << 13);
        let context = [[0.25, 0.5], [0.5, -0.5]];
        for (a, p) in indices(mask).zip([0.3, 0.1, 0.4, 0.2]) {
            stats[a].prior = p;
        }
        calibration.adjust(mask, &mut stats, context);
        for (a, expected) in indices(mask).zip([0.2356720, 0.0483975, 0.5342498, 0.1816807]) {
            assert!((stats[a].prior - expected).abs() < 1e-6);
        }
        assert_eq!(stats[1].prior, 0.);
        let first = stats[0].prior;
        for m in [0, 1, 1 | (1 << PASS)] {
            calibration.adjust(m, &mut stats, context);
            assert_eq!(first, stats[0].prior);
        }
    }
}
